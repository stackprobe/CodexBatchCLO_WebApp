import { isCalendarDate, localDate, toTimestamp } from './dates.js';
import { newId } from './model.js';
import { compareShoeRotation, getLastWornOn, getShoeState } from './shoe-state.js';
import { LIMITS, ValidationError, validateDate, validateText } from './validation.js';

export const OUTING_STATUS = Object.freeze({ pending: '未確定', confirmed: '着用確定', canceled: '取りやめ' });

export function outingName(snapshot, outing) {
  return outing.name || snapshot.purposes.find(purpose => purpose.id === outing.purposeId)?.name || '外出予定';
}

export function getCalendarMonth(month) {
  const firstDay = `${month}-01`;
  if (!isCalendarDate(firstDay)) throw new RangeError('表示月を確認してください。');
  const first = new Date(`${firstDay}T00:00:00Z`);
  const next = new Date(first);
  next.setUTCMonth(first.getUTCMonth() + 1);
  const last = new Date(next);
  last.setUTCDate(0);
  const previous = new Date(first);
  previous.setUTCMonth(first.getUTCMonth() - 1);
  return {
    weekday: first.getUTCDay(),
    days: Array.from({ length: last.getUTCDate() }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`),
    previous: first.getUTCFullYear() === 1 && first.getUTCMonth() === 0 ? null : previous.toISOString().slice(0, 7),
    next: first.getUTCFullYear() === 9999 && first.getUTCMonth() === 11 ? null : next.toISOString().slice(0, 7),
  };
}

function evaluateShoe(snapshot, shoe, outing, on) {
  const state = getShoeState(snapshot, shoe.id, on);
  const reasons = [...state.reasons];
  if (shoe.archived) reasons.push({ label: '保管扱い' });
  if (!shoe.purposeIds.includes(outing.purposeId)) reasons.push({ label: '予定の用途が登録されていません' });
  const otherReservations = snapshot.outings.filter(other => other.id !== outing.id
    && other.scheduledOn === outing.scheduledOn && other.status === 'pending' && other.reservedShoeId === shoe.id);
  return { shoe, state, reasons, otherReservations, lastWornOn: getLastWornOn(snapshot, shoe.id, on) };
}

export function evaluateOuting(snapshot, outingId, today = localDate()) {
  const outing = snapshot.outings.find(item => item.id === outingId);
  if (!outing) return null;
  const on = outing.scheduledOn < today ? outing.scheduledOn : today;
  const matches = snapshot.shoes.filter(shoe => shoe.purposeIds.includes(outing.purposeId));
  const entries = matches.map(shoe => evaluateShoe(snapshot, shoe, outing, on));
  entries.sort((a, b) => compareShoeRotation(
    { ...a.shoe, lastWornOn: a.lastWornOn }, { ...b.shoe, lastWornOn: b.lastWornOn }));
  const reservedShoe = snapshot.shoes.find(shoe => shoe.id === outing.reservedShoeId);
  const reserved = reservedShoe
    ? entries.find(entry => entry.shoe.id === reservedShoe.id) ?? evaluateShoe(snapshot, reservedShoe, outing, on)
    : null;
  return {
    on,
    future: outing.scheduledOn > today,
    wearable: entries.filter(entry => !entry.reasons.length),
    preparing: entries.filter(entry => !entry.shoe.archived && entry.reasons.length),
    archived: entries.filter(entry => entry.shoe.archived),
    reserved,
  };
}

export function parseOuting(snapshot, values, previous) {
  const scheduledOn = validateDate(values.scheduledOn, { label: '外出日', field: 'scheduledOn', required: true });
  if (!snapshot.purposes.some(purpose => purpose.id === values.purposeId)) {
    throw new ValidationError('用途を選択してください。', 'purposeId');
  }
  return {
    ...previous,
    id: previous?.id ?? newId(),
    scheduledOn,
    purposeId: values.purposeId,
    name: validateText(values.name, { label: '予定名', field: 'name', maxLength: LIMITS.name }),
    note: validateText(values.note, { label: 'メモ', field: 'note' }),
    status: 'pending',
    reservedShoeId: previous?.reservedShoeId ?? null,
  };
}

export function createOutingWear(snapshot, outing, values, today = localDate()) {
  if (!snapshot.shoes.some(shoe => shoe.id === values.shoeId)) {
    throw new ValidationError('実際に履いた靴を選択してください。', 'shoeId');
  }
  const occurredOn = validateDate(values.occurredOn, {
    label: '着用実績日', field: 'occurredOn', required: true, noFuture: true, today,
  });
  return {
    id: newId(), shoeId: values.shoeId, type: 'wear', occurredOn, createdAt: toTimestamp(),
    note: '', workDescription: '', outingId: outing.id,
  };
}

export function validateOutingChange(next, latest, id, { reservation = false, today = localDate() } = {}) {
  const previous = latest.outings.find(outing => outing.id === id);
  const outing = next.outings.find(item => item.id === id);
  if (!outing || !Object.hasOwn(OUTING_STATUS, outing.status)
    || (!previous && outing.status !== 'pending')
    || (previous && previous.status !== 'pending' && outing.status !== 'pending')) {
    throw new ValidationError('予定の状態が変わりました。最新版をご確認ください。');
  }
  validateOutingRecords(outing, next.careRecords.filter(record => record.outingId === id), today);
  if (reservation && (outing.status !== 'pending' || (outing.reservedShoeId
    && !evaluateOuting(next, id, today).wearable.some(entry => entry.shoe.id === outing.reservedShoeId)))) {
    throw new ValidationError('この靴は現在仮押さえできません。最新の候補をご確認ください。');
  }
}

export function validateOutingRecords(outing, linked, today = localDate()) {
  if (outing.status === 'confirmed') {
    if (outing.scheduledOn > today) throw new ValidationError('着用は予定日当日から確定できます。');
    if (linked.length !== 1 || linked[0].type !== 'wear') {
      throw new ValidationError('予定に対応する着用記録を1件だけ保存してください。');
    }
    validateDate(linked[0].occurredOn, {
      label: '着用実績日', field: 'occurredOn', required: true, noFuture: true, today,
    });
  } else if (linked.length) {
    throw new ValidationError('予定に対応する着用記録が残っています。最新版をご確認ください。');
  }
  if (outing.status === 'canceled' && outing.reservedShoeId) {
    throw new ValidationError('取りやめた予定の仮押さえを解除してください。');
  }
}
