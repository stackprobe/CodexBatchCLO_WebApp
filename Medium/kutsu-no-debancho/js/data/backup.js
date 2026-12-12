import { CARE_LABELS, validateCareHistory, validateLocationName, validateMeasurement, validatePlacementHistory } from '../domain/care.js';
import { isCalendarDate, isTimestamp, localDate } from '../domain/dates.js';
import { initialSettings, INITIAL_PURPOSES, RECORD_STORES, SCHEMA_VERSION } from '../domain/model.js';
import { OUTING_STATUS, validateOutingRecords } from '../domain/outings.js';
import { normalizeRepair, validateRepairHistory } from '../domain/repairs.js';
import { STATE_LABELS } from '../domain/shoe-state.js';
import { IMAGE_TYPES, isUuid, LIMITS, validateDate, validatePhoto, validateText, ValidationError } from '../domain/validation.js';
import { validateReferences } from './repository.js';

export const BACKUP_LABELS = Object.freeze({
  shoes: '靴', purposes: '用途', locations: '置き場所', placements: '配置期間',
  careRecords: '着用・手入れ記録', environmentNotes: '温湿度メモ', outings: '外出予定', repairs: '修理', photos: '写真',
});

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isString = value => typeof value === 'string';
const isBoolean = value => typeof value === 'boolean';
const nullable = check => value => value === null || check(value);
const idList = value => Array.isArray(value) && value.every(isUuid) && new Set(value).size === value.length;
const validChoice = choices => value => isString(value) && Object.hasOwn(choices, value);
const optionalId = nullable(isUuid);
const optionalDay = nullable(isCalendarDate);
const optionalNumber = nullable(Number.isFinite);

const recordFields = {
  shoes: { name: isString, purposeIds: idList, photoId: optionalId, createdAt: isTimestamp, archived: isBoolean },
  purposes: { name: isString },
  locations: { name: isString },
  placements: { shoeId: isUuid, locationId: optionalId, startedAt: isTimestamp, endedAt: nullable(isTimestamp) },
  careRecords: {
    shoeId: isUuid, type: validChoice(CARE_LABELS), occurredOn: isCalendarDate, createdAt: isTimestamp,
    note: isString, workDescription: isString, outingId: optionalId,
  },
  environmentNotes: {
    locationId: isUuid, measuredAt: isTimestamp, temperatureC: optionalNumber, relativeHumidity: optionalNumber, note: isString,
  },
  outings: {
    scheduledOn: isCalendarDate, purposeId: isUuid, name: isString, note: isString,
    status: validChoice(OUTING_STATUS), reservedShoeId: optionalId,
  },
  repairs: {
    shoeId: isUuid, openedOn: isCalendarDate, consultation: isString, photoIds: idList,
    dropOffPlannedOn: optionalDay, droppedOffOn: optionalDay, pickupPlannedOn: optionalDay,
    pickedUpOn: optionalDay, canceledOn: optionalDay, workDescription: isString, createdAt: isTimestamp,
  },
  photos: { mimeType: value => IMAGE_TYPES.includes(value), data: isString },
};

const timelineSettings = {
  timelineDays: value => [30, 60, 90].includes(value), timelineEnd: optionalDay, timelineOn: optionalDay,
};
const settingsFields = {
  closet: {
    state: nullable(validChoice(STATE_LABELS)), purposeId: optionalId, lowRotation: isBoolean, archived: isBoolean,
    ...timelineSettings,
  },
  care: { shoeId: optionalId, locationId: optionalId, ...timelineSettings },
  calendar: {
    month: value => isString(value) && isCalendarDate(`${value}-01`),
    selectedOn: isCalendarDate, selectedOutingId: optionalId,
  },
  repairs: { shoeId: optionalId },
};

function readSettings(settings, today) {
  if (!isObject(settings) || Object.keys(settings).some(screen => !Object.hasOwn(settingsFields, screen))) {
    throw new ValidationError('バックアップの表示設定が不正です。');
  }
  const result = initialSettings(today);
  for (const screen of Object.keys(settingsFields)) {
    if (!isObject(settings[screen])) throw new ValidationError('バックアップの表示設定が不正です。');
    for (const [key, value] of Object.entries(settings[screen])) {
      if (!Object.hasOwn(settingsFields[screen], key) || !settingsFields[screen][key](value)) {
        throw new ValidationError(`バックアップの表示設定（${screen} / ${key}）が不正です。`);
      }
      result[screen][key] = value;
    }
  }
  return result;
}

async function encodePhoto({ id, mimeType, blob }) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return { id, mimeType, data: btoa(chunks.join('')) };
}

export async function exportBackup(snapshot) {
  const records = Object.fromEntries(RECORD_STORES.map(store => [store, snapshot[store]]));
  records.photos = [];
  for (const photo of snapshot.photos) records.photos.push(await encodePhoto(photo));
  return JSON.stringify({ schemaVersion: SCHEMA_VERSION, records, settings: snapshot.metadata.settings });
}

