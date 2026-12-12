import { isCalendarDate, localDate, utcTimestamp } from './dates.js';

export function createId() {
  if (typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16),
    hex.slice(16, 20), hex.slice(20)].join('-');
}

function metadata(date) {
  const timestamp = utcTimestamp(date);
  return { createdAt: timestamp, updatedAt: timestamp, revision: 1 };
}

export function createQuestion({ text = '', tags = [], source = null } = {}, date = new Date()) {
  return { id: createId(), text, tags: [...tags], source: source && { ...source }, ...metadata(date) };
}

export function createFragment({ recordedDate, note = '', tags = [], image = null } = {}, date = new Date()) {
  return {
    id: createId(),
    recordedDate: recordedDate ?? localDate(date),
    note,
    tags: [...tags],
    image: image && { ...image },
    ...metadata(date),
  };
}

export function createDraft(date = new Date()) {
  return {
    id: createId(),
    status: 'draft',
    questionId: null,
    body: '',
    fragmentIds: [],
    openingDate: null,
    questionSnapshot: null,
    fragmentSnapshots: [],
    sealedAt: null,
    sealedDate: null,
    openedAt: null,
    openedDate: null,
    repliedAt: null,
    ...metadata(date),
  };
}

export function createReply(letterId, date = new Date()) {
  return { letterId, body: '', savedAt: null, savedDate: null, ...metadata(date) };
}

export function canOpenLetter(letter, today = localDate()) {
  return letter.status === 'sealed' && isCalendarDate(letter.openingDate) && letter.openingDate <= today;
}
