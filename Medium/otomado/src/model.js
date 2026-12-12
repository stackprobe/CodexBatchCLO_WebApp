export const views = Object.freeze({
  recordings: "録音棚",
  explorer: "区間を探す",
  cards: "音のカード棚",
  walks: "散歩の編集",
});

export const limits = Object.freeze({
  name: 60, location: 100, memo: 500, tag: 20, tags: 10,
  minRangeMs: 100, initialRangeMs: 20_000, gapMs: 10_000, gapStepMs: 100,
});

export const newWalkDraftKey = "new";
export const newCardDraftKey = (recordingId) => `new:${recordingId}`;
const draftKinds = ["recordings", "cards", "walks"];

export function createId() {
  const random = globalThis.crypto;
  if (random.randomUUID) return random.randomUUID();
  const bytes = random.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

export function createRecord(fields) {
  const now = new Date().toISOString();
  return { ...fields, id: createId(), createdAt: now, updatedAt: now };
}

export function updateRecord(record, fields) {
  const { id, createdAt } = record;
  return { ...record, ...fields, id, createdAt, updatedAt: new Date().toISOString() };
}

export function initialRecordingMetadata(fileName) {
  const name = cleanText(fileName).replace(/\.[^.]*$/, "").trim();
  return {
    name: [...name].slice(0, limits.name).join("") || "名称未設定の録音",
    location: "",
    memo: "",
  };
}

export function initialCardDraft(recordingId, range) {
  return { recordingId, ...range, name: "", tags: [], memo: "" };
}

export function initialWalkDraft() {
  return { name: "", rows: [] };
}

export function createWalkRow(cardId) {
  return { id: createId(), cardId, gapMs: 0 };
}

export function initialSelection() {
  return { recordingId: null, cardId: null, walkId: null, rowId: null };
}

export function initialWorkState() {
  return {
    view: "recordings",
    selection: initialSelection(),
    explorerOrigin: null,
    cardPicker: null,
    rangesByRecordingId: {},
    drafts: { recordings: {}, cards: {}, walks: {} },
  };
}

export function sortRecords(store, records) {
  const date = store === "recordings" ? "createdAt" : "updatedAt";
  const compare = (left, right) => (left < right ? -1 : Number(left > right));
  return [...records].sort((a, b) => compare(b[date], a[date]) || compare(a.id, b.id));
}

function cleanText(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function isId(value) {
  return typeof value === "string" && value.length > 0;
}

function textField(value, field, label, errors, required = false) {
  const text = cleanText(value);
  if (required && !text) {
    errors[field] = `${label}を入力してください（${limits[field]}文字まで）。`;
  } else if ([...text].length > limits[field]) {
    errors[field] = `${label}は${limits[field]}文字までです。`;
  }
  return text;
}

function result(value, errors) {
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value };
}

export function validateRecordingMetadata(input = {}) {
  const errors = {};
  const name = textField(input.name, "name", "録音名", errors, true);
  const location = textField(input.location, "location", "場所", errors);
  const memo = textField(input.memo, "memo", "メモ", errors);
  return result({ name, location, memo }, errors);
}

export function durationToMs(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const durationMs = Math.max(1, Math.floor(seconds * 1000));
  return Number.isSafeInteger(durationMs) ? durationMs : null;
}

export function initialRange(durationMs) {
  return { startMs: 0, endMs: Math.min(durationMs, limits.initialRangeMs) };
}

export function isValidRange(range, durationMs) {
  if (!range || !Number.isSafeInteger(durationMs) || durationMs < 1) return false;
  const { startMs, endMs } = range;
  return Number.isSafeInteger(startMs) && Number.isSafeInteger(endMs)
    && startMs >= 0 && endMs <= durationMs
    && endMs - startMs >= Math.min(durationMs, limits.minRangeMs);
}

export function hasRecordingAudio(recording) {
  return recording?.blob instanceof Blob && recording.blob.size > 0;
}

export function cardPlaybackIssue(card, recording) {
  if (!card) return "参照するカードが見つかりません。";
  if (!recording) return "元の録音が見つかりません。";
  if (!isValidRange(card, recording.durationMs)) return "カードの区間が録音の範囲外です。";
  if (!hasRecordingAudio(recording)) return "保存された音声が見つかりません。";
  return "";
}

function normalizeTags(input, errors) {
  const entries = Array.isArray(input) ? input : cleanText(input).split(/[、,，]/);
  const tags = [...new Set(entries.map(cleanText).filter(Boolean))];
  if (tags.length > limits.tags || tags.some((tag) => [...tag].length > limits.tag)) {
    errors.tags = `タグは1件${limits.tag}文字、${limits.tags}件までです。`;
  }
  return tags;
}

export function validateCard(input = {}, recording) {
  const errors = {};
  const name = textField(input.name, "name", "カード名", errors, true);
  const tags = normalizeTags(input.tags, errors);
  const memo = textField(input.memo, "memo", "メモ", errors);
  const { recordingId, startMs, endMs } = input;
  if (!isId(recordingId) || recording?.id !== recordingId) {
    errors.recordingId = "元の録音が見つかりません。";
  } else if (!isValidRange(input, recording.durationMs)) {
    const min = Math.min(recording.durationMs, limits.minRangeMs);
    errors.range = `区間は録音内（0〜${recording.durationMs}ミリ秒）で、幅を${min}ミリ秒以上にしてください。`;
  }
  return result({ recordingId, name, tags, memo, startMs, endMs }, errors);
}

export function isValidWalkGap(gapMs) {
  return Number.isInteger(gapMs) && gapMs >= 0 && gapMs <= limits.gapMs && gapMs % limits.gapStepMs === 0;
}

export const walkGapError = "間は0〜10秒の範囲で、0.1秒刻みで指定してください。";

export function validateWalk(input = {}) {
  const errors = {};
  const name = textField(input.name, "name", "作品名", errors, true);
  const rowIds = new Set();
  const rows = [];
  if (!Array.isArray(input.rows)) {
    errors.rows = "作品の行を確認してください。";
    return result({ name, rows }, errors);
  }
  input.rows.forEach((row, index) => {
    const { id, cardId, gapMs } = row ?? {};
    if (!isId(id) || rowIds.has(id)) errors[`rows.${index}.id`] = "行を作り直してください。";
    if (!isId(cardId)) errors[`rows.${index}.cardId`] = "カードを選んでください。";
    if (!isValidWalkGap(gapMs)) errors[`rows.${index}.gapMs`] = walkGapError;
    rowIds.add(id);
    rows.push({ id, cardId, gapMs });
  });
  return result({ name, rows }, errors);
}

function entries(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value) : [];
}

