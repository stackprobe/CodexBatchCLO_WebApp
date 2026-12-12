import { localDate } from './dates.js';

export const SCHEMA_VERSION = 1;
export const RECORD_STORES = Object.freeze([
  'shoes', 'purposes', 'locations', 'placements', 'careRecords',
  'environmentNotes', 'outings', 'repairs', 'photos',
]);
export const STORES = Object.freeze([...RECORD_STORES, 'metadata']);
export const METADATA_ID = 'app';

const PURPOSE_NAMES = ['通勤', '雨の日', '休日', 'フォーマル', '運動', 'その他'];
export const INITIAL_PURPOSES = Object.freeze(PURPOSE_NAMES.map((name, index) => Object.freeze({
  id: `26fe0abb-720a-48bb-acc6-4d9d481cb00${index + 1}`, name,
})));

export function newId() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function initialSettings(today = localDate()) {
  return {
    calendar: { month: today.slice(0, 7), selectedOn: today },
    closet: { state: null, purposeId: null, lowRotation: false, archived: false },
    care: {},
    repairs: {},
  };
}

export function initialSnapshot() {
  return {
    shoes: [],
    purposes: INITIAL_PURPOSES.map(purpose => ({ ...purpose })),
    locations: ['玄関', '靴箱'].map(name => ({ id: newId(), name })),
    placements: [],
    careRecords: [],
    environmentNotes: [],
    outings: [],
    repairs: [],
    photos: [],
    metadata: { id: METADATA_ID, schemaVersion: SCHEMA_VERSION, settings: initialSettings(), revision: 0, versions: {} },
  };
}
