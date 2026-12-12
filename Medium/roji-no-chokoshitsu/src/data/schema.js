export const stores = Object.freeze([
  'mapSets', 'mapImages', 'pins', 'discoveries', 'plans', 'companions',
  'sections', 'options', 'cards', 'walks', 'operations', 'metadata',
]);

export const pinKinds = Object.freeze(['trace', 'rest', 'other']);
export const cardKinds = Object.freeze(['walk', 'detour', 'observe', 'rest']);
export const walkStatuses = Object.freeze(['active', 'completed', 'endedEarly']);
export const operationKinds = Object.freeze(['done', 'skipped', 'switch']);
export const imageMimeTypes = Object.freeze(['image/png', 'image/jpeg', 'image/webp']);

export const now = () => new Date().toISOString();

export function createId() {
  if (typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createRecord(store, values = {}, { ordinal = 1, alternative = false } = {}) {
  const timestamp = now();
  const dated = { createdAt: timestamp, updatedAt: timestamp };
  const defaults = {
    mapSets: () => ({ name: '新しい地図セット', currentImageId: null, historicImageId: null, controlPointPairs: [], opacityPercent: 50 }),
    mapImages: () => ({ fileName: '', mimeType: null, blob: null, width: null, height: null }),
    pins: () => ({ mapSetId: null, x: null, y: null, name: '', kind: 'other', note: '', ...dated }),
    discoveries: () => ({ pinId: null, walkId: null, body: '', recordedAt: timestamp }),
    plans: () => ({ name: '新しい散歩', mapSetId: null, companionIds: [], sectionIds: [], targetMinutes: null, ...dated }),
    companions: () => ({
      planId: null, displayName: '', interestTags: [],
      walkingLimitMinutes: null, stopLimitMinutes: null, restTargetMinutes: null,
      strictWalking: false, strictStop: false, strictRest: false,
    }),
    sections: () => ({
      planId: null, name: `区間 ${ordinal}`, pointLimit: 10,
      normalOptionId: values.normalOptionId ?? null, alternativeOptionIds: [],
      selectedOptionId: values.normalOptionId ?? null,
    }),
    options: () => ({ sectionId: null, name: alternative ? `代替案 ${ordinal}` : '通常案', cardIds: [] }),
    cards: () => ({
      kind: 'observe', heading: '', plannedMinutes: 5, points: values.kind === 'rest' ? 0 : 1,
      pinId: null, standingPlace: '', viewingDirection: '', trace: '', interestTags: [],
    }),
    walks: () => ({
      planId: null, snapshot: null, status: 'active', startedAt: timestamp, endedAt: null,
      currentSectionId: null, selectedOptionIdsBySection: {}, remainingCardIds: [], operationIds: [],
    }),
    operations: () => ({
      walkId: null, sectionId: null, kind: null, sequence: null, recordedAt: timestamp,
      optionId: null, cardId: null, actualMinutes: values.kind === 'skipped' ? 0 : null, note: '',
      fromOptionId: null, toOptionId: null, reason: '',
    }),
  };
  if (!Object.hasOwn(defaults, store)) throw new TypeError(`不明なデータ種別です (${store})。`);
  return { ...defaults[store](), ...values, id: values.id ?? createId() };
}

const requiredText = { type: 'text', required: true };
const positiveInteger = { type: 'integer', min: 1, required: true };
const nonNegativeInteger = { type: 'integer', min: 0, required: true };
const coordinate = { type: 'number', min: 0, max: 1, required: true };
const fields = {
  name: requiredText, displayName: requiredText, heading: requiredText, body: requiredText,
  note: { type: 'text' }, reason: { type: 'text' },
  standingPlace: { type: 'text' }, viewingDirection: { type: 'text' }, trace: { type: 'text' },
  plannedMinutes: positiveInteger,
  targetMinutes: { ...positiveInteger, required: false },
  walkingLimitMinutes: { ...positiveInteger, required: false },
  stopLimitMinutes: { ...positiveInteger, required: false },
  restTargetMinutes: { ...positiveInteger, required: false },
  actualMinutes: nonNegativeInteger, points: nonNegativeInteger, pointLimit: nonNegativeInteger,
  opacityPercent: { ...nonNegativeInteger, max: 100 },
  width: positiveInteger, height: positiveInteger, x: coordinate, y: coordinate,
  pinKind: { choices: pinKinds, required: true },
  cardKind: { choices: cardKinds, required: true },
  walkStatus: { choices: walkStatuses, required: true },
  operationKind: { choices: operationKinds, required: true },
  mimeType: { choices: imageMimeTypes, required: true },
};

export function validateValue(field, input, overrides = {}) {
  const rules = { ...(Object.hasOwn(fields, field) ? fields[field] : {}), ...overrides };
  const { type, required, min, max, choices } = rules;
  const value = typeof input === 'string' ? input.trim() : input;
  const pass = normalized => ({ ok: true, field, value: normalized });
  const fail = reason => ({ ok: false, field, reason });
  if (value === '' || value == null) {
    return required ? fail('入力してください。') : pass(type === 'text' ? '' : null);
  }
  if (type === 'text' && typeof value !== 'string') return fail('文字を入力してください。');
  if (type === 'integer' || type === 'number') {
    const pattern = type === 'integer' ? /^[+-]?\d+$/u : /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/u;
    const validInput = typeof value === 'number' || (typeof value === 'string' && pattern.test(value));
    const number = validInput ? Number(value) : NaN;
    if (type === 'integer' && !Number.isSafeInteger(number)) return fail('整数で入力してください。');
    if (!Number.isFinite(number)) return fail('数値を入力してください。');
    if (min !== undefined && number < min) return fail(`${min} 以上で入力してください。`);
    if (max !== undefined && number > max) return fail(`${max} 以下で入力してください。`);
    return pass(number);
  }
  if (choices && !choices.includes(value)) return fail('一覧にある値を選んでください。');
  return pass(value);
}

export function planStatus(walks) {
  if (walks.some(walk => walk.status === 'active')) return '散歩中';
  return walks.some(walk => walk.status === 'completed' || walk.status === 'endedEarly')
    ? '実施済み'
    : '計画中';
}
