const MINUTE_MS = 60_000;
const DATE_PATTERN = /^(?!0000)\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export class ValidationError extends Error {
  constructor(field, message) {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
  }
}

function wallTimeAsUtc(date, time) {
  if (typeof date !== 'string' || !DATE_PATTERN.test(date)) {
    throw new ValidationError('date', '日付を入力してください。');
  }
  if (typeof time !== 'string' || !TIME_PATTERN.test(time)) {
    throw new ValidationError('time', '時刻を24時間制で入力してください。');
  }
  const utc = new Date(`${date}T${time}:00Z`);
  if (!Number.isFinite(utc.getTime()) || utc.toISOString().slice(0, 10) !== date) {
    throw new ValidationError('date', '存在する日付を入力してください。');
  }
  return utc.getTime();
}

const pad = (value) => String(value).padStart(2, '0');

export function getLocalDateTime(epochMs = Date.now()) {
  const date = new Date(epochMs);
  return {
    localDate: `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    localTime: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

export function parseLocalDateTime(localDate, localTime) {
  wallTimeAsUtc(localDate, localTime);
  // ISO のローカル日時解析は、時計が戻る区間で早い方の瞬間を採用する。
  const epochMs = new Date(`${localDate}T${localTime}:00`).getTime();
  const resolved = getLocalDateTime(epochMs);
  if (resolved.localDate !== localDate || resolved.localTime !== localTime) {
    throw new ValidationError('time', '端末のタイムゾーンに存在する時刻を入力してください。');
  }
  return captureLocalDateTime(epochMs);
}

export function captureLocalDateTime(epochMs) {
  const { localDate, localTime } = getLocalDateTime(epochMs);
  const local = new Date(epochMs);
  const withinMinuteMs = local.getSeconds() * 1000 + local.getMilliseconds();
  const wallMs = wallTimeAsUtc(localDate, localTime) + withinMinuteMs;
  return { epochMs, localDate, localTime, utcOffsetMinutes: (wallMs - epochMs) / MINUTE_MS };
}

export function validateStoredDateTime(value, field, { allowWithinMinute = false } = {}) {
  try {
    const { localDate, localTime, epochMs, utcOffsetMinutes } = value;
    if (isEpochMs(epochMs) && Number.isFinite(utcOffsetMinutes)
      && Math.abs(utcOffsetMinutes) < 1440) {
      const withinMinuteMs = epochMs + Math.round(utcOffsetMinutes * MINUTE_MS) - wallTimeAsUtc(localDate, localTime);
      if (withinMinuteMs === 0 || (allowWithinMinute && withinMinuteMs > 0 && withinMinuteMs < MINUTE_MS)) {
        return value;
      }
    }
  } catch (error) {
    if (!(error instanceof ValidationError || error instanceof TypeError)) throw error;
  }
  throw new ValidationError(field, '保存された日時とUTCオフセットが一致しません。');
}

export function isEpochMs(value) {
  return Number.isInteger(value) && Math.abs(value) <= 8_640_000_000_000_000;
}

export function formatUtcOffset(offsetMinutes) {
  const seconds = Math.round(Math.abs(offsetMinutes) * 60);
  const suffix = seconds % 60 ? `:${pad(seconds % 60)}` : '';
  return `UTC${offsetMinutes < 0 ? '−' : '+'}${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}${suffix}`;
}

export function formatDateTime(value) {
  return `${value.localDate.replaceAll('-', '/')} ${value.localTime}（${formatUtcOffset(value.utcOffsetMinutes)}）`;
}

export function getGateDeadlineMs(train) {
  return train.departure.epochMs - train.preparationMinutes * MINUTE_MS;
}

export function formatGateDeadline(train) {
  const utcOffsetMinutes = train.departure.utcOffsetMinutes;
  const wallTime = new Date(getGateDeadlineMs(train) + Math.round(utcOffsetMinutes * MINUTE_MS)).toISOString();
  const [localDate, time] = wallTime.split('T');
  return formatDateTime({ localDate, localTime: time.slice(0, 5), utcOffsetMinutes });
}

export function getElapsedSeconds(fromMs, toMs) {
  return Math.trunc((toMs - fromMs) / 1000);
}
