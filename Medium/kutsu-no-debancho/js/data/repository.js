import { initialSnapshot, METADATA_ID, RECORD_STORES, SCHEMA_VERSION, STORES } from '../domain/model.js';
import { isUuid, ValidationError } from '../domain/validation.js';

const DATABASE_NAME = 'kutsu-no-debancho';

export class StorageError extends Error {
  constructor(operation, cause) {
    const message = operation === 'load'
      ? '保存済みデータを読み込めませんでした。もう一度お試しください。'
      : cause?.name === 'QuotaExceededError'
        ? 'ブラウザの保存容量が不足しています。空き容量を確保して再試行してください。'
        : 'データを保存できませんでした。もう一度お試しください。';
    super(message, { cause });
    this.name = 'StorageError';
  }
}

export class ConflictError extends Error {
  constructor(message = 'ほかのタブで関連データが更新されました。最新版を読み込んでから編集し直してください。') {
    super(message);
    this.name = 'ConflictError';
  }
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, SCHEMA_VERSION);
    let blocked = false;
    request.onupgradeneeded = event => {
      if (event.oldVersion !== 0) return;
      const initial = initialSnapshot();
      for (const name of STORES) {
        const store = request.result.createObjectStore(name, { keyPath: 'id' });
        const records = name === 'metadata' ? [initial.metadata] : initial[name];
        for (const record of records) store.add(record);
      }
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('データベースの更新がほかのタブでブロックされました。'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
  });
}

// The final request callback runs while the transaction is still active.
function readInTransaction(database, mode, useSnapshot) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORES, mode);
    const snapshot = {};
    let remaining = STORES.length;
    let failure;
    let result;
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Transaction aborted'));
    for (const name of STORES) {
      const store = transaction.objectStore(name);
      const request = name === 'metadata' ? store.get(METADATA_ID) : store.getAll();
      request.onsuccess = () => {
        snapshot[name] = request.result;
        remaining -= 1;
        if (remaining !== 0) return;
        try {
          if (snapshot.metadata?.schemaVersion !== SCHEMA_VERSION || !snapshot.metadata.settings
            || !Number.isSafeInteger(snapshot.metadata.revision) || !snapshot.metadata.versions) {
            throw new Error('Invalid metadata');
          }
          result = useSnapshot(snapshot, transaction);
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
    }
  });
}

async function run(operation, useSnapshot) {
  let database;
  try {
    database = await openDatabase();
    return await readInTransaction(database, operation === 'load' ? 'readonly' : 'readwrite', useSnapshot);
  } catch (error) {
    if (error instanceof ConflictError || error instanceof ValidationError) throw error;
    throw new StorageError(operation, error);
  } finally {
    database?.close();
  }
}

function recordVersion(snapshot, store, id) {
  return snapshot[store].some(record => record.id === id)
    ? snapshot.metadata.versions[store]?.[id] ?? 0
    : null;
}

export function expectRecords(snapshot, references) {
  return references.map(({ store, id }) => {
    if (!RECORD_STORES.includes(store) || !isUuid(id)) throw new ValidationError('照合対象の識別子が不正です。');
    return { store, id, version: recordVersion(snapshot, store, id) };
  });
}

export function loadSnapshot() {
  return run('load', snapshot => snapshot);
}

function prepareChanges(snapshot, expected, changes) {
  for (const { store, id, version } of expected) {
    if (!RECORD_STORES.includes(store) || !isUuid(id)) throw new ValidationError('照合対象の識別子が不正です。');
    if (recordVersion(snapshot, store, id) !== version) throw new ConflictError();
  }
  const revision = snapshot.metadata.revision + 1;
  const versions = structuredClone(snapshot.metadata.versions);
  const next = { ...snapshot, metadata: { ...snapshot.metadata, revision, versions } };
  const changed = new Set();
  for (const { store, id, record } of changes) {
    if (!RECORD_STORES.includes(store) || !isUuid(id)
      || (record !== null && record?.id !== id)) throw new ValidationError('保存するレコードの識別子が不正です。');
    if (!expected.some(reference => reference.store === store && reference.id === id)) {
      throw new ValidationError('変更するレコードの比較基準がありません。');
    }
    const key = `${store}/${id}`;
    if (changed.has(key)) throw new ValidationError('同じレコードが変更に複数含まれています。');
    changed.add(key);
    const records = next[store].filter(item => item.id !== id);
    const storeVersions = versions[store] ??= {};
    if (record === null) delete storeVersions[id];
    else {
      storeVersions[id] = revision;
      records.push(record);
    }
    next[store] = records;
  }
  return next;
}

