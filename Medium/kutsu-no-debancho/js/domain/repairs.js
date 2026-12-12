import { calendarDayDifference, localDate } from './dates.js';
import { STATE_LABELS } from './shoe-state.js';
import { isUuid, validateDate, validateText, ValidationError } from './validation.js';

export const MAX_REPAIR_PHOTOS = 3;
export const REPAIR_STAGE_LABELS = Object.freeze({
  awaitingRepair: STATE_LABELS.awaitingRepair,
  inRepair: STATE_LABELS.inRepair,
  completed: '完了',
  canceled: '取りやめ',
});

export const REPAIR_DATE_LABELS = Object.freeze({
  openedOn: '受付記録日',
  dropOffPlannedOn: '持ち込み予定日',
  droppedOffOn: '持ち込み実績日',
  pickupPlannedOn: '受け取り予定日',
  pickedUpOn: '受け取り実績日',
  canceledOn: '取りやめ日',
});

const actualDates = new Set(['openedOn', 'droppedOffOn', 'pickedUpOn', 'canceledOn']);
const repairEnd = repair => repair.pickedUpOn || repair.canceledOn || null;

export function normalizeRepair(repair, today = localDate()) {
  if (!isUuid(repair.shoeId)) throw new ValidationError('靴を選択してください。', 'shoeId');
  const dates = Object.fromEntries(Object.entries(REPAIR_DATE_LABELS).map(([field, label]) => [
    field, validateDate(repair[field], { label, field, required: field === 'openedOn', noFuture: actualDates.has(field), today }),
  ]));
  const { droppedOffOn, dropOffPlannedOn, pickedUpOn, canceledOn } = dates;
  function validateOrder(field, earliestField) {
    if (dates[field] && dates[field] < dates[earliestField]) {
      throw new ValidationError(`${REPAIR_DATE_LABELS[field]}は${REPAIR_DATE_LABELS[earliestField]}以降を指定してください。`, field);
    }
  }
  if (pickedUpOn && !droppedOffOn) throw new ValidationError('受け取りには持ち込み実績が必要です。', 'pickedUpOn');
  if (canceledOn && droppedOffOn) throw new ValidationError('持ち込み済みの修理は取りやめにできません。', 'canceledOn');
  for (const field of ['droppedOffOn', 'dropOffPlannedOn', 'canceledOn']) validateOrder(field, 'openedOn');
  validateOrder('pickedUpOn', 'droppedOffOn');
  validateOrder('pickupPlannedOn', droppedOffOn ? 'droppedOffOn' : dropOffPlannedOn ? 'dropOffPlannedOn' : 'openedOn');

  if (!Array.isArray(repair.photoIds) || repair.photoIds.length > MAX_REPAIR_PHOTOS) {
    throw new ValidationError(`傷の写真は${MAX_REPAIR_PHOTOS}枚までです。`, 'photos');
  }
  if (!repair.photoIds.every(isUuid) || new Set(repair.photoIds).size !== repair.photoIds.length) {
    throw new ValidationError('傷の写真の参照が不正です。', 'photos');
  }
  const consultation = validateText(repair.consultation, { label: '相談事項', field: 'consultation', required: true });
  const workDescription = validateText(repair.workDescription, { label: '作業内容', field: 'workDescription', required: Boolean(pickedUpOn) });
  return { ...repair, ...dates, consultation, workDescription };
}

export function validateRepairHistory(snapshot, shoeId) {
  const repairs = snapshot.repairs.filter(repair => repair.shoeId === shoeId);
  if (repairs.filter(repair => !repairEnd(repair)).length > 1) {
    throw new ValidationError('この靴には未完了の修理があります。未完了の修理は1足につき1件までです。');
  }
  const ordered = repairs.sort((a, b) => a.openedOn.localeCompare(b.openedOn)
    || (repairEnd(a) ?? '9999-99-99').localeCompare(repairEnd(b) ?? '9999-99-99'));
  for (let index = 1; index < ordered.length; index += 1) {
    const end = repairEnd(ordered[index - 1]);
    if (!end || end > ordered[index].openedOn) {
      throw new ValidationError('この靴の別の修理と期間が重なっています。受付日と受け取り日または取りやめ日を確認してください。', 'openedOn');
    }
  }
}

export function getRepairEvents(repairs, careRecords) {
  const events = [];
  const wornOn = careRecords.filter(record => record.type === 'wear').map(record => record.occurredOn).sort();
  for (const repair of repairs) {
    const { id: repairId, shoeId, createdAt, openedOn, droppedOffOn, pickedUpOn, canceledOn } = repair;
    const add = (occurredOn, label, text = '', wearGap = null) => {
      events.push({ repairId, shoeId, createdAt, occurredOn, label, text, wearGap });
    };
    add(openedOn, '修理受付', repair.consultation);
    if (droppedOffOn) add(droppedOffOn, '修理の持ち込み');
    if (pickedUpOn) {
      const before = wornOn.findLast(on => on < openedOn);
      const after = wornOn.find(on => on >= pickedUpOn);
      const wearGap = before && after ? { before, after, days: calendarDayDifference(before, after) } : null;
      add(pickedUpOn, '修理から受け取り', repair.workDescription, wearGap);
    }
    if (canceledOn) add(canceledOn, '修理の取りやめ');
  }
  return events.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.repairId.localeCompare(b.repairId));
}
