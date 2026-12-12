import { createRecord, validateValue } from '../data/schema.js';

export const cardLabels = { walk: '歩行', detour: '寄り道', observe: '観察', rest: '休憩' };
export const conditionFields = [
  { key: 'walking', value: 'walkingLimitMinutes', strict: 'strictWalking', label: '連続歩行の上限' },
  { key: 'stop', value: 'stopLimitMinutes', strict: 'strictStop', label: '立ち止まりの上限' },
  { key: 'rest', value: 'restTargetMinutes', strict: 'strictRest', label: '休憩の目安' },
];
export const observationFields = { standingPlace: '立つ場所', viewingDirection: '見る方向', trace: '探す痕跡' };
export const optionIds = section => [section.normalOptionId, ...section.alternativeOptionIds];
export const readTags = text => [...new Set(text.split(/[,、\n]/u).map(tag => tag.trim()).filter(Boolean))];
export const displayName = value => value?.trim() || '未入力';

export function addCardReference(graph, option, card) {
  if (option.cardIds.includes(card.id)) {
    card = createRecord('cards', { ...card, id: null });
    graph.cards.push(card);
  }
  option.cardIds.push(card.id);
  return card;
}

export function editableCard(graph, option, cardId) {
  const card = graph.cards.find(item => item.id === cardId);
  if (!graph.externalCardIds?.includes(cardId) && graph.options.filter(item => item.cardIds.includes(cardId)).length < 2) return card;
  const copy = createRecord('cards', { ...card, id: null });
  option.cardIds[option.cardIds.indexOf(cardId)] = copy.id;
  graph.cards.push(copy);
  return copy;
}

function checked(issueList, record, field, label, location, { draft = false, required, key = field } = {}) {
  const raw = record[key];
  const overrides = required === undefined ? {} : { required };
  const result = validateValue(field, raw, overrides);
  const blank = raw == null || (typeof raw === 'string' && !raw.trim());
  if (!result.ok && (!draft || !blank)) {
    issueList.push({ ...location, field: key, label, reason: blank ? '未入力です。' : result.reason });
  }
  if (draft && (result.ok || blank)) {
    record[key] = result.ok ? result.value : validateValue(field, '', { required: false }).value;
  }
}

function inspectCard(graph, card, issues, location, draft) {
  if (!card) {
    issues.push({ ...location, label: 'カード', reason: 'カードが見つかりません。' });
    return;
  }
  checked(issues, card, 'cardKind', '種別', location, { draft, key: 'kind' });
  checked(issues, card, 'heading', '見出し', location, { draft });
  checked(issues, card, 'plannedMinutes', '予定時間', location, { draft });
  if (card.kind === 'rest') {
    if (draft) card.points = 0;
  } else checked(issues, card, 'points', '使う行動点', location, { draft });
  for (const [field, label] of Object.entries(observationFields)) {
    checked(issues, card, field, label, location, { draft, required: card.kind === 'observe' });
  }
  const missing = card.pinId == null || card.pinId === '';
  if (missing ? !draft && card.kind !== 'walk' : !graph.pins.some(pin => pin.id === card.pinId)) {
    issues.push({ ...location, field: 'pinId', label: 'ピン', reason: missing ? '未入力です。' : 'この地図のピンを選び直してください。' });
  }
  if (draft && missing) card.pinId = null;
}

export function validateOptionCards(graph, section, option, cards) {
  const issues = [];
  const where = { sectionId: section.id, optionId: option.id };
  checked(issues, option, 'name', '案の名前', where);
  if (!option.cardIds.length) issues.push({ ...where, label: 'カード', reason: 'カード未登録' });
  for (const cardId of option.cardIds) inspectCard(graph, cards.get(cardId), issues, { ...where, cardId }, false);
  return issues;
}

function inspectCompanions(graph, issues, draft) {
  for (const companion of graph.companions) {
    const location = { companionId: companion.id, companionName: companion.displayName };
    checked(issues, companion, 'displayName', '表示名', location, { draft });
    for (const { value, label } of conditionFields) checked(issues, companion, value, label, location, { draft });
  }
}

export function validateCompanionDraft(input) {
  const graph = structuredClone(input);
  const issues = [];
  inspectCompanions(graph, issues, true);
  return { graph, issues };
}

