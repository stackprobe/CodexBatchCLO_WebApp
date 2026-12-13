import { createId, runWrite } from '../db.js';
import { nextYearLocalDate, toLocalDate } from '../domain/localDate.js';
import { formatQuantity } from '../domain/validation.js';

export class MessageError extends Error {}

export function previewMessage(record) {
  const heroId = record.confirmedMenu.heroIngredientId;
  const actual = record.actualUsage.find(row => row.ingredientId === heroId);
  const hero = actual ?? record.confirmedMenu.plannedUsage.find(row => row.ingredientId === heroId);
  const result = actual?.quantity100
    ? hero.name + 'を「' + record.actualDishName + '」にして、' + formatQuantity(actual.quantity100, actual.unit) + '使ったよ。'
    : hero.name + 'は使わず、「' + record.actualDishName + '」を作ったよ。';
  return {
    body: '来年の私から。去年の今日は、' + result,
    note: record.note ?? '',
    openOn: nextYearLocalDate(record.recordedLocalDate),
  };
}

export function sealMessage(mealRecordId, expectedRevision, now) {
  return runWrite(['mealRecords', 'messages'], expectedRevision, async changes => {
    const record = await changes.get('mealRecords', mealRecordId);
    if (!record) throw new MessageError('元の食後記録を履歴から開き直してください。');
    if (await changes.getByIndex('messages', 'mealRecordId', mealRecordId)) {
      throw new MessageError('この記録の伝言は封印済みです。ページを再読み込みしてください。');
    }
    const sealedAt = now ?? new Date();
    const preview = previewMessage(record);
    const message = {
      id: createId(), mealRecordId, ...preview,
      sealedAt: sealedAt.toISOString(),
      openedAt: preview.openOn <= toLocalDate(sealedAt) ? sealedAt.toISOString() : null,
    };
    await changes.add('messages', message);
    return message;
  });
}

export async function refreshOpenedMessages(snapshot, now = new Date()) {
  const today = toLocalDate(now);
  const due = snapshot.messages.filter(message => !message.openedAt && message.openOn <= today);
  if (!due.length) return snapshot;

  const openedAt = now.toISOString();
  const { result, revision } = await runWrite(['messages'], snapshot.revision, async changes => {
    const opened = new Map();
    for (const message of due) {
      const updated = { ...message, openedAt };
      await changes.put('messages', updated);
      opened.set(message.id, updated);
    }
    return opened;
  });
  return {
    ...snapshot,
    appState: { ...snapshot.appState, revision },
    revision,
    messages: snapshot.messages.map(message => result.get(message.id) ?? message),
  };
}
