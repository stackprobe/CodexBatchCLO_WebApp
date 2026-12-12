import { createId, createRecord, now, validateValue } from './schema.js';
import { compareOptions, optionIds, validateCompanionDraft, validatePlanDraft } from '../domain/plan.js';

export const graphStores = ['plans', 'sections', 'options', 'cards', 'companions', 'pins', 'discoveries'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export class PlanEditError extends Error {
  constructor(message, { issues = [], conflict = false } = {}) {
    super(message);
    this.issues = issues;
    this.conflict = conflict;
  }
}

function conflict() {
  return new PlanEditError('保存済みの計画が変更されました。内容を読み直してください。', { conflict: true });
}

function collect(data, planId) {
  const plan = data.plans.find(item => item.id === planId);
  if (!plan) return null;
  const ordered = (store, ids) => {
    const byId = new Map(data[store].map(item => [item.id, item]));
    return [...new Set(ids)].map(id => byId.get(id)).filter(Boolean);
  };
  const sections = ordered('sections', plan.sectionIds);
  const options = ordered('options', sections.flatMap(optionIds));
  const cards = ordered('cards', options.flatMap(option => option.cardIds));
  const companions = ordered('companions', plan.companionIds);
  const pins = data.pins.filter(pin => pin.mapSetId === plan.mapSetId);
  const pinIds = new Set(pins.map(pin => pin.id));
  const discoveries = data.discoveries.filter(item => pinIds.has(item.pinId));
  const ownOptions = new Set(options.map(option => option.id));
  const externalCardIds = [...new Set(data.options.filter(option => !ownOptions.has(option.id))
    .flatMap(option => option.cardIds))].filter(id => cards.some(card => card.id === id)).sort();
  return { plan, sections, options, cards, companions, pins, discoveries, externalCardIds };
}

export async function readPlanGraph(repository, planId) {
  const snapshot = await repository.readSnapshot(graphStores);
  return { graph: collect(snapshot, planId), revision: snapshot.revision };
}

export async function readPlanGraphInTransaction(tx, planId) {
  const data = Object.fromEntries(await Promise.all(graphStores.map(async store => [store, await tx.readAll(store)])));
  return collect(data, planId);
}

function planContent({ plan, sections, options, cards, externalCardIds }) {
  return [plan.name, plan.targetMinutes, plan.mapSetId, plan.sectionIds, sections, options, cards, externalCardIds];
}

async function writeChanges(tx, store, previous, next) {
  const nextIds = new Set(next.map(item => item.id));
  const old = new Map(previous.map(item => [item.id, item]));
  await Promise.all([
    ...previous.filter(item => !nextIds.has(item.id)).map(item => tx.remove(store, item.id)),
    ...next.filter(item => !same(old.get(item.id), item)).map(item => tx.put(store, item)),
  ]);
}

export function savePlanEditor(repository, base, input, scope) {
  return repository.commit(graphStores, async (tx, revision) => {
    const latest = await readPlanGraphInTransaction(tx, base.plan.id);
    if (!latest) throw conflict();
    let graph;
    let issues;
    if (scope === 'companions') {
      if (!same(latest.companions, base.companions) || !same(latest.plan.companionIds, base.plan.companionIds)) throw conflict();
      ({ graph, issues } = validateCompanionDraft(input));
      if (issues.length) throw new PlanEditError('入力を確認してください。', { issues });
      await writeChanges(tx, 'companions', latest.companions, graph.companions);
      latest.companions = graph.companions;
      latest.plan.companionIds = graph.companions.map(item => item.id);
    } else {
      if (!same(planContent(latest), planContent(base))) throw conflict();
      ({ graph, issues } = validatePlanDraft({ ...input, companions: [], pins: latest.pins }));
      if (issues.length) throw new PlanEditError('入力を確認してください。', { issues });
      const used = new Set(graph.options.flatMap(option => option.cardIds));
      graph.cards = graph.cards.filter(card => used.has(card.id) || latest.externalCardIds.includes(card.id));
      await Promise.all([
        writeChanges(tx, 'sections', latest.sections, graph.sections),
        writeChanges(tx, 'options', latest.options, graph.options),
        writeChanges(tx, 'cards', latest.cards, graph.cards),
      ]);
      Object.assign(latest.plan, { name: graph.plan.name, targetMinutes: graph.plan.targetMinutes, sectionIds: graph.plan.sectionIds });
      const scoped = collect({ ...latest, plans: [latest.plan], sections: graph.sections, options: graph.options, cards: graph.cards }, latest.plan.id);
      Object.assign(latest, { sections: scoped.sections, options: scoped.options, cards: scoped.cards,
        externalCardIds: latest.externalCardIds.filter(id => used.has(id)) });
    }
    latest.plan.updatedAt = now();
    await tx.put('plans', latest.plan);
    return { graph: latest, revision: revision + 1 };
  });
}

export function adoptOption(repository, base, sectionId, optionId) {
  return repository.commit(graphStores, async (tx) => {
    const latest = await readPlanGraphInTransaction(tx, base.plan.id);
    if (!latest || !same(planContent(base), planContent(latest)) ||
        !same(base.companions, latest.companions) || !same(base.pins, latest.pins)) throw conflict();
    const candidate = compareOptions(latest, sectionId).find(item => item.option.id === optionId);
    if (!candidate?.ok) throw new PlanEditError('この案を採用できません。', { issues: candidate?.issues });
    const section = latest.sections.find(item => item.id === sectionId);
    await tx.put('sections', { ...section, selectedOptionId: optionId });
    await tx.put('plans', { ...latest.plan, updatedAt: now() });
  });
}

export function duplicatePlan(repository, planId, name) {
  const validated = validateValue('name', name);
  if (!validated.ok) throw new PlanEditError(validated.reason);
  return repository.commit(graphStores, async tx => {
    const source = await readPlanGraphInTransaction(tx, planId);
    if (!source) throw new PlanEditError('元の計画が見つかりません。');
    const remap = new Map(
      ['sections', 'options', 'cards', 'companions'].flatMap(store => source[store].map(item => [item.id, createId()])),
    );
    const id = old => remap.get(old);
    const ids = old => old.map(id);
    const plan = createRecord('plans', {
      name: validated.value, mapSetId: source.plan.mapSetId, targetMinutes: source.plan.targetMinutes,
      sectionIds: ids(source.plan.sectionIds), companionIds: ids(source.plan.companionIds),
    });
    await tx.put('plans', plan);
    await Promise.all([
      ...source.sections.map(item => tx.put('sections', { ...item, id: id(item.id), planId: plan.id,
        normalOptionId: id(item.normalOptionId), alternativeOptionIds: ids(item.alternativeOptionIds),
        selectedOptionId: id(item.selectedOptionId) })),
      ...source.options.map(item => tx.put('options', { ...item, id: id(item.id), sectionId: id(item.sectionId),
        cardIds: ids(item.cardIds) })),
      ...source.cards.map(item => tx.put('cards', { ...item, id: id(item.id) })),
      ...source.companions.map(item => tx.put('companions', { ...item, id: id(item.id), planId: plan.id })),
    ]);
    return plan;
  });
}
