(() => {
  "use strict";

  const { validateSavedState } = window.Dandori.model;
  const storageKey = "dandori-keiko:v1";

  function loadState() {
    let raw;
    try {
      raw = window.localStorage.getItem(storageKey);
    } catch {
      return { kind: "unavailable", message: "保存データを読み込めませんでした。" };
    }
    if (raw === null) return { kind: "missing", raw };

    let value;
    try {
      value = JSON.parse(raw);
    } catch {
      return { kind: "corrupt", raw, message: "保存データの JSON を読み取れません。" };
    }
    return { ...validateSavedState(value), raw };
  }

  function saveState(nextState, expectedRaw) {
    const validation = validateSavedState(nextState);
    if (validation.kind !== "ok") return { kind: "invalid", message: validation.message };
    try {
      const raw = JSON.stringify(nextState);
      const storage = window.localStorage;
      if (storage.getItem(storageKey) !== expectedRaw) return { kind: "external" };
      storage.setItem(storageKey, raw);
      return { kind: "ok", raw };
    } catch {
      return { kind: "unavailable" };
    }
  }

  function deleteState(expectedRaw) {
    try {
      const storage = window.localStorage;
      if (storage.getItem(storageKey) !== expectedRaw) return { kind: "external" };
      storage.removeItem(storageKey);
      return { kind: "ok", raw: null };
    } catch {
      return { kind: "unavailable" };
    }
  }

  function subscribeToExternalChanges(listener) {
    function onStorage(event) {
      if (event.key !== storageKey && event.key !== null) return;
      try {
        if (event.storageArea !== window.localStorage) return;
      } catch {
        return;
      }
      listener();
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }

  window.Dandori.storage = Object.freeze({ storageKey, loadState, saveState, deleteState, subscribeToExternalChanges });
})();
