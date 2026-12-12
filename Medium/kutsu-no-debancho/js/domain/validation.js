import { isCalendarDate, isTimestamp, localDate, timestampFromLocal } from './dates.js';

export const LIMITS = Object.freeze({ name: 60, note: 1000, photoBytes: 5_000_000 });
export const IMAGE_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);
export const isUuid = value => typeof value === 'string'
  && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

export class ValidationError extends Error {
  constructor(message, field = null) {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
  }
}

export function validateText(value, { label, field, required = false, maxLength = LIMITS.note }) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (required && !text) throw new ValidationError(`${label}を入力してください。`, field);
  if (Array.from(text).length > maxLength) {
    throw new ValidationError(`${label}は${maxLength}文字以内で入力してください。`, field);
  }
  return text;
}

export function validateDate(value, { label, field, required = false, noFuture = false, today = localDate() }) {
  if (!required && (value == null || value === '')) return null;
  if (!isCalendarDate(value)) throw new ValidationError(`${label}に実在する日付を入力してください。`, field);
  if (noFuture && value > today) throw new ValidationError(`${label}に未来の日付は指定できません。`, field);
  return value;
}

export function validateMeasurementTime(value, { field = 'measuredAt', now = new Date() } = {}) {
  const timestamp = isTimestamp(value) ? value : timestampFromLocal(value);
  if (!timestamp) throw new ValidationError('測定日時に実在する日時を入力してください。', field);
  if (Date.parse(timestamp) > now.getTime()) throw new ValidationError('測定日時に未来の日時は指定できません。', field);
  return timestamp;
}

function matchesImageSignature(type, bytes) {
  if (type === 'image/jpeg') return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (type === 'image/png') return [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte);
  return String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
}

export async function validatePhoto(blob, field = 'photo') {
  if (!(blob instanceof Blob) || !IMAGE_TYPES.includes(blob.type)) {
    throw new ValidationError('JPEG、PNG、WebP の画像を選択してください。', field);
  }
  if (blob.size > LIMITS.photoBytes) throw new ValidationError('画像は1枚5 MB以下にしてください。', field);
  const url = URL.createObjectURL(blob);
  try {
    const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    if (!matchesImageSignature(blob.type, header)) throw new Error('Image signature mismatch');
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('Empty image');
  } catch {
    throw new ValidationError('画像を読み込めません。別の画像を選択してください。', field);
  } finally {
    URL.revokeObjectURL(url);
  }
  return blob;
}