export function validatePlanDraft(input) {
  const graph = structuredClone(input);
  const issues = [];
  checked(issues, graph.plan, 'name', '計画名', {}, { draft: true });
  checked(issues, graph.plan, 'targetMinutes', '目標時間', {}, { draft: true });
  inspectCompanions(graph, issues, true);
  for (const section of graph.sections) {
    const location = { sectionId: section.id };
    checked(issues, section, 'name', '区間名', location, { draft: true });
    checked(issues, section, 'pointLimit', '行動点上限', location, { draft: true });
    for (const id of optionIds(section)) {
      const option = graph.options.find(item => item.id === id);
      const where = { ...location, optionId: id };
      if (!option) {
        issues.push({ ...where, label: '案', reason: '案が見つかりません。' });
        continue;
      }
      checked(issues, option, 'name', '案の名前', where, { draft: true });
      for (const cardId of option.cardIds) {
        inspectCard(graph, graph.cards.find(card => card.id === cardId), issues, { ...where, cardId }, true);
      }
    }
  }
  return { graph, issues };
}

function integer(field, raw) {
  const result = validateValue(field, raw);
  return result.ok ? result.value : null;
}

function add(first, second) {
  if (first == null || second == null) return null;
  const sum = first + second;
  return Number.isSafeInteger(sum) ? sum : null;
}

function conditionResult(config, companion, metrics) {
  const { key, value, strict, label } = config;
  const limit = integer(value, companion[value]);
  const { checks, unknown } = metrics[key];
  const violations = limit == null ? [] : checks.filter(check => check.minutes != null &&
    (key === 'rest' ? check.minutes < limit : check.minutes > limit));
  const measured = checks.map(check => check.minutes).filter(minutes => minutes != null);
  const minutes = unknown || (key === 'rest' && !measured.length) ? null :
    measured.reduce((result, time) => key === 'rest' ? Math.min(result, time) : Math.max(result, time), key === 'rest' ? Infinity : 0);
  const status = limit == null ? 'unconfigured' : violations.length ? companion[strict] ? 'strict' : 'preferred' :
    unknown ? 'unavailable' : key === 'rest' && !checks.length ? 'noRest' : 'pass';
  return { key, label, limit, minutes, status, checks, violations };
}

// entries は時系列順。actual は実績時間を使い、skipped は集計にも休憩にも含めない。
export function evaluateItinerary({ sections, entries, companions, targetMinutes }) {
  const bySection = new Map(sections.map(section => [section.id, {
    sectionId: section.id, pointLimit: integer('pointLimit', section.pointLimit), points: 0, minutes: 0, stops: [],
  }]));
  const metrics = Object.fromEntries(conditionFields.map(({ key }) => [key, { checks: [], unknown: false }]));
  const tagLocations = [];
  let walkingMinutes = 0;
  let totalMinutes = 0;
  for (const entry of entries) {
    if (entry.status === 'skipped') continue;
    const section = bySection.get(entry.sectionId);
    const { card } = entry;
    const kind = card?.kind;
    const validKind = validateValue('cardKind', kind).ok;
    const minutes = entry.phase === 'actual' ? integer('actualMinutes', entry.actualMinutes) :
      integer('plannedMinutes', card?.plannedMinutes);
    totalMinutes = add(totalMinutes, minutes);
    if (section) {
      section.minutes = add(section.minutes, minutes);
      section.points = add(section.points, kind === 'rest' ? 0 : validKind ? integer('points', card.points) : null);
    }
    const location = { sectionId: entry.sectionId, optionId: entry.optionId, cardId: entry.cardId,
      sectionName: entry.sectionName, optionName: entry.optionName, heading: card?.heading,
      phase: entry.phase ?? 'planned', pinId: card?.pinId ?? null, pinName: entry.pinName };
    if (section && (kind !== 'walk' || card?.pinId)) section.stops.push({ ...location, kind, minutes });
    if (card?.interestTags?.length) tagLocations.push({ ...location, tags: card.interestTags.map(tag => tag.trim()) });
    if (!validKind) {
      walkingMinutes = null;
      for (const metric of Object.values(metrics)) metric.unknown = true;
      continue;
    }
    if (kind === 'walk' || kind === 'detour') {
      walkingMinutes = add(walkingMinutes, minutes);
      metrics.walking.checks.push({ ...location, minutes: walkingMinutes });
      if (walkingMinutes == null) metrics.walking.unknown = true;
    } else {
      const metric = kind === 'observe' ? metrics.stop : metrics.rest;
      metric.checks.push({ ...location, minutes });
      if (minutes == null) metric.unknown = true;
      if (kind === 'rest') walkingMinutes = 0;
    }
  }
  const target = integer('targetMinutes', targetMinutes);
  return {
    totalMinutes, targetMinutes: target, targetRemainingMinutes: target == null || totalMinutes == null ? null : target - totalMinutes,
    sections: [...bySection.values()].map(section => ({
      ...section, remainingPoints: section.pointLimit == null || section.points == null ? null : section.pointLimit - section.points,
    })),
    companions: companions.map(companion => {
      const tags = new Set(companion.interestTags.map(tag => tag.trim()).filter(Boolean));
      return {
        companionId: companion.id, displayName: companion.displayName,
        conditions: conditionFields.map(config => conditionResult(config, companion, metrics)),
        interests: tagLocations.flatMap(({ tags: cardTags, ...location }) => {
          const matches = cardTags.filter(tag => tags.has(tag));
          return matches.length ? [{ ...location, tags: matches }] : [];
        }),
      };
    }),
  };
}