async function decodePhoto({ id, mimeType, data }) {
  if (data.length > Math.ceil(LIMITS.photoBytes / 3) * 4) throw new ValidationError('画像は1枚5 MB以下にしてください。');
  let bytes;
  try {
    const binary = atob(data);
    if (btoa(binary) !== data) throw new Error('Invalid Base64');
    bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  } catch {
    throw new ValidationError('画像データの Base64 形式が不正です。');
  }
  return { id, mimeType, blob: await validatePhoto(new Blob([bytes], { type: mimeType })) };
}

function readRecords(source) {
  if (!isObject(source) || Object.keys(source).length !== RECORD_STORES.length) {
    throw new ValidationError('バックアップのレコード一覧が不正です。');
  }
  const ids = new Set();
  return Object.fromEntries(RECORD_STORES.map(store => {
    if (!Array.isArray(source[store])) throw new ValidationError(`${BACKUP_LABELS[store]}の一覧を確認してください。`);
    const fields = recordFields[store];
    const records = source[store].map((record, index) => {
      const label = `${BACKUP_LABELS[store]}の${index + 1}件目`;
      if (!isObject(record) || !isUuid(record.id)) throw new ValidationError(`${label}の ID が不正です。`);
      const key = record.id.toLowerCase();
      if (ids.has(key)) throw new ValidationError(`${label}の ID が重複しています。`);
      ids.add(key);
      const result = { id: record.id };
      for (const [name, check] of Object.entries(fields)) {
        if (!check(record[name])) throw new ValidationError(`${label}の項目（${name}）が不正です。`);
        result[name] = record[name];
      }
      return result;
    });
    return [store, records];
  }));
}

function validateRecords(records, now, today) {
  validateReferences(records);
  if (records.purposes.length !== INITIAL_PURPOSES.length || INITIAL_PURPOSES.some(expected =>
    !records.purposes.some(purpose => purpose.id === expected.id && purpose.name === expected.name))) {
    throw new ValidationError('固定の用途と一致しません。');
  }
  for (const location of records.locations) {
    location.name = validateText(location.name, { label: '場所名', required: true, maxLength: LIMITS.name });
    validateLocationName(records, location);
  }
  for (const shoe of records.shoes) {
    shoe.name = validateText(shoe.name, { label: '靴の名前', required: true, maxLength: LIMITS.name });
    validatePlacementHistory(records, shoe.id);
    const periods = records.placements.filter(period => period.shoeId === shoe.id)
      .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)
        || (a.endedAt === null ? Infinity : Date.parse(a.endedAt)) - (b.endedAt === null ? Infinity : Date.parse(b.endedAt)));
    if (Date.parse(periods[0].startedAt) !== Date.parse(shoe.createdAt)
      || periods.some((period, index) => index > 0 && Date.parse(periods[index - 1].endedAt) !== Date.parse(period.startedAt))) {
      throw new ValidationError(`「${shoe.name}」の配置期間が登録日時から連続していません。`);
    }
    validateCareHistory(records, shoe.id);
    validateRepairHistory(records, shoe.id);
  }
  for (const record of records.careRecords) {
    validateDate(record.occurredOn, { label: '実績日', required: true, noFuture: true, today });
    record.note = validateText(record.note, { label: 'メモ' });
    record.workDescription = validateText(record.workDescription, { label: '作業内容', required: record.type === 'care' });
  }
  for (const note of records.environmentNotes) {
    if (Date.parse(note.measuredAt) > now.getTime()) throw new ValidationError('測定日時に未来の日時は指定できません。');
    validateMeasurement(note.temperatureC, '気温', 'temperatureC', -50, 80);
    validateMeasurement(note.relativeHumidity, '相対湿度', 'relativeHumidity', 0, 100);
    if (note.temperatureC === null && note.relativeHumidity === null) {
      throw new ValidationError('温湿度メモには気温または相対湿度が必要です。');
    }
    note.note = validateText(note.note, { label: 'メモ' });
  }
  for (const outing of records.outings) {
    outing.name = validateText(outing.name, { label: '予定名', maxLength: LIMITS.name });
    outing.note = validateText(outing.note, { label: 'メモ' });
    validateOutingRecords(outing, records.careRecords.filter(record => record.outingId === outing.id), today);
  }
}

export async function validateBackup(file, now = new Date()) {
  let backup;
  try {
    backup = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
  } catch {
    throw new ValidationError('バックアップを JSON として読み込めません。書き出したファイルを選択してください。');
  }
  if (!isObject(backup) || !Number.isInteger(backup.schemaVersion)) throw new ValidationError('バックアップの形式が不正です。');
  if (backup.schemaVersion !== SCHEMA_VERSION) throw new ValidationError('このバックアップのバージョンには対応していません。');
  const today = localDate(now);
  const records = readRecords(backup.records);
  const settings = readSettings(backup.settings, today);
  records.repairs = records.repairs.map(repair => normalizeRepair(repair, today));
  validateRecords(records, now, today);
  for (const [index, photo] of records.photos.entries()) {
    try {
      records.photos[index] = await decodePhoto(photo);
    } catch (error) {
      throw new ValidationError(`写真の${index + 1}件目を復元できません。${error.message}`);
    }
  }
  const counts = Object.fromEntries(RECORD_STORES.map(store => [store, records[store].length]));
  return { records, settings, counts };
}
