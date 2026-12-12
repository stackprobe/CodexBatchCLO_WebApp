import { createRecord, now, validateValue } from '../data/schema.js';
import { walkProgress } from './walk.js';

const entryKey = (sectionId, cardId) => `${sectionId}/${cardId}`;

export function summarize({ walk, operations }) {
  const { sections, options, cards, pins } = walk.snapshot;
  const optionsById = new Map(options.map(option => [option.id, option]));
  const sectionsById = new Map(sections.map(section => [section.id, section]));
  const cardsById = new Map(cards.map(card => [card.id, card]));
  const pinsById = new Map(pins.map(pin => [pin.id, pin]));
  const rows = new Map();
  function entry(sectionId, optionId, cardId) {
    const key = entryKey(sectionId, cardId);
    if (!rows.has(key)) {
      const card = cardsById.get(cardId);
      rows.set(key, { key, sectionId, cardId, card, pin: pinsById.get(card.pinId),
        sectionName: sectionsById.get(sectionId).name, optionName: optionsById.get(optionId).name,
        status: 'unperformed' });
    }
    return rows.get(key);
  }
  const planned = sections.flatMap(section => {
    const option = optionsById.get(section.selectedOptionId);
    return option.cardIds.map(id => entry(section.id, option.id, id));
  });
  planned.forEach((row, index) => { row.plannedOrder = index + 1; });
  const actual = [];
  const switches = [];
  for (const record of operations) {
    if (record.kind === 'switch') {
      switches.push({ ...record, sectionName: sectionsById.get(record.sectionId).name,
        fromName: optionsById.get(record.fromOptionId).name, toName: optionsById.get(record.toOptionId).name });
      for (const cardId of optionsById.get(record.toOptionId).cardIds) {
        entry(record.sectionId, record.toOptionId, cardId);
      }
      continue;
    }
    const row = entry(record.sectionId, record.optionId, record.cardId);
    Object.assign(row, { record, status: record.kind, actualOptionName: optionsById.get(record.optionId).name });
    if (record.kind === 'done') {
      actual.push(row);
      row.actualOrder = actual.length;
    }
  }
  const progress = walkProgress(walk, operations);
  for (const item of progress.future) entry(item.sectionId, item.optionId, item.cardId);
  return { planned, actual, switches, added: [...rows.values()].filter(row => !row.plannedOrder),
    plannedMinutes: planned.reduce((sum, row) => sum + row.card.plannedMinutes, 0),
    actualMinutes: progress.actualEvaluation.totalMinutes };
}

export class DiscoveryError extends Error {}

export async function writeDiscovery(tx, { walkId, sectionId, cardId, body }, pinId) {
  const result = validateValue('body', body);
  if (!result.ok) throw new DiscoveryError('発見の本文を入力してください。');
  const [walk, pin] = await Promise.all([tx.read('walks', walkId), tx.read('pins', pinId)]);
  if (!walk || walk.status === 'active' || !pin || pin.mapSetId !== walk.snapshot.mapSet.id) {
    throw new DiscoveryError('散歩またはピンの保存先が変わりました。振り返りを開き直してください。');
  }
  const card = walk.snapshot.cards.find(item => item.id === cardId);
  const section = walk.snapshot.sections.find(item => item.id === sectionId);
  if (!card || !section || (card.pinId && card.pinId !== pinId)) {
    throw new DiscoveryError('発見を記録する合図とピンを確認してください。');
  }
  const operations = await Promise.all(walk.operationIds.map(id => tx.read('operations', id)));
  const review = summarize({ walk, operations });
  if (![...review.planned, ...review.added].some(row => row.sectionId === sectionId && row.cardId === cardId)) {
    throw new DiscoveryError('発見を記録する合図を確認してください。');
  }
  const discovery = createRecord('discoveries', { pinId, walkId, body: result.value });
  await tx.put('discoveries', discovery);
  await tx.put('pins', { ...pin, updatedAt: now() });
  return discovery;
}

export function saveDiscovery(repository, input, pinId) {
  return repository.commit(['walks', 'operations', 'pins', 'discoveries'], tx => writeDiscovery(tx, input, pinId));
}
