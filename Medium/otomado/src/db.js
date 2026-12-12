import { isId, sortRecords, updateRecord, validateCard, validateRecordingMetadata, validateWalk } from "./model.js";

export const databaseName = "otomado";
export const databaseVersion = 1;
export const workStateKey = "current";
const storeNames = ["recordings", "cards", "walks", "workState"];

class StorageError extends Error {
  constructor(message, details = {}, cause) {
    super(message, { cause });
    this.name = "StorageError";
    Object.assign(this, details);
  }
}

export function describeStorageError(error) {
  switch (error?.name) {
    case "StorageError": return error.message;
    case "QuotaExceededError": return "保存容量が不足しています。";
    case "SecurityError":
    case "NotSupportedError": return "このブラウザの設定では保存機能を利用できません。";
    case "VersionError": return "このアプリより新しい形式の保存データがあります。";
    case "InvalidStateError": return "保存機能との接続が切れました。";
    default: return "ブラウザの保存データにアクセスできませんでした。";
  }
}

function requestValue(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact(database, names, mode, run) {
  const transaction = database.transaction([...new Set(names)], mode);
  const finished = new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error ?? new DOMException("Transaction aborted", "AbortError"));
  });
  // A request can reject before the abort event runs.
  finished.catch(() => {});
  const store = (name) => transaction.objectStore(name);
  try {
    const result = await run(store);
    await finished;
    return result;
  } catch (error) {
    try {
      transaction.abort();
    } catch (abortError) {
      if (abortError.name !== "InvalidStateError") throw abortError;
    }
    await finished.catch(() => {});
    throw error;
  }
}

async function recordingReferences(store, id) {
  const cardCount = await requestValue(store("cards").index("recordingId").count(id));
  return cardCount ? { ok: false, reason: "referenced", cardCount } : null;
}

async function cardReferences(store, id) {
  const walks = await requestValue(store("walks").getAll());
  const referencing = sortRecords("walks", walks.filter((walk) => walk.rows.some((row) => row.cardId === id)));
  return referencing.length
    ? { ok: false, reason: "referenced", walkNames: referencing.map((walk) => walk.name) } : null;
}

async function putRecordingMetadata(store, id, input) {
  const current = await requestValue(store.get(id));
  if (!current) throw new StorageError("編集する録音が見つかりません。", { code: "missing" });
  const metadata = validateRecordingMetadata(input);
  if (!metadata.ok) {
    throw new StorageError("録音情報の入力を確認してください。", { errors: metadata.errors });
  }
  await requestValue(store.put(updateRecord(current, metadata.value)));
}

async function validateReferences(store, changes) {
  for (const change of changes) {
    const { store: name, type } = change;
    if ((type === "put" || type === "update") && name === "cards") {
      const card = await requestValue(store(name).get(change.value.id));
      if (!card) continue;
      const recording = isId(card.recordingId)
        ? await requestValue(store("recordings").get(card.recordingId)) : null;
      const result = validateCard(card, recording);
      if (!result.ok) {
        throw new StorageError(result.errors.recordingId ?? "カードの入力を確認してください。", { errors: result.errors });
      }
    }
    if ((type === "put" || type === "update") && name === "walks") {
      const walk = await requestValue(store(name).get(change.value.id));
      if (!walk) continue;
      const result = validateWalk(walk);
      if (!result.ok) {
        throw new StorageError("作品の入力を確認してください。", { errors: result.errors });
      }
      const missing = {};
      for (const [index, row] of walk.rows.entries()) {
        const card = await requestValue(store("cards").get(row.cardId));
        if (!card) missing[`rows.${index}.cardId`] = "参照するカードが見つかりません。";
      }
      if (Object.keys(missing).length) {
        throw new StorageError("作品の参照先が見つかりません。", { errors: missing });
      }
    }
    if (type === "delete" && name === "recordings" && !await requestValue(store(name).getKey(change.id))) {
      const blocked = await recordingReferences(store, change.id);
      if (blocked) throw new StorageError(`${blocked.cardCount}件のカードがこの録音を参照しています。`, blocked);
    }
    if (type === "delete" && name === "cards" && !await requestValue(store(name).getKey(change.id))) {
      const blocked = await cardReferences(store, change.id);
      if (blocked) throw new StorageError(`参照している作品があります（${blocked.walkNames.join("、")}）。`, blocked);
    }
  }
}