async function restoreDrafts(drafts, get) {
  const restored = initialWorkState().drafts;
  for (const kind of draftKinds) {
    const kept = [];
    for (const [key, draft] of entries(drafts?.[kind])) {
      if (!draft || typeof draft !== "object" || Array.isArray(draft)) continue;
      if (kind === "cards") {
        const card = key.startsWith("new:") ? null : await get("cards", key);
        const recordingId = card?.recordingId ?? draft.recordingId;
        if (!card && key !== newCardDraftKey(recordingId)) continue;
        const recording = await get("recordings", recordingId);
        if (!recording) continue;
        const range = isValidRange(draft, recording.durationMs)
          ? {} : initialRange(recording.durationMs);
        kept.push([key, { ...draft, ...range, recordingId }]);
      } else if ((kind === "walks" && key === newWalkDraftKey) || await get(kind, key)) {
        kept.push([key, draft]);
      }
    }
    restored[kind] = Object.fromEntries(kept);
  }
  return restored;
}

async function restoreSelection(view, selected, drafts, get) {
  const selection = initialSelection();
  if (view === "recordings" || view === "explorer") {
    const recording = await get("recordings", selected?.recordingId);
    if (!recording) return { view: "recordings", selection };
    selection.recordingId = recording.id;
  }
  if (view === "cards" || view === "explorer" || view === "recordings") {
    const card = await get("cards", selected?.cardId);
    if (card && (view === "cards" ? await get("recordings", card.recordingId)
      : card.recordingId === selection.recordingId)) {
      selection.cardId = card.id;
    } else if (view === "explorer" && selected?.cardId) {
      return { view: "cards", selection: initialSelection() };
    }
  }
  if (view === "walks") {
    const walk = await get("walks", selected?.walkId);
    selection.walkId = walk?.id ?? null;
    const draft = selected?.walkId ? walk && drafts.walks[walk.id] : drafts.walks[newWalkDraftKey];
    const rows = draft?.rows ?? walk?.rows;
    if (isId(selected?.rowId) && Array.isArray(rows) && rows.some((row) => row?.id === selected.rowId)) {
      selection.rowId = selected.rowId;
    }
    if ((walk || draft) && (!selected?.rowId || selection.rowId)) {
      const card = await get("cards", selected?.cardId);
      if (card && await get("recordings", card.recordingId)) selection.cardId = card.id;
    }
  }
  return { view, selection };
}

export async function reconcileWorkState(saved, read) {
  const cache = new Map();
  function get(store, id) {
    if (!isId(id)) return undefined;
    const key = JSON.stringify([store, id]);
    if (!cache.has(key)) cache.set(key, read(store, id));
    return cache.get(key);
  }
  const drafts = await restoreDrafts(saved?.drafts, get);
  const ranges = [];
  for (const [id, range] of entries(saved?.rangesByRecordingId)) {
    const recording = await get("recordings", id);
    if (!recording) continue;
    ranges.push([id, isValidRange(range, recording.durationMs)
      ? { startMs: range.startMs, endMs: range.endMs } : initialRange(recording.durationMs)]);
  }
  const view = Object.hasOwn(views, saved?.view) ? saved.view : "recordings";
  let active = await restoreSelection(view, saved?.selection, drafts, get);
  const origin = saved?.explorerOrigin;
  const restoredOrigin = view === "explorer" && origin?.view !== "explorer" && Object.hasOwn(views, origin?.view)
    ? await restoreSelection(origin.view, origin.selection, drafts, get) : null;
  const explorerOrigin = active.view === "explorer" ? restoredOrigin : null;
  if (view === "explorer" && active.view !== "explorer" && restoredOrigin) active = restoredOrigin;
  let cardPicker = null;
  const picker = saved?.cardPicker;
  if (active.view === "cards" && ["add", "replace"].includes(picker?.mode)) {
    const target = await restoreSelection("walks", picker, drafts, get);
    const { walkId, rowId } = target.selection;
    const hasWalk = picker.walkId ? walkId : Object.hasOwn(drafts.walks, newWalkDraftKey);
    if (hasWalk && (picker.mode === "add" || rowId)) {
      cardPicker = { mode: picker.mode, walkId, rowId };
    } else {
      Object.assign(active, target);
    }
  }
  return { ...active, explorerOrigin, cardPicker, rangesByRecordingId: Object.fromEntries(ranges), drafts };
}
