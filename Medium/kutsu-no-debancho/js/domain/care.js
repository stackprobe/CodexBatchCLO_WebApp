import { calendarDayDifference, isCalendarDate, localDate } from './dates.js';
import { getRepairEvents } from './repairs.js';
import { compareCareRecords, getShoeState } from './shoe-state.js';
import { ValidationError } from './validation.js';

export const CARE_LABELS = Object.freeze({ wear: '着用', wet: '濡れ', dryCheck: '乾燥確認', care: '手入れ' });

export function currentPlacement(snapshot, shoeId) {
  return snapshot.placements.find(placement => placement.shoeId === shoeId && placement.endedAt == null);
}

export function locationName(snapshot, locationId) {
  return snapshot.locations.find(location => location.id === locationId)?.name ?? '未設定';
}

export function shoeOptions(snapshot, shoes) {
  const labels = shoes.map(shoe => `${shoe.name}（${locationName(snapshot, currentPlacement(snapshot, shoe.id)?.locationId)}）${shoe.archived ? '・保管中' : ''}`);
  return shoes.map((shoe, index) => [shoe.id, labels.filter(label => label === labels[index]).length > 1
    ? `${labels[index]}・登録 ${localDate(new Date(shoe.createdAt))}・${shoe.id.slice(0, 8)}` : labels[index]]);
}

export function validatePlacementHistory(snapshot, shoeId) {
  const periods = snapshot.placements.filter(period => period.shoeId === shoeId);
  const ordered = periods.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)
    || (a.endedAt == null ? Infinity : Date.parse(a.endedAt)) - (b.endedAt == null ? Infinity : Date.parse(b.endedAt)));
  if (ordered.filter(period => period.endedAt == null).length !== 1 || ordered.some((period, index) => {
    const next = ordered[index + 1];
    return (period.endedAt != null && Date.parse(period.endedAt) < Date.parse(period.startedAt))
      || (next && (period.endedAt == null || Date.parse(period.endedAt) > Date.parse(next.startedAt)));
  })) {
    throw new ValidationError('置き場所の変更時刻が配置履歴と重複しています。端末の日時を確認してください。', 'locationId');
  }
}

function dryCheckMatches(orderedRecords) {
  const matches = new Map();
  let wet = null;
  for (const record of orderedRecords) {
    if (record.type === 'wet') wet = record;
    if (record.type === 'dryCheck') {
      matches.set(record.id, wet);
      wet = null;
    }
  }
  return matches;
}

export function validateCareHistory(snapshot, shoeId, changedId) {
  const records = snapshot.careRecords.filter(record => record.shoeId === shoeId).sort(compareCareRecords);
  for (const [id, wet] of dryCheckMatches(records)) {
    if (wet) continue;
    if (id === changedId) {
      throw new ValidationError('この乾燥確認より前に、未解消の濡れを記録してください。', 'occurredOn');
    }
    const { occurredOn } = records.find(record => record.id === id);
    throw new ValidationError(`${occurredOn} の乾燥確認に対応する濡れがなくなります。先にその乾燥確認を訂正または削除してください。`, 'occurredOn');
  }
}

export function validateLocationName(snapshot, location) {
  if (snapshot.locations.some(other => other.id !== location.id && other.name.trim() === location.name)) {
    throw new ValidationError('同じ名前の置き場所が登録されています。', 'name');
  }
}

export function validateMeasurement(value, label, field, min, max) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const number = Number(text);
  if (!/^[+-]?(?:\d+(?:\.\d)?|\.\d)$/.test(text) || !Number.isFinite(number) || number < min || number > max) {
    throw new ValidationError(`${label}は ${min}〜${max} の範囲で、小数第1位まで入力してください。`, field);
  }
  return number;
}

export function getHistoryStart(snapshot, shoeId) {
  const shoe = snapshot.shoes.find(item => item.id === shoeId);
  const days = [localDate(new Date(shoe.createdAt))];
  for (const record of snapshot.careRecords) {
    if (record.shoeId === shoeId) days.push(record.occurredOn);
  }
  for (const repair of snapshot.repairs) {
    if (repair.shoeId === shoeId) days.push(repair.openedOn);
  }
  return days.reduce((earliest, day) => day < earliest ? day : earliest);
}

export function shiftDay(on, amount) {
  const utc = new Date(`${on}T00:00:00Z`);
  utc.setUTCDate(utc.getUTCDate() + amount);
  return utc.toISOString().slice(0, 10);
}

export function getHistoryRange(snapshot, shoeId, settings, today = localDate()) {
  const earliest = getHistoryStart(snapshot, shoeId);
  const minimum = earliest <= today ? earliest : today;
  const clampDay = day => day < minimum ? minimum : day > today ? today : day;
  const end = isCalendarDate(settings.timelineEnd) ? clampDay(settings.timelineEnd) : today;
  const length = [30, 60, 90].includes(settings.timelineDays) ? settings.timelineDays : 30;
  const start = calendarDayDifference(minimum, end) < length ? minimum : shiftDay(end, 1 - length);
  const selected = settings.timelineOn >= start && settings.timelineOn <= end && isCalendarDate(settings.timelineOn)
    ? settings.timelineOn : end;
  return { minimum, start, end, length, selected, today };
}

function measurementDates(snapshot, placements) {
  const byDay = new Map();
  for (const note of snapshot.environmentNotes) {
    const measuredAt = Date.parse(note.measuredAt);
    if (!placements.some(period => period.locationId === note.locationId
      && Date.parse(period.startedAt) <= measuredAt
      && (period.endedAt == null || measuredAt < Date.parse(period.endedAt)))) continue;
    const on = localDate(new Date(measuredAt));
    if (!byDay.has(on)) byDay.set(on, []);
    byDay.get(on).push(note);
  }
  return byDay;
}

export function getShoeTimeline(snapshot, shoeId, { start, end }) {
  const records = snapshot.careRecords.filter(record => record.shoeId === shoeId).sort(compareCareRecords);
  const repairs = snapshot.repairs.filter(repair => repair.shoeId === shoeId);
  const repairEvents = getRepairEvents(repairs, records);
  const placements = snapshot.placements.filter(period => period.shoeId === shoeId)
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  const measurements = measurementDates(snapshot, placements);
  const wetMatches = dryCheckMatches(records);
  const days = [];
  for (let on = start; on <= end;) {
    const events = records.filter(record => record.occurredOn === on);
    days.push({
      on,
      state: getShoeState({ careRecords: records, repairs }, shoeId, on),
      events,
      repairEvents: repairEvents.filter(event => event.occurredOn === on),
      worn: events.some(event => event.type === 'wear'),
      dryingDays: new Map(events.filter(event => wetMatches.get(event.id)).map(event => [
        event.id, calendarDayDifference(wetMatches.get(event.id).occurredOn, on),
      ])),
      measurements: (measurements.get(on) ?? []).sort((a, b) => Date.parse(a.measuredAt) - Date.parse(b.measuredAt)),
      placements: placements.filter(period => localDate(new Date(period.startedAt)) === on),
    });
    if (on === end) break;
    on = shiftDay(on, 1);
  }
  return days;
}
