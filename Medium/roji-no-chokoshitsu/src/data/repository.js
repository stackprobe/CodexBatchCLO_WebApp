import { stores } from './schema.js';

const databaseName = 'roji-no-chokoshitsu';
const revisionId = 'revision';

function resultOf(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function openRepository() {
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(databaseName, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      for (const store of stores) {
        if (!request.result.objectStoreNames.contains(store)) {
          request.result.createObjectStore(store, { keyPath: 'id' });
        }
      }
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('別のタブで保存先が使用されています。'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      if (blocked) {
        request.result.close();
        return;
      }
      resolve(connect(request.result));
    };
  });
}

function connect(database) {
  const listeners = new Set();
  let channel;
  let revision = 0;
  try {
    channel = new BroadcastChannel(`${databaseName}-changes`);
    channel.onmessage = ({ data }) => {
      if (Number.isSafeInteger(data) && data > revision) void checkRevision();
    };
  } catch {
    // フォーカスが戻ったときにも IndexedDB のリビジョンを確認する。
  }

  async function transact(names, mode, work) {
    const transaction = database.transaction([...new Set([...names, 'metadata'])], mode);
    const done = new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error ?? new Error('保存処理が中断されました。'));
    });
    const read = (store, id) => resultOf(transaction.objectStore(store).get(id));
    const readAll = store => resultOf(transaction.objectStore(store).getAll());
    const put = (store, value) => resultOf(transaction.objectStore(store).put(value));
    const remove = (store, id) => resultOf(transaction.objectStore(store).delete(id));
    const clear = store => resultOf(transaction.objectStore(store).clear());
    const pending = (async () => {
      try {
        return await work({ read, readAll, put, remove, clear });
      } catch (error) {
        try { transaction.abort(); } catch { /* すでに終了している。 */ }
        throw error;
      }
    })();
    const [value] = await Promise.all([pending, done]);
    return value;
  }

  function publish(nextRevision) {
    if (nextRevision <= revision) return;
    revision = nextRevision;
    for (const listener of listeners) {
      try {
        listener(revision);
      } catch (error) {
        console.error(error);
      }
    }
  }

  async function checkRevision() {
    try {
      const saved = await transact([], 'readonly', tx => tx.read('metadata', revisionId));
      publish(saved?.value ?? 0);
    } catch {
      // 保存先の状態は次の読み込み・保存操作でも確認する。
    }
  }

  const onVisible = () => {
    if (document.visibilityState === 'visible') void checkRevision();
  };
  const onFocus = () => { void checkRevision(); };
  window.addEventListener('focus', onFocus);
  window.addEventListener('pageshow', onFocus);
  document.addEventListener('visibilitychange', onVisible);
  database.onversionchange = () => database.close();

  return {
    async readSnapshot(names = stores) {
      const requested = [...new Set(names)];
      const { data, revision: savedRevision } = await transact(requested, 'readonly', async tx => {
        const [entries, saved] = await Promise.all([
          Promise.all(requested.map(async name => [name, await tx.readAll(name)])),
          tx.read('metadata', revisionId),
        ]);
        return { data: Object.fromEntries(entries), revision: saved?.value ?? 0 };
      });
      return { ...data, revision: savedRevision };
    },

    async commit(names, mutation) {
      const { value, nextRevision } = await transact(names, 'readwrite', async tx => {
        const saved = await tx.read('metadata', revisionId);
        const value = await mutation(tx, saved?.value ?? 0);
        const nextRevision = (saved?.value ?? 0) + 1;
        await tx.put('metadata', { id: revisionId, value: nextRevision });
        return { value, nextRevision };
      });
      publish(nextRevision);
      try { channel?.postMessage(nextRevision); } catch { /* IndexedDB に保存済み。 */ }
      return value;
    },

    subscribe(listener) {
      listeners.add(listener);
      void checkRevision();
      return () => listeners.delete(listener);
    },
  };
}
