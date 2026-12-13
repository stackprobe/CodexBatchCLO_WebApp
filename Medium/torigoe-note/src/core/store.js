import {
  ANSWER_STATUSES, FEATURE_OPTIONS, OBSERVATION_STATUSES, REVIEW_STATUSES, UNKNOWN, freezeData, hasOption,
  isId, isRecord, isSeconds, isUnique, isUtcIso, isUuid, parsePairKey, validateFeatures,
} from './model.js';

export const STORAGE_KEY = 'torigoe-note:data';
export const SCHEMA_VERSION = 1;

export function createInitialData() {
  return { schemaVersion: SCHEMA_VERSION, observations: [], comparisonNotes: [], practiceAttempts: [], pairReviews: [] };
}

const validText = (text, max, allowEmpty = true) => typeof text === 'string' &&
  text === text.trim() && text.length <= max && (allowEmpty || text.length > 0);

function validObservation(record, catalog) {
  return isUuid(record.observationId) && isUtcIso(record.observedAt) &&
    isUtcIso(record.createdAt) && isUtcIso(record.updatedAt) &&
    (record.environmentId === UNKNOWN || Boolean(catalog.getEnvironment(record.environmentId))) &&
    validateFeatures(record.features, true) &&
    Object.keys(FEATURE_OPTIONS).some(key => record.features[key] !== UNKNOWN) &&
    validText(record.note, 500) && Array.isArray(record.candidateClipIds) &&
    record.candidateClipIds.every(isId) && isUnique(record.candidateClipIds) &&
    hasOption(OBSERVATION_STATUSES, record.status) &&
    (record.status === 'pending' ? record.decidedClipId === null :
      record.candidateClipIds.includes(record.decidedClipId));
}

function validNote(record) {
  return Boolean(parsePairKey(record.pairKey)) && validText(record.text, 120, false) &&
    isUtcIso(record.updatedAt);
}

function validAttempt(record, catalog) {
  if (!isUuid(record.attemptId) || !isId(record.promptId) || !isUtcIso(record.submittedAt) ||
      typeof record.allCorrect !== 'boolean' || !Array.isArray(record.sources) ||
      ![1, 2].includes(record.sources.length)) return false;

  const count = record.sources.length;
  if (![record.correctAnswers, record.answers, record.results].every(list =>
    Array.isArray(list) && list.length === count)) return false;

  if (!record.sources.every(source => isRecord(source) && isId(source.clipId) && isSeconds(source.offsetSec))) return false;
  if (!isUnique(record.sources.map(source => source.clipId))) return false;

  const validCorrectAnswers = record.correctAnswers.every((answer, index) => {
    const source = record.sources[index];
    const clip = catalog.getClip(source.clipId);
    return isRecord(answer) && isId(answer.birdId) && isSeconds(answer.timeSec) &&
      answer.timeSec >= source.offsetSec && (!clip || clip.birdId === answer.birdId);
  });
  if (!validCorrectAnswers || !isUnique(record.correctAnswers.map(answer => answer.birdId))) return false;

  const validAnswers = record.answers.every(answer => isRecord(answer) &&
    (answer.kind === UNKNOWN || (isId(answer.birdId) && isSeconds(answer.timeSec) &&
      Number.isInteger(answer.timeSec * 2))));
  if (!validAnswers || !isUnique(record.answers.filter(answer => answer.kind !== UNKNOWN).map(answer => answer.birdId))) return false;

  return record.results.every(result => isRecord(result) && hasOption(ANSWER_STATUSES, result.status) &&
    (result.status === 'wrong-time' ? Number.isFinite(result.timeDifferenceSec) :
      result.timeDifferenceSec === undefined || result.timeDifferenceSec === null || Number.isFinite(result.timeDifferenceSec))) &&
    record.allCorrect === record.results.every(result => result.status === 'correct');
}

function validReview(record) {
  return Boolean(parsePairKey(record.pairKey)) && hasOption(REVIEW_STATUSES, record.status) &&
    isUtcIso(record.lastMissAt) &&
    (record.lastAchievedAt === null ? record.status === 'needs-review' : isUtcIso(record.lastAchievedAt));
}

function validCollection(records, key, validate) {
  return Array.isArray(records) && records.every(record => isRecord(record) && validate(record)) &&
    isUnique(records.map(record => record[key]));
}

export function validateSavedData(data, catalog) {
  return isRecord(data) && data.schemaVersion === SCHEMA_VERSION &&
    validCollection(data.observations, 'observationId', record => validObservation(record, catalog)) &&
    validCollection(data.comparisonNotes, 'pairKey', validNote) &&
    validCollection(data.practiceAttempts, 'attemptId', record => validAttempt(record, catalog)) &&
    validCollection(data.pairReviews, 'pairKey', validReview);
}

