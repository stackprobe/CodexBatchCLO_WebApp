import { graphStores, readPlanGraphInTransaction } from '../data/plan-edits.js';
import { createRecord, now, validateValue } from '../data/schema.js';
import { evaluateItinerary, optionIds, validateOptionCards, validateStart } from './plan.js';

export class WalkError extends Error {
  constructor(message, { activeWalkId, conflict = false } = {}) {
    super(message);
    this.activeWalkId = activeWalkId;
    this.conflict = conflict;
  }
}

export function startWalk(repository, confirmedGraph) {
  return repository.commit([...graphStores, 'mapSets', 'walks'], async tx => {
    const active = (await tx.readAll('walks')).find(walk => walk.status === 'active');
    if (active) throw new WalkError('進行中の散歩があります。', { activeWalkId: active.id });

    const graph = await readPlanGraphInTransaction(tx, confirmedGraph.plan.id);
    if (!graph || !validateStart(graph).ok || JSON.stringify(graph) !== JSON.stringify(confirmedGraph)) {
      throw new WalkError('保存済みの計画が変わりました。内容を読み直してから開始してください。');
    }
    const { plan, sections, options, cards, companions } = graph;
    const mapSet = await tx.read('mapSets', plan.mapSetId);
    if (!mapSet) throw new WalkError('計画の地図セットが見つかりません。');
    const pinIds = new Set(cards.map(card => card.pinId));
    const pins = graph.pins.filter(pin => pinIds.has(pin.id));
    const walk = createRecord('walks', {
      planId: plan.id,
      snapshot: { planName: plan.name, targetMinutes: plan.targetMinutes, mapSet, sections, options, cards, companions, pins },
      currentSectionId: sections[0].id,
      selectedOptionIdsBySection: Object.fromEntries(sections.map(section => [section.id, section.selectedOptionId])),
      remainingCardIds: [...options.find(option => option.id === sections[0].selectedOptionId).cardIds],
    });
    await tx.put('walks', walk);
    return walk;
  });
}

export async function readWalk(repository, id) {
  const { walks, operations, mapImages } = await repository.readSnapshot(['walks', 'operations', 'mapImages']);
  const walk = walks.find(item => item.id === id);
  if (!walk) return null;
  const records = new Map(operations.map(operation => [operation.id, operation]));
  const { currentImageId, historicImageId } = walk.snapshot.mapSet;
  return {
    walk, operations: walk.operationIds.map(key => records.get(key)),
    current: mapImages.find(image => image.id === currentImageId),
    historic: mapImages.find(image => image.id === historicImageId),
  };
}

export function walkProgress(walk, operations, candidateId) {
  const { sections, options, companions, targetMinutes, cards, pins } = walk.snapshot;
  const cardsById = new Map(cards.map(card => [card.id, card]));
  const optionsById = new Map(options.map(option => [option.id, option]));
  const sectionsById = new Map(sections.map(section => [section.id, section]));
  const pinsById = new Map(pins.map(pin => [pin.id, pin]));
  const sectionIndex = sections.findIndex(section => section.id === walk.currentSectionId);
  const section = sections[sectionIndex];
  const activeOption = optionsById.get(walk.selectedOptionIdsBySection[section.id]);
  const option = candidateId ? optionsById.get(candidateId) : activeOption;
  const cardRecords = operations.filter(record => record.kind !== 'switch');
  const processed = new Set(cardRecords.filter(record => record.sectionId === section.id).map(record => record.cardId));
  const validOption = option?.sectionId === section.id && optionIds(section).includes(option.id);
  const issues = validOption ? validateOptionCards(walk.snapshot, section, option, cardsById) :
    [{ label: '案', reason: 'この区間の案を選んでください。' }];
  const remainingCardIds = candidateId ? (validOption ? option.cardIds.filter(id => !processed.has(id)) : []) : walk.remainingCardIds;

  function entry(sectionId, optionId, cardId) {
    const card = cardsById.get(cardId);
    return { sectionId, optionId, cardId, card, sectionName: sectionsById.get(sectionId).name,
      optionName: optionsById.get(optionId)?.name, pinName: pinsById.get(card?.pinId)?.name };
  }

  const actual = cardRecords.map(record => ({ ...entry(record.sectionId, record.optionId, record.cardId),
    phase: 'actual', status: record.kind, actualMinutes: record.actualMinutes }));
  const remaining = remainingCardIds.map(id => entry(section.id, option?.id, id));
  const future = remaining.concat(sections.slice(sectionIndex + 1).flatMap(item => {
    const selected = optionsById.get(walk.selectedOptionIdsBySection[item.id]);
    return selected.cardIds.map(id => entry(item.id, selected.id, id));
  }));
  const actualEvaluation = evaluateItinerary({ sections, entries: actual, companions, targetMinutes });
  const evaluation = evaluateItinerary({ sections, entries: [...actual, ...future], companions, targetMinutes });
  const { remainingPoints } = evaluation.sections[sectionIndex];
  if (remainingPoints == null || remainingPoints < 0) issues.push({ label: '行動点',
    reason: remainingPoints == null ? '合計を算出できません。' : `${-remainingPoints} 点不足しています。` });
  if (evaluation.totalMinutes == null) issues.push({ label: '所要時間', reason: '合計を安全な整数として扱える範囲に収めてください。' });
  return {
    section, sectionIndex, activeOption, option, remainingCardIds, remaining, future, processed, issues,
    nextSection: sections[sectionIndex + 1], evaluation, actualEvaluation, remainingPoints,
    remainingMinutes: evaluation.totalMinutes == null ? null : evaluation.totalMinutes - actualEvaluation.totalMinutes,
  };
}