function itinerary(graph, replacementSectionId, replacementOptionId) {
  const sectionsById = new Map(graph.sections.map(section => [section.id, section]));
  const sections = graph.plan.sectionIds.map(id => sectionsById.get(id)).filter(Boolean);
  const options = new Map(graph.options.map(option => [option.id, option]));
  const cards = new Map(graph.cards.map(card => [card.id, card]));
  const pins = new Map(graph.pins.map(pin => [pin.id, pin]));
  const issues = [];
  const entries = sections.flatMap(section => {
    const optionId = section.id === replacementSectionId ? replacementOptionId : section.selectedOptionId;
    const option = options.get(optionId);
    const where = { sectionId: section.id, optionId };
    checked(issues, section, 'name', '区間名', where);
    checked(issues, section, 'pointLimit', '行動点上限', where);
    if (!option || !optionIds(section).includes(optionId)) {
      issues.push({ ...where, label: '採用案', reason: '案が見つかりません。' });
      return [{ ...where, sectionName: section.name }];
    }
    issues.push(...validateOptionCards(graph, section, option, cards));
    return option.cardIds.map(cardId => {
      const card = cards.get(cardId);
      return { ...where, sectionName: section.name, optionName: option.name, cardId, card,
        phase: 'planned', pinName: pins.get(card?.pinId)?.name };
    });
  });
  const evaluation = evaluateItinerary({ sections, entries,
    companions: graph.companions, targetMinutes: graph.plan.targetMinutes });
  for (const total of evaluation.sections) {
    const section = graph.sections.find(item => item.id === total.sectionId);
    const optionId = section.id === replacementSectionId ? replacementOptionId : section.selectedOptionId;
    if (total.remainingPoints < 0) {
      issues.push({ sectionId: section.id, optionId, label: '行動点', reason: `${-total.remainingPoints} 点不足しています。` });
    } else if (total.points == null && !issues.some(issue => issue.sectionId === section.id &&
      ['points', 'kind', undefined].includes(issue.field))) {
      issues.push({ sectionId: section.id, optionId, label: '行動点', reason: '算出不可。合計を安全な整数で扱える範囲に収めてください。' });
    }
  }
  return { evaluation, issues, entries };
}

export function validateStart(graph) {
  const result = itinerary(graph);
  checked(result.issues, graph.plan, 'name', '計画名', {});
  checked(result.issues, graph.plan, 'targetMinutes', '目標時間', {});
  inspectCompanions(graph, result.issues, false);
  if (!graph.sections.length) result.issues.push({ label: '区間', reason: '区間を追加してください。' });
  else if (graph.plan.sectionIds.length !== graph.sections.length) result.issues.push({ label: '区間', reason: '参照先の区間が見つかりません。' });
  if (result.evaluation.totalMinutes == null && !result.issues.some(issue => issue.field === 'plannedMinutes' || issue.label === 'カード' || issue.label === '採用案')) {
    result.issues.push({ label: '所要時間', reason: '算出不可。合計を安全な整数で扱える範囲に収めてください。' });
  }
  return { ...result, ok: !result.issues.length };
}

export function compareOptions(graph, sectionId) {
  const section = graph.sections.find(item => item.id === sectionId);
  if (!section) return [];
  return optionIds(section).flatMap(id => {
    const option = graph.options.find(item => item.id === id);
    if (!option) return [];
    const { evaluation, issues } = itinerary(graph, sectionId, id);
    const totals = evaluation.sections.find(item => item.sectionId === sectionId);
    const blocked = issues.filter(issue => issue.sectionId === sectionId);
    if (totals.minutes == null && !blocked.some(issue => issue.field === 'plannedMinutes' || issue.label === 'カード')) {
      blocked.push({ sectionId, optionId: id, label: '区間の所要時間', reason: '算出不可。合計を安全な整数で扱える範囲に収めてください。' });
    }
    return [{ option, evaluation, totals, issues: blocked, ok: !blocked.length }];
  });
}
