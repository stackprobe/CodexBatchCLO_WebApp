import { loadContent } from "./content.js";
import { SCHEMA_VERSION } from "./domain/model.js";
import { isInitialRecord, isSavedRecord, readPublicationSnapshots } from "./domain/saved-record.js";

const DB_NAME = "yohaku-editorial";
const DB_VERSION = 1;
const STORE_NAME = "play";
const RECORD_KEY = "current";

const ERROR_MESSAGES = {
  open: "保存領域を開けませんでした。",
  read: "保存データを読み込めませんでした。",
  write: "保存できませんでした。",
  "invalid-record": "保存データの内容に異常があります。",
  "unsupported-version": "対応していない形式の保存データです。",
  "invalid-update": "保存しようとしたデータの内容に異常があります。",
};

function failure(code, publications = []) {
  return { status: "error", code, message: ERROR_MESSAGES[code], publications };
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
    let blocked = false;
    request.onupgradeneeded = () => {
      if (blocked) {
        request.transaction.abort();
        return;
      }
      request.result.createObjectStore(STORE_NAME);
    };
    request.onblocked = () => {
      blocked = true;
      reject();
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) {
        database.close();
        return;
      }
      database.onversionchange = () => database.close();
      resolve(database);
    };
  });
}

function transact(database, mode, handleRecord) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    let result;
    let operationError;
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(operationError ?? transaction.error);

    const store = transaction.objectStore(STORE_NAME);
    // A cursor distinguishes an absent key from a corrupt, stored undefined value.
    const request = store.openCursor(RECORD_KEY);
    request.onsuccess = () => {
      try {
        result = handleRecord(request.result, store);
      } catch (error) {
        operationError = error;
        transaction.abort();
      }
    };
  });
}

async function withRecord(mode, errorCode, handleRecord) {
  let database;
  try {
    database = await openDatabase();
  } catch {
    return failure("open");
  }

  try {
    return await transact(database, mode, handleRecord);
  } catch {
    return failure(errorCode);
  } finally {
    database.close();
  }
}

function restore(record, content) {
  if (Number.isSafeInteger(record?.schemaVersion) && record.schemaVersion !== SCHEMA_VERSION) {
    return failure("unsupported-version");
  }
  if (content === null) {
    return record?.schemaVersion === SCHEMA_VERSION && Array.isArray(record.publications)
      ? { status: "history-only", publications: readPublicationSnapshots(record) }
      : failure("invalid-record");
  }
  if (!isSavedRecord(record, content)) {
    return failure("invalid-record", readPublicationSnapshots(record));
  }
  return { status: "loaded", record };
}

export function loadRecord(content) {
  return withRecord("readonly", "read", (cursor) => (
    cursor ? restore(cursor.value, content) : { status: "missing" }
  ));
}

export async function initializeRecord(record, content) {
  let initial;
  try {
    if (content === undefined) {
      content = loadContent();
    }
    initial = structuredClone(record);
    if (!content || !isInitialRecord(initial, content)) {
      return failure("invalid-update");
    }
  } catch {
    return failure("invalid-update");
  }
  return withRecord("readwrite", "write", (cursor, store) => {
    if (cursor) {
      return restore(cursor.value, content);
    }
    store.add(initial, RECORD_KEY);
    return { status: "initialized", record: initial };
  });
}

export async function commitRecord(expectedRevision, nextRecord, content) {
  let next;
  try {
    if (content === undefined) {
      content = loadContent();
    }
    if (!content || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0
      || expectedRevision === Number.MAX_SAFE_INTEGER) {
      return failure("invalid-update");
    }
    next = structuredClone(nextRecord);
  } catch {
    return failure("invalid-update");
  }

  return withRecord("readwrite", "write", (cursor, store) => {
    if (!cursor) {
      return failure("invalid-record");
    }
    const saved = restore(cursor.value, content);
    if (saved.status !== "loaded") {
      return saved;
    }
    if (saved.record.revision !== expectedRevision) {
      return { status: "conflict", record: saved.record };
    }
    if (!isSavedRecord(next, content)) {
      return failure("invalid-update");
    }
    const committed = { ...next, revision: saved.record.revision + 1 };
    store.put(committed, RECORD_KEY);
    return { status: "committed", record: committed };
  });
}
