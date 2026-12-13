const databaseName = 'refrigerator-next-year';
const schemaVersion = 1;
const stores = ['ingredients', 'sessions', 'mealRecords', 'messages', 'appState'];
const stateKey = 'app';
let connection;

export class StorageUnavailableError extends Error {}
export class StorageWriteError extends Error {}
export class RevisionConflictError extends Error {}

function openDatabase() {
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, schemaVersion);
      let blocked = false;
      request.onupgradeneeded = () => {
        const db = request.result;
        for (const name of stores) {
          const store = db.createObjectStore(name, { keyPath: 'id' });
          if (name === 'mealRecords') store.createIndex('sessionId', 'sessionId', { unique: true });
          if (name === 'messages') store.createIndex('mealRecordId', 'mealRecordId', { unique: true });
          if (name === 'appState') {
            store.add({ id: stateKey, schemaVersion, activeSessionId: null, revision: 0 });
          }
        }
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => {
        blocked = true;
        reject(new Error('Database upgrade is blocked'));
      };
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) {
          db.close();
          return;
        }
        db.onversionchange = () => {
          db.close();
          connection = undefined;
        };
        resolve(db);
      };
    }).catch(error => {
      connection = undefined;
      throw new StorageUnavailableError('IndexedDB を開けません。', { cause: error });
    });
  }
  return connection;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionResult(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(true);
    transaction.onabort = () => reject(transaction.error || new Error('Transaction aborted'));
  });
}

export async function readSnapshot({ checkWritable = false } = {}) {
  try {
    const db = await openDatabase();
    const transaction = db.transaction(stores, checkWritable ? 'readwrite' : 'readonly');
    const [ingredients, sessions, mealRecords, messages, appState] = await Promise.all([
      ...stores.slice(0, -1).map(name => requestResult(transaction.objectStore(name).getAll())),
      requestResult(transaction.objectStore('appState').get(stateKey)),
      transactionResult(transaction),
    ]);
    if (!appState) throw new Error('Missing app state');
    return { ingredients, sessions, mealRecords, messages, appState, revision: appState.revision };
  } catch (error) {
    throw new StorageUnavailableError('保存データを読み込めません。', { cause: error });
  }
}

// operation 内では同じトランザクションのリクエストのみを待つ。
export async function runWrite(storeNames, expectedRevision, operation) {
  const db = await openDatabase();
  let transaction;
  try {
    transaction = db.transaction([...new Set([...storeNames, 'appState'])], 'readwrite');
  } catch (error) {
    throw new StorageWriteError('保存処理を開始できません。', { cause: error });
  }

  const completion = transactionResult(transaction).then(
    () => null,
    error => error,
  );
  const store = name => transaction.objectStore(name);
  let revision;
  let result;
  try {
    const state = await requestResult(store('appState').get(stateKey));
    if (!state) throw new StorageWriteError('保存状態を読み込めません。');
    if (state.revision !== expectedRevision) throw new RevisionConflictError();
    const changes = {
      get: (name, key) => requestResult(store(name).get(key)),
      getAll: name => requestResult(store(name).getAll()),
      getByIndex: (name, index, key) => requestResult(store(name).index(index).get(key)),
      add: (name, value) => requestResult(store(name).add(value)),
      put: (name, value) => requestResult(store(name).put(value)),
      delete: (name, key) => requestResult(store(name).delete(key)),
    };
    result = await operation(changes, state);
    revision = expectedRevision + 1;
    await changes.put('appState', { ...state, id: stateKey, schemaVersion, revision });
  } catch (error) {
    try {
      transaction.abort();
    } catch {
      // リクエストの失敗ですでに中止された場合も、結果を待つ。
    }
    await completion;
    if (error instanceof DOMException) {
      throw new StorageWriteError('保存に失敗しました。', { cause: error });
    }
    throw error;
  }

  const failure = await completion;
  if (failure) throw new StorageWriteError('保存を確定できません。', { cause: failure });
  return { result, revision };
}

export function createId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
