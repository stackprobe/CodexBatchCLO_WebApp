import { getBird, getSample } from "./catalog-data.js";
import { makeBirdPairKey, makeSourcePairKey } from "./model.js";

const databaseName = "bird-voice-notebook";
const databaseVersion = 1;
const stores = {
  observations: "observationId",
  observationAudio: "observationId",
  listeningNotes: "noteId",
  reviewItems: "pairKey",
};

let connection;

export function openDatabase() {
  if (connection) return connection;

  const opening = new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(databaseName, databaseVersion);
    let blocked = false;
    request.onupgradeneeded = () => {
      for (const [name, keyPath] of Object.entries(stores)) {
        if (!request.result.objectStoreNames.contains(name)) {
          request.result.createObjectStore(name, { keyPath });
        }
      }
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error("別のタブで保存領域が使用されています。"));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) {
        database.close();
        return;
      }
      const clearConnection = () => {
        if (connection === opening) connection = undefined;
      };
      database.onversionchange = () => {
        database.close();
        clearConnection();
      };
      database.onclose = clearConnection;
      resolve(database);
    };
  });
  connection = opening;
  opening.catch(() => {
    if (connection === opening) connection = undefined;
  });
  return opening;
}

export async function runTransaction(storeNames, mode, operation) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeNames, mode);
    let request;
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onabort = () => reject(transaction.error ?? new Error("保存領域の操作が中断されました。"));
    try {
      request = operation(transaction);
    } catch (error) {
      transaction.abort();
      reject(error);
    }
  });
}

export async function listObservations() {
  const observations = await runTransaction("observations", "readonly",
    (transaction) => transaction.objectStore("observations").getAll());
  return observations.sort((first, second) =>
    second.observedAt.localeCompare(first.observedAt) ||
    second.updatedAt.localeCompare(first.updatedAt) ||
    (first.observationId < second.observationId ? -1 : Number(first.observationId > second.observationId)));
}

function readObservationRecord(store, id) {
  return runTransaction(store, "readonly", (transaction) => transaction.objectStore(store).get(id));
}

export function getObservation(id) {
  return readObservationRecord("observations", id);
}

export function getObservationAudio(id) {
  return readObservationRecord("observationAudio", id);
}

function observationFields({ observedAt, location, candidateBirdIds, features }) {
  const place = location.trim();
  const description = features.trim();
  const candidates = [...new Set(candidateBirdIds)];
  if (!Number.isFinite(Date.parse(observedAt)) || place.length > 120 ||
    description.length > 1000 || !candidates.every(getBird)) {
    throw new Error("観察の入力内容を確認してください。");
  }
  return { observedAt: new Date(observedAt).toISOString(), location: place,
    candidateBirdIds: candidates, features: description };
}

export async function createObservation(observation, audio) {
  const fields = observationFields(observation);
  if (!(audio?.blob instanceof Blob) || !audio.blob.size ||
    !Number.isFinite(audio.durationSec) || audio.durationSec <= 0) {
    throw new Error("試聴できる音声を用意してください。");
  }
  const observationId = globalThis.crypto.randomUUID();
  const now = new Date().toISOString();
  const record = { ...fields, observationId, createdAt: now, updatedAt: now };
  await runTransaction(["observations", "observationAudio"], "readwrite", (transaction) => {
    transaction.objectStore("observations").add(record);
    transaction.objectStore("observationAudio").add({ ...audio, observationId });
  });
  return record;
}

export async function updateObservation(observation) {
  const fields = observationFields(observation);
  const { observationId } = observation;
  return runTransaction("observations", "readwrite", (transaction) => {
    const store = transaction.objectStore("observations");
    const request = store.get(observationId);
    request.onsuccess = () => {
      const existing = request.result;
      if (!existing) {
        transaction.abort();
        return;
      }
      store.put({ ...existing, ...fields, updatedAt: new Date().toISOString() });
    };
  });
}

export async function listNotes({ pairKey, birdId, observationId } = {}) {
  const notes = await runTransaction("listeningNotes", "readonly",
    (transaction) => transaction.objectStore("listeningNotes").getAll());
  return notes.filter((note) =>
    (pairKey === undefined || note.pairKey === pairKey) &&
    (birdId === undefined || note.sources.some((ref) =>
      ref.kind === "sample" && getSample(ref.id)?.birdId === birdId)) &&
    (observationId === undefined || note.sources.some((ref) =>
      ref.kind === "observation" && ref.id === observationId)))
    .sort((first, second) => second.createdAt.localeCompare(first.createdAt));
}

export async function saveNote({ sources, body }) {
  const trimmed = body.trim();
  if (!trimmed || trimmed.length > 1000) {
    throw new Error("メモは空白を除いて1〜1,000文字で入力してください。");
  }
  const samples = sources.filter((ref) => ref.kind === "sample" && getSample(ref.id));
  const observation = sources.find((ref) => ref.kind === "observation" && ref.id);
  const validPair = samples.length === 2 && samples[0].id !== samples[1].id;
  if (sources.length !== 2 || (!validPair && !(samples.length === 1 && observation))) {
    throw new Error("異なる音源を二つ選んでください。");
  }
  const note = {
    noteId: globalThis.crypto.randomUUID(),
    sources: sources.map(({ kind, id }) => ({ kind, id })),
    pairKey: makeSourcePairKey(sources),
    body: trimmed,
    createdAt: new Date().toISOString(),
  };
  if (observation) {
    await runTransaction(["observationAudio", "listeningNotes"], "readwrite", (transaction) => {
      const request = transaction.objectStore("observationAudio").get(observation.id);
      request.onsuccess = () => {
        if (!(request.result?.blob instanceof Blob) || !request.result.blob.size) {
          transaction.abort();
          return;
        }
        transaction.objectStore("listeningNotes").add(note);
      };
    });
  } else {
    await runTransaction("listeningNotes", "readwrite",
      (transaction) => transaction.objectStore("listeningNotes").add(note));
  }
  return note;
}

export async function listReviewItems() {
  const items = await runTransaction("reviewItems", "readonly",
    (transaction) => transaction.objectStore("reviewItems").getAll());
  return items.sort((first, second) =>
    first.lastWrongAt.localeCompare(second.lastWrongAt) || first.pairKey.localeCompare(second.pairKey));
}

export async function recordWrongAnswer({ promptSampleId, otherSampleId, lastWrongAt }) {
  const prompt = getSample(promptSampleId);
  const other = getSample(otherSampleId);
  if (!prompt || !other || prompt.birdId === other.birdId || !Number.isFinite(Date.parse(lastWrongAt))) {
    throw new Error("復習に追加する組み合わせを確認してください。");
  }
  const pairKey = makeBirdPairKey([prompt.birdId, other.birdId]);
  const latest = { pairKey, promptSampleId, otherSampleId, lastWrongAt: new Date(lastWrongAt).toISOString() };
  await runTransaction("reviewItems", "readwrite", (transaction) => {
    const store = transaction.objectStore("reviewItems");
    const request = store.get(pairKey);
    request.onsuccess = () => {
      const existing = request.result;
      const details = existing && existing.lastWrongAt > latest.lastWrongAt ? existing : latest;
      store.put({ ...details, wrongCount: (existing?.wrongCount ?? 0) + 1 });
    };
  });
}

export function removeReviewItem(pairKey) {
  return runTransaction("reviewItems", "readwrite",
    (transaction) => transaction.objectStore("reviewItems").delete(pairKey));
}
