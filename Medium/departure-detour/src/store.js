import { createEmptyData, SCHEMA_VERSION, validateData } from './model.js';

export const STORAGE_KEY = 'departure-detour:data';

export class StoreError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'StoreError';
    this.code = code;
  }
}

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function emptySnapshot(revision = 0) {
  return { schemaVersion: SCHEMA_VERSION, revision, data: createEmptyData() };
}

function decode(raw) {
  if (raw === null) return emptySnapshot();
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new StoreError('corrupt', '保存データのJSONを読み取れません。', { cause });
  }
  if (!parsed || typeof parsed !== 'object' || !Number.isSafeInteger(parsed.schemaVersion)) {
    throw new StoreError('corrupt', '保存データの版情報が正しくありません。');
  }
  if (parsed.schemaVersion !== SCHEMA_VERSION) {
    throw new StoreError('version', `保存データの版（${parsed.schemaVersion}）に対応していません。`);
  }
  try {
    if (!Number.isSafeInteger(parsed.revision) || parsed.revision < 0) {
      throw new Error('更新番号が正しくありません。');
    }
    validateData(parsed.data);
  } catch (cause) {
    throw new StoreError('corrupt', `保存データを復元できません。${cause.message}`, { cause });
  }
  return parsed;
}

export function createStore(host = window) {
  let snapshot = freeze(emptySnapshot());
  let raw;
  let loaded = false;
  let issue = null;
  const subscribers = new Set();

  function notify() {
    for (const subscriber of subscribers) {
      try {
        subscriber(snapshot, issue);
      } catch (error) {
        console.error('保存状態の通知を処理できませんでした。', error);
      }
    }
  }

  function read() {
    try {
      return host.localStorage.getItem(STORAGE_KEY);
    } catch (cause) {
      throw new StoreError('unavailable', 'このブラウザのLocalStorageを利用できません。ブラウザの設定を確認して再読み込みしてください。', { cause });
    }
  }

  function markConflict() {
    if (issue?.code !== 'conflict') {
      issue = new StoreError('conflict', '別のタブで保存データが更新されました。再読み込みしてから編集してください。');
      notify();
    }
    return issue;
  }

  function checkCurrent() {
    let current;
    try {
      current = read();
    } catch (error) {
      issue = error;
      notify();
      throw error;
    }
    if (current !== raw) throw markConflict();
  }

  function requireLoaded() {
    if (!loaded) throw new StoreError('unloaded', '保存データを読み込んでください。');
  }

  function publish(nextRaw, nextSnapshot) {
    const prepared = freeze(nextSnapshot);
    try {
      host.localStorage.setItem(STORAGE_KEY, nextRaw);
    } catch (cause) {
      if (cause.name === 'SecurityError') {
        issue = new StoreError('unavailable', 'LocalStorageへの書き込みが許可されていません。ブラウザの設定を確認してください。', { cause });
        notify();
        throw issue;
      }
      throw new StoreError('write', '保存できませんでした。入力は保持されています。ストレージの空き容量や設定を確認し、再試行してください。', { cause });
    }
    raw = nextRaw;
    snapshot = prepared;
    issue = null;
    notify();
    return snapshot;
  }

  function onStorage(event) {
    if (!loaded || (event.key !== null && event.key !== STORAGE_KEY)) return;
    // A queued event may describe a value older than one already read by this tab.
    try {
      checkCurrent();
    } catch (error) {
      if (!(error instanceof StoreError)) throw error;
    }
  }

  host.addEventListener('storage', onStorage);

  return {
    load() {
      if (loaded) return snapshot;
      loaded = true;
      try {
        raw = read();
        snapshot = freeze(decode(raw));
      } catch (error) {
        issue = error;
      }
      notify();
      return snapshot;
    },
    getSnapshot: () => snapshot,
    getIssue: () => issue,
    subscribe(listener) {
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    commit(expectedRevision, update) {
      requireLoaded();
      if (issue) throw issue;
      checkCurrent();
      if (expectedRevision !== snapshot.revision) {
        throw new StoreError('revision', '画面のデータが古くなりました。再読み込みしてから編集してください。');
      }
      if (!Number.isSafeInteger(snapshot.revision + 1)) {
        throw new StoreError('revision', '保存データの更新番号が上限に達しました。');
      }
      const base = snapshot;
      const data = structuredClone(base.data);
      const result = update(data);
      if (result?.then) throw new TypeError('保存候補は同期処理で更新してください。');
      validateData(data);
      const nextRaw = JSON.stringify({ schemaVersion: SCHEMA_VERSION, revision: base.revision + 1, data });
      const nextSnapshot = decode(nextRaw);
      if (snapshot !== base) throw new StoreError('revision', '保存処理中にデータが更新されました。');
      checkCurrent();
      return publish(nextRaw, nextSnapshot);
    },
    reset({ confirmed } = {}) {
      requireLoaded();
      if (confirmed !== true) return false;
      if (!['corrupt', 'version'].includes(issue?.code)) {
        throw new StoreError('reset', '初期化できる保存データがありません。');
      }
      checkCurrent();
      const next = emptySnapshot(snapshot.revision + 1);
      publish(JSON.stringify(next), next);
      return true;
    },
    dispose() {
      host.removeEventListener('storage', onStorage);
      subscribers.clear();
    },
  };
}
