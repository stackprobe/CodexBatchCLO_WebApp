import { validateSession } from "./session.js";

export const SAVE_KEY = "shiki-town-duty.session";

export function loadSession() {
  let raw;
  try {
    raw = globalThis.localStorage.getItem(SAVE_KEY);
  } catch {
    return { status: "unreadable", reason: "access", raw: undefined };
  }
  if (raw === null) return { status: "empty", raw };

  try {
    const session = JSON.parse(raw);
    if (validateSession(session)) return { status: "valid", session, raw };
  } catch {
    return { status: "unreadable", reason: "format", raw };
  }
  return { status: "unreadable", reason: "format", raw };
}

export function saveSession(nextSession, expectedRaw) {
  try {
    const storage = globalThis.localStorage;
    const currentRaw = storage.getItem(SAVE_KEY);
    if (currentRaw !== expectedRaw) return { ok: false, reason: "conflict" };
    const session = { ...nextSession, savedAt: new Date().toISOString() };
    const raw = JSON.stringify(session);
    storage.setItem(SAVE_KEY, raw);
    return { ok: true, session, raw };
  } catch {
    return { ok: false, reason: "write" };
  }
}

export function subscribeToSaveChanges(listener) {
  function onStorage(event) {
    if (event.key !== SAVE_KEY && event.key !== null) return;
    let raw;
    try {
      const storage = globalThis.localStorage;
      if (event.storageArea !== storage) return;
      raw = storage.getItem(SAVE_KEY);
    } catch {
      return;
    }
    listener(raw);
  }
  globalThis.addEventListener("storage", onStorage);
  return () => globalThis.removeEventListener("storage", onStorage);
}