function createService(database) {
  function get(store, id) {
    return transact(database, [store], "readonly", (select) => requestValue(select(store).get(id)));
  }

  async function list(store) {
    const records = await transact(database, [store], "readonly", (select) => requestValue(select(store).getAll()));
    return store === "workState" ? records : sortRecords(store, records);
  }

  async function commit(changes) {
    if (!changes.length) return;
    const names = changes.flatMap(({ store, type }) => {
      if (store === "cards" && (type === "put" || type === "update")) return [store, "recordings"];
      if (store === "cards" && type === "delete") return [store, "walks"];
      if (store === "recordings" && type === "delete") return [store, "cards"];
      if (store === "walks" && (type === "put" || type === "update")) return [store, "cards"];
      return [store];
    });
    await transact(database, names, "readwrite", async (select) => {
      for (const change of changes) {
        const store = select(change.store);
        if (change.type === "put") {
          await requestValue(change.store === "workState"
            ? store.put(change.value, workStateKey) : store.put(change.value));
        } else if (change.type === "update" && ["cards", "walks"].includes(change.store)) {
          const current = await requestValue(store.get(change.value.id));
          if (!current) {
            const label = change.store === "cards" ? "カード" : "作品";
            throw new StorageError(`編集する${label}が見つかりません。`, { code: "missing" });
          }
          await requestValue(store.put(updateRecord(current, change.value)));
        } else if (change.type === "delete") {
          await requestValue(store.delete(change.id));
        } else if (change.type === "metadata" && change.store === "recordings") {
          await putRecordingMetadata(store, change.id, change.value);
        } else {
          throw new TypeError("Unknown storage change");
        }
      }
      await validateReferences(select, changes);
    });
  }

  function deleteReferenced(name, references, uses, id, state) {
    return transact(database, [name, references, "workState"], "readwrite", async (store) => {
      const blocked = await uses(store, id);
      if (blocked) return blocked;
      await requestValue(store(name).delete(id));
      if (state !== undefined) await requestValue(store("workState").put(state, workStateKey));
      return { ok: true };
    });
  }

  return {
    get, list, commit,
    getCardReferences: (id) => transact(database, ["walks"], "readonly", (store) => cardReferences(store, id)),
    deleteRecording: (id, state) => deleteReferenced("recordings", "cards", recordingReferences, id, state),
    deleteCard: (id, state) => deleteReferenced("cards", "walks", cardReferences, id, state),
    close: () => database.close(),
  };
}

export function openDb({ onVersionChange } = {}) {
  if (!globalThis.indexedDB) {
    return Promise.reject(new StorageError("このブラウザでは保存機能を利用できません。"));
  }
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(databaseName, databaseVersion);
    let blocked = false;
    request.onupgradeneeded = (event) => {
      if (event.oldVersion < 1) {
        const database = request.result;
        for (const name of storeNames) {
          const store = name === "workState" ? database.createObjectStore(name)
            : database.createObjectStore(name, { keyPath: "id" });
          if (name === "cards") store.createIndex("recordingId", "recordingId");
        }
      }
    };
    request.onblocked = () => {
      blocked = true;
      reject(new StorageError("保存データを使用中の別のタブを閉じてから、再接続してください。"));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) {
        database.close();
        return;
      }
      database.onversionchange = () => {
        database.close();
        onVersionChange?.();
      };
      resolve(createService(database));
    };
  });
}