function findMissingClipIds(data, catalog) {
  const ids = [
    ...data.observations.flatMap(record => record.candidateClipIds),
    ...data.practiceAttempts.flatMap(record => record.sources.map(source => source.clipId)),
    ...data.comparisonNotes.flatMap(record => parsePairKey(record.pairKey)),
    ...data.pairReviews.flatMap(record => parsePairKey(record.pairKey)),
  ];
  return [...new Set(ids.filter(id => !catalog.getClip(id)))];
}

function sameValue(first, second) {
  if (first === second) return true;
  if (!first || !second || typeof first !== 'object' || typeof second !== 'object' ||
      Array.isArray(first) !== Array.isArray(second)) return false;
  const keys = Object.keys(first);
  return keys.length === Object.keys(second).length &&
    keys.every(key => Object.hasOwn(second, key) && sameValue(first[key], second[key]));
}

function describeStorageError(error) {
  if (error?.name === 'QuotaExceededError') return 'ブラウザーの保存容量が不足しています。';
  if (error?.name === 'SecurityError') return 'ブラウザーの設定でデータの保存が制限されています。';
  return 'ブラウザーの保存領域にアクセスできませんでした。';
}

const failure = (code, message, details = {}) => ({ ok: false, code, message, ...details });
const recordKeys = Object.freeze({ observations: 'observationId', comparisonNotes: 'pairKey' });

export function createStore(catalog, { browser = window } = {}) {
  const listeners = new Set();
  let snapshot;
  let lastRaw;

  function publish(read) {
    const writable = !read.error;
    if (snapshot && lastRaw === read.raw && snapshot.error === (read.error ?? null)) return;
    lastRaw = read.raw;
    const data = writable ? read.data : snapshot?.data ?? createInitialData();
    snapshot = freezeData({
      data,
      writable,
      error: read.error ?? null,
      missingClipIds: findMissingClipIds(data, catalog),
    });
    for (const listener of listeners) listener(snapshot);
  }

  function readStorage() {
    let storage;
    let raw;
    try {
      storage = browser.localStorage;
      raw = storage.getItem(STORAGE_KEY);
    } catch (error) {
      return { error: describeStorageError(error) };
    }

    if (raw === null) return { storage, raw, data: createInitialData() };
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return { raw, error: '保存データのJSONを読み取れません。' };
    }
    if (isRecord(data) && data.schemaVersion !== undefined && data.schemaVersion !== SCHEMA_VERSION) {
      return { raw, error: '保存データの版に対応していません。' };
    }
    if (!validateSavedData(data, catalog)) return { raw, error: '保存データに無効な項目があります。' };
    return { storage, raw, data };
  }

  function refresh() {
    publish(readStorage());
    return snapshot;
  }

  function onStorage(event) {
    if (event.key !== null && event.key !== STORAGE_KEY) return;
    if (event.storageArea) {
      try {
        if (event.storageArea !== browser.localStorage) return;
      } catch {
        // Refresh reports the reason if access to storage was revoked.
      }
    }
    refresh();
  }

  function write(update, expectedRecord) {
    const read = readStorage();
    if (read.error) {
      publish(read);
      return failure('unavailable', read.error);
    }

    if (expectedRecord) {
      const { collection, id, value } = expectedRecord;
      if (!hasOption(recordKeys, collection) || typeof id !== 'string' ||
          (value !== null && !isRecord(value))) {
        return failure('invalid', '比較する保存済みレコードの指定が無効です。');
      }
      const currentRecord = read.data[collection].find(record => record[recordKeys[collection]] === id) ?? null;
      if (!sameValue(value, currentRecord)) {
        publish(read);
        return failure('conflict', '別のタブで変更されました。最新の内容を開き直してください。',
          { currentRecord: freezeData(currentRecord) });
      }
    }

    let raw;
    let data;
    try {
      const updated = update(structuredClone(read.data));
      if (!validateSavedData(updated, catalog)) throw new Error();
      raw = JSON.stringify(updated);
      data = JSON.parse(raw);
      if (!validateSavedData(data, catalog)) throw new Error();
    } catch {
      publish(read);
      return failure('invalid', '保存する内容を確認してください。');
    }

    try {
      if (read.storage.getItem(STORAGE_KEY) !== read.raw) {
        refresh();
        return failure('changed', '別のタブで保存内容が更新されました。もう一度お試しください。');
      }
      read.storage.setItem(STORAGE_KEY, raw);
    } catch (error) {
      publish(read);
      return failure('write-failed', describeStorageError(error));
    }
    publish({ raw, data });
    return { ok: true, data: snapshot.data };
  }

  refresh();
  browser.addEventListener('storage', onStorage);

  return {
    getSnapshot: () => snapshot,
    refresh,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async commit(update, { expectedRecord } = {}) {
      const applyUpdate = () => write(update, expectedRecord);
      const locks = browser.navigator?.locks;
      if (!locks) return applyUpdate();
      let started = false;
      try {
        return await locks.request(STORAGE_KEY, () => {
          started = true;
          return applyUpdate();
        });
      } catch (error) {
        if (started) throw error;
        return applyUpdate();
      }
    },
    dispose() {
      browser.removeEventListener('storage', onStorage);
      listeners.clear();
    },
  };
}