export function validateReferences(snapshot) {
  const ids = Object.fromEntries(RECORD_STORES.map(store => [store, new Set(snapshot[store].map(record => record.id))]));
  const requireId = (store, id) => {
    if (!ids[store].has(id)) throw new ValidationError('参照先のデータが見つかりません。最新版をご確認ください。');
  };
  const optionalId = (store, id) => { if (id != null) requireId(store, id); };
  for (const shoe of snapshot.shoes) {
    if (!Array.isArray(shoe.purposeIds) || !shoe.purposeIds.length) throw new ValidationError('用途を選択してください。', 'purposeIds');
    for (const id of shoe.purposeIds) requireId('purposes', id);
    optionalId('photos', shoe.photoId);
  }
  for (const placement of snapshot.placements) {
    requireId('shoes', placement.shoeId);
    optionalId('locations', placement.locationId);
  }
  for (const record of snapshot.careRecords) {
    requireId('shoes', record.shoeId);
    optionalId('outings', record.outingId);
  }
  for (const note of snapshot.environmentNotes) requireId('locations', note.locationId);
  for (const outing of snapshot.outings) {
    requireId('purposes', outing.purposeId);
    optionalId('shoes', outing.reservedShoeId);
  }
  for (const repair of snapshot.repairs) {
    requireId('shoes', repair.shoeId);
    for (const id of repair.photoIds) requireId('photos', id);
  }
}

export function commit({ expected = [], changes, validate, restoreRevision }) {
  return run('save', (snapshot, transaction) => {
    if (restoreRevision !== undefined && restoreRevision !== (snapshot.metadata.restoreRevision ?? 0)) {
      throw new ConflictError();
    }
    const next = prepareChanges(snapshot, expected, changes);
    validateReferences(next);
    const validation = validate?.(next, snapshot);
    if (validation && typeof validation.then === 'function') {
      void Promise.resolve(validation).catch(() => {});
      throw new ValidationError('保存時の整合性検証は同期処理で行ってください。');
    }
    for (const { store, id, record } of changes) {
      const target = transaction.objectStore(store);
      if (record === null) target.delete(id);
      else target.put(record);
    }
    transaction.objectStore('metadata').put(next.metadata);
    return next;
  });
}

export function saveViewSettings(screen, settings, restoreRevision) {
  return run('save', (snapshot, transaction) => {
    if (restoreRevision !== undefined && restoreRevision !== (snapshot.metadata.restoreRevision ?? 0)) {
      throw new ConflictError();
    }
    if (!Object.hasOwn(snapshot.metadata.settings, screen)) throw new ValidationError('表示設定の画面が不正です。');
    snapshot.metadata.settings[screen] = { ...snapshot.metadata.settings[screen], ...settings };
    snapshot.metadata.revision += 1;
    transaction.objectStore('metadata').put(snapshot.metadata);
    return snapshot;
  });
}

export function replaceAll({ records, settings }, expectedRevision) {
  return run('save', (snapshot, transaction) => {
    if (snapshot.metadata.revision !== expectedRevision) {
      throw new ConflictError('確認中に保存済みデータが変わりました。復元画面を開き直して確認してください。');
    }
    const revision = snapshot.metadata.revision + 1;
    const versions = {};
    for (const name of RECORD_STORES) {
      const store = transaction.objectStore(name);
      store.clear();
      versions[name] = {};
      for (const record of records[name]) {
        store.add(record);
        versions[name][record.id] = revision;
      }
    }
    const metadata = {
      id: METADATA_ID, schemaVersion: SCHEMA_VERSION, settings, revision, versions, restoreRevision: revision,
    };
    transaction.objectStore('metadata').put(metadata);
    return { ...records, metadata };
  });
}
