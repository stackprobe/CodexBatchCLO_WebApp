const DAY_MS = 86_400_000;
const pad = value => String(value).padStart(2, '0');

export function localDate(date = new Date()) {
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function localDateTime(date = new Date(), withMilliseconds = false) {
  const minutes = `${localDate(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (!withMilliseconds) return minutes;
  return `${minutes}:${pad(date.getSeconds())}.${String(date.getMilliseconds()).padStart(3, '0')}`;
}

export function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function calendarDayDifference(from, to) {
  if (!isCalendarDate(from) || !isCalendarDate(to)) throw new RangeError('暦日を確認してください。');
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;
}

export function toTimestamp(date = new Date()) {
  return date.toISOString();
}

export function isTimestamp(value) {
  if (typeof value !== 'string') return false;
  const parts = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  return Boolean(parts && isCalendarDate(parts[1]) && Number.isFinite(Date.parse(value)));
}

export function timestampFromLocal(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?$/.test(value)
    || !isCalendarDate(value.slice(0, 10))) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || localDateTime(date, true).slice(0, value.length) !== value) return null;
  return toTimestamp(date);
}
