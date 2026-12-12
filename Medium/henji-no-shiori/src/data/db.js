export const DATABASE_NAME = 'henji-no-shiori';
export const DATABASE_VERSION = 1;
export const STORE_KEYS = Object.freeze({
  questions: 'id',
  fragments: 'id',
  letters: 'id',
  replies: 'letterId',
});

const errorMessages = {
  unavailable: 'このブラウザで保存機能を利用できません。',
  open: '保存領域を開けませんでした。',
  blocked: '保存領域の準備が中断されています。このアプリの別のタブを閉じてから再試行してください。',
  read: '保存内容を読み込めませんでした。',
  write: '保存できませんでした。',
  conflict: '保存内容が変更されています。現在の保存内容を読み直してください。',
};

export class DataError extends Error {
  constructor(code, { message = errorMessages[code], cause } = {}) {
    super(message, { cause });
    this.name = 'DataError';
    this.code = code;
  }
}

export function openDatabase() {
  return new Promise((resolve, reject) => {
    let request;
    try {
      const factory = globalThis.indexedDB;
      if (!factory) throw new DataError('unavailable');
      request = factory.open(DATABASE_NAME, DATABASE_VERSION);
    } catch (cause) {
      reject(cause instanceof DataError ? cause : new DataError('unavailable', { cause }));
      return;
    }

    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new DataError('blocked'));
    };
    request.onupgradeneeded = event => {
      if (event.oldVersion !== 0) return;
      for (const [name, keyPath] of Object.entries(STORE_KEYS)) {
        request.result.createObjectStore(name, { keyPath });
      }
    };
    request.onerror = () => reject(new DataError('open', { cause: request.error }));
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) {
        db.close();
        return;
      }
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

export function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// The callback may await requests belonging to this transaction.
export async function runTransaction(db, names, mode, operation) {
  const errorCode = mode === 'readonly' ? 'read' : 'write';
  let transaction;
  try {
    transaction = db.transaction(names, mode);
  } catch (cause) {
    throw new DataError(errorCode, { cause });
  }

  const completion = new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });

  const work = (async () => {
    try {
      return await operation(transaction);
    } catch (cause) {
      try {
        transaction.abort();
      } catch {
        // A failed request may have already aborted the transaction.
      }
      throw cause;
    }
  })();

  try {
    const [result] = await Promise.all([work, completion]);
    return result;
  } catch (cause) {
    await completion.catch(() => {});
    if (cause instanceof DataError) throw cause;
    throw new DataError(cause?.name === 'ConstraintError' ? 'conflict' : errorCode, { cause });
  }
}
