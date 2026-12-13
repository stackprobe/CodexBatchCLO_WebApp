export const UNKNOWN = 'unknown';
export const ALL = 'all';

export const FEATURE_OPTIONS = Object.freeze({
  pitch: Object.freeze({ low: '低め', medium: '中くらい', high: '高め', varying: '上下する' }),
  interval: Object.freeze({ close: '詰まっている', even: '等間隔', long: '長い間が空く', irregular: '不規則' }),
  repetition: Object.freeze({ once: '一度だけ', repeated: '同じ節を繰り返す', changing: '節が変わる' }),
});

export const CALL_TYPES = Object.freeze({ song: 'さえずり', call: '地鳴き' });
export const DIFFICULTIES = Object.freeze({ single: '一羽', overlap: '二羽の重なり' });
export const OBSERVATION_STATUSES = Object.freeze({ pending: '保留', decided: '候補決定' });
export const REVIEW_STATUSES = Object.freeze({ 'needs-review': '要復習', achieved: '達成' });
export const ANSWER_STATUSES = Object.freeze({
  correct: '正解', 'wrong-time': '時刻違い', 'wrong-bird': '鳥違い', unknown: '未特定',
});

export const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const isId = value => typeof value === 'string' && /^[a-z0-9-]+$/.test(value);
export const isUuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export const isSeconds = value => Number.isFinite(value) && value >= 0;
export const hasOption = (options, value) => typeof value === 'string' && Object.hasOwn(options, value);
export const isUnique = values => new Set(values).size === values.length;

export function validateFeatures(value, allowUnknown = false) {
  return isRecord(value) && Object.entries(FEATURE_OPTIONS).every(([key, options]) =>
    hasOption(options, value[key]) || (allowUnknown && value[key] === UNKNOWN));
}

export function pairKey(first, second) {
  if (!isId(first) || !isId(second) || first === second) return null;
  return [first, second].sort().join('|');
}

export function parsePairKey(key) {
  if (typeof key !== 'string') return null;
  const ids = key.split('|');
  return ids.length === 2 && pairKey(...ids) === key ? ids : null;
}

export function createUuid() {
  if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function isUtcIso(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) &&
    date.toISOString() === (value.includes('.') ? value : value.replace('Z', '.000Z'));
}

export function toLocalDateTime(value = new Date()) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = [date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes()]
    .map(part => String(part).padStart(2, '0'));
  return `${String(date.getFullYear()).padStart(4, '0')}-${parts[0]}-${parts[1]}T${parts[2]}:${parts[3]}`;
}

export function fromLocalDateTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(value);
  return toLocalDateTime(date) === value ? date.toISOString() : null;
}

export function formatLocalDateTime(value) {
  if (!isUtcIso(value)) return '';
  return new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export function createObservation(now = new Date()) {
  const timestamp = now.toISOString();
  return {
    observationId: createUuid(),
    observedAt: timestamp,
    environmentId: UNKNOWN,
    features: { pitch: UNKNOWN, interval: UNKNOWN, repetition: UNKNOWN },
    note: '',
    candidateClipIds: [],
    status: 'pending',
    decidedClipId: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function freezeData(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeData(child);
    Object.freeze(value);
  }
  return value;
}