export function applyWalkAction(repository, expected, action) {
  return repository.commit(['walks', 'operations'], async tx => {
    const walk = await tx.read('walks', expected.id);
    if (walk?.status !== 'active' || walk.currentSectionId !== expected.currentSectionId ||
        walk.operationIds.length !== expected.operationIds.length || walk.operationIds.at(-1) !== expected.operationIds.at(-1)) {
      throw new WalkError('散歩の進行状況が変わりました。保存済みの内容を読み直してください。', { conflict: true });
    }
    const operations = await Promise.all(walk.operationIds.map(id => tx.read('operations', id)));
    const progress = walkProgress(walk, operations, action.kind === 'switch' ? action.optionId : undefined);
    const next = { ...walk };
    const operation = { walkId: walk.id, sectionId: walk.currentSectionId, kind: action.kind,
      sequence: walk.operationIds.length + 1, recordedAt: now() };
    let record;

    switch (action.kind) {
      case 'done':
      case 'skipped': {
        if (!action.cardId || walk.remainingCardIds[0] !== action.cardId || progress.processed.has(action.cardId)) {
          throw new WalkError('次の合図を読み直してください。', { conflict: true });
        }
        const time = validateValue('actualMinutes', action.kind === 'skipped' ? 0 : action.actualMinutes);
        if (!time.ok) throw new WalkError(time.reason);
        if (!Number.isSafeInteger(progress.evaluation.totalMinutes - progress.remaining[0].card.plannedMinutes + time.value)) {
          throw new WalkError('実績時間と今後の予定時間の合計を安全な整数として扱える範囲に収めてください。');
        }
        record = createRecord('operations', { ...operation, optionId: progress.activeOption.id, cardId: action.cardId,
          actualMinutes: time.value, note: validateValue('note', action.note).value,
          reason: action.kind === 'skipped' ? validateValue('reason', action.reason).value : '' });
        next.remainingCardIds = walk.remainingCardIds.slice(1);
        break;
      }
      case 'switch':
        if (!action.optionId || action.optionId === progress.activeOption.id || progress.issues.length) {
          throw new WalkError('選んだ案へ切り替えられません。');
        }
        record = createRecord('operations', { ...operation, fromOptionId: progress.activeOption.id,
          toOptionId: action.optionId, reason: validateValue('reason', action.reason).value });
        next.selectedOptionIdsBySection = { ...walk.selectedOptionIdsBySection, [walk.currentSectionId]: action.optionId };
        next.remainingCardIds = progress.remainingCardIds;
        break;
      case 'advance':
        if (walk.remainingCardIds.length || !progress.nextSection) throw new WalkError('次の区間へ進めません。');
        next.currentSectionId = progress.nextSection.id;
        next.remainingCardIds = [...walk.snapshot.options.find(option =>
          option.id === walk.selectedOptionIdsBySection[next.currentSectionId]).cardIds];
        break;
      case 'complete':
        if (walk.remainingCardIds.length || progress.nextSection) throw new WalkError('すべての区間の処理後に完了できます。');
        next.status = 'completed';
        next.endedAt = operation.recordedAt;
        break;
      case 'endEarly':
        if (!walk.remainingCardIds.length && !progress.nextSection) throw new WalkError('最後の区間を完了してください。');
        next.status = 'endedEarly';
        next.endedAt = operation.recordedAt;
        break;
      default:
        throw new WalkError('散歩の操作を確認してください。');
    }

    if (record) {
      next.operationIds = [...walk.operationIds, record.id];
      await tx.put('operations', record);
    }
    await tx.put('walks', next);
    return { walk: next, operations: record ? [...operations, record] : operations };
  });
}
