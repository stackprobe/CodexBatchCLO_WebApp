import { initialSelection, initialWorkState, newCardDraftKey, reconcileWorkState } from "./model.js";
import { workStateKey } from "./db.js";

const stateChange = (value) => ({ type: "put", store: "workState", value });

function withoutKey(object, key) {
  return Object.fromEntries(Object.entries(object).filter(([name]) => name !== key));
}

function withoutDraft(state, store, key) {
  return {
    ...state,
    drafts: { ...state.drafts, [store]: withoutKey(state.drafts[store], key) },
  };
}

function withoutEntity(state, store, id) {
  const next = withoutDraft(state, store, id);
  const field = { recordings: "recordingId", cards: "cardId", walks: "walkId" }[store];
  for (const screen of [next, next.explorerOrigin && { ...next.explorerOrigin }]) {
    if (!screen) continue;
    if (screen !== next) next.explorerOrigin = screen;
    if (screen.selection[field] !== id) continue;
    const selection = { ...screen.selection, [field]: null };
    if (store !== "cards") {
      selection.cardId = null;
      selection.rowId = null;
    }
    if (screen.view === "explorer") {
      next.view = store;
      next.selection = initialSelection();
      next.explorerOrigin = null;
    } else {
      screen.selection = selection;
    }
  }
  if (store === "recordings") {
    next.rangesByRecordingId = withoutKey(next.rangesByRecordingId, id);
    return withoutDraft(next, "cards", newCardDraftKey(id));
  }
  if (store === "walks" && next.cardPicker?.walkId === id) {
    next.cardPicker = null;
    next.view = "walks";
    next.selection = initialSelection();
  }
  return next;
}

export function createWorkState(db, {
  delayMs = 250, onSaveError = () => {}, onSaveSuccess = () => {},
} = {}) {
  let state = initialWorkState();
  let lastFlushed = state;
  let timer;
  let queue = Promise.resolve();

  function enqueue(operation) {
    const task = queue.then(operation);
    queue = task.catch(() => {});
    return task;
  }

  function read() {
    return structuredClone(state);
  }

  function restore() {
    return enqueue(async () => {
      const saved = await db.get("workState", workStateKey);
      state = await reconcileWorkState(saved, db.get);
      lastFlushed = state;
      return read();
    });
  }

  function flush() {
    clearTimeout(timer);
    return enqueue(async () => {
      const pending = state;
      if (pending === lastFlushed) return;
      await db.commit([stateChange(pending)]);
      lastFlushed = pending;
    });
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      flush().then(onSaveSuccess, onSaveError);
    }, delayMs);
  }

  function update(patch) {
    state = { ...state, ...structuredClone(patch) };
    schedule();
    return read();
  }

  function setRange(recordingId, range) {
    state = { ...state, rangesByRecordingId: { ...state.rangesByRecordingId, [recordingId]: structuredClone(range) } };
    schedule();
  }

  function setDraft(store, key, value) {
    state = {
      ...state,
      drafts: { ...state.drafts, [store]: { ...state.drafts[store], [key]: structuredClone(value) } },
    };
    schedule();
  }

  function confirm(changes, draft, { resetRangeFor } = {}) {
    const writes = structuredClone(changes);
    let clearDraft = (current) => current;
    if (draft) {
      const { store, key } = draft;
      const submitted = state.drafts[store][key];
      clearDraft = (current) => {
        if (current.drafts[store][key] !== submitted) return current;
        const next = withoutDraft(current, store, key);
        if (resetRangeFor) next.rangesByRecordingId = withoutKey(next.rangesByRecordingId, resetRangeFor);
        return next;
      };
    }
    return enqueue(async () => {
      await db.commit([...writes, stateChange(clearDraft(state))]);
      state = clearDraft(state);
    });
  }

  function discardDraft(store, key, options) {
    return confirm([], { store, key }, options);
  }

  function remove(store, id, removeFromDb) {
    return enqueue(async () => {
      const next = withoutEntity(state, store, id);
      const result = await removeFromDb(id, next);
      if (result.ok) state = withoutEntity(state, store, id);
      return result;
    });
  }

  return {
    read, restore, update, flush, setRange, setDraft, confirm, discardDraft,
    deleteRecording: (id) => remove("recordings", id, db.deleteRecording),
    deleteCard: (id) => remove("cards", id, db.deleteCard),
    deleteWalk: (id) => remove("walks", id, async (walkId, next) => {
      await db.commit([{ type: "delete", store: "walks", id: walkId }, stateChange(next)]);
      return { ok: true };
    }),
  };
}
