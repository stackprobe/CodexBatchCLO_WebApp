import { calendarDayDifference, localDate } from './dates.js';

export const STATE_LABELS = Object.freeze({
  inRepair: '修理中', awaitingRepair: '修理待ち', drying: '乾燥中', wearable: '履ける',
});

const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;

export function compareCareRecords(a, b) {
  return compareText(a.occurredOn, b.occurredOn)
    || (Date.parse(a.createdAt) - Date.parse(b.createdAt))
    || compareText(a.id, b.id);
}

export function getRepairStage(repair, on = localDate()) {
  if (on < repair.openedOn) return null;
  if (repair.canceledOn && on >= repair.canceledOn) return 'canceled';
  if (repair.pickedUpOn && on >= repair.pickedUpOn) return 'completed';
  if (repair.droppedOffOn && on >= repair.droppedOffOn) return 'inRepair';
  return 'awaitingRepair';
}

export function getShoeState(snapshot, shoeId, on = localDate()) {
  const records = snapshot.careRecords
    .filter(record => record.shoeId === shoeId && record.occurredOn <= on)
    .sort(compareCareRecords);
  let unresolvedWet = null;
  for (const record of records) {
    if (record.type === 'wet') unresolvedWet = record;
    if (record.type === 'dryCheck') unresolvedWet = null;
  }
  const reasons = [];
  for (const state of ['inRepair', 'awaitingRepair']) {
    for (const repair of snapshot.repairs) {
      if (repair.shoeId === shoeId && getRepairStage(repair, on) === state) {
        reasons.push({ state, label: STATE_LABELS[state], repairId: repair.id, pickupPlannedOn: repair.pickupPlannedOn ?? null });
      }
    }
  }
  if (unresolvedWet) reasons.push({ state: 'drying', label: STATE_LABELS.drying, recordId: unresolvedWet.id });
  const state = reasons[0]?.state ?? 'wearable';
  const hasActivity = records.some(record => record.occurredOn === on)
    || snapshot.repairs.some(repair => repair.shoeId === shoeId
      && [repair.openedOn, repair.droppedOffOn, repair.pickedUpOn, repair.canceledOn].includes(on));
  return { state, label: STATE_LABELS[state], reasons, hasActivity };
}

export function getLastWornOn(snapshot, shoeId, on = localDate()) {
  let lastWornOn = null;
  for (const record of snapshot.careRecords) {
    if (record.shoeId === shoeId && record.type === 'wear' && record.occurredOn <= on
      && (lastWornOn === null || record.occurredOn > lastWornOn)) lastWornOn = record.occurredOn;
  }
  return lastWornOn;
}

export function compareShoeRotation(a, b) {
  return compareText(a.lastWornOn ?? '', b.lastWornOn ?? '')
    || (Date.parse(a.createdAt) - Date.parse(b.createdAt))
    || compareText(a.id, b.id);
}

export function isLowRotation(lastWornOn, today = localDate()) {
  return !lastWornOn || calendarDayDifference(lastWornOn, today) >= 30;
}
