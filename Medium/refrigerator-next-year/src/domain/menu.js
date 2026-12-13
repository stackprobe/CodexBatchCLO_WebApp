import { menuTemplates } from './menuTemplates.js';
import { formatQuantity, parseQuantity } from './validation.js';

export const initialUsage = quantity100 => Math.ceil(quantity100 / 2);

function compareIds(left, right) {
  return left < right ? -1 : Number(left > right);
}

function compareIngredientLists(left, right) {
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const order = compareIds(left[index], right[index]);
    if (order) return order;
  }
  return left.length - right.length;
}

function combinations(ids) {
  const sets = [[]];
  for (const [index, id] of ids.entries()) {
    sets.push([id]);
    for (const other of ids.slice(index + 1)) sets.push([id, other]);
  }
  return sets;
}

export function evaluateCandidates(session, ingredients) {
  const byId = new Map(ingredients.map(item => [item.id, item]));
  const hero = byId.get(session.heroIngredientId);
  if (!hero || hero.quantity100 <= 0) {
    return { candidates: [], reasons: ['残量のある食材を主役に選んでください。冷蔵庫で残量を編集できます。'] };
  }

  const foodCards = session.cards.filter(card => card.type === 'ingredient' && card.ingredientId !== hero.id);
  const required = foodCards.filter(card => card.mode === 'required').map(card => card.ingredientId);
  const available = foodCards
    .filter(card => ['available', 'required'].includes(card.mode) && byId.get(card.ingredientId)?.quantity100 > 0)
    .map(card => card.ingredientId).sort(compareIds);
  const reasons = new Set();
  for (const id of required.filter(id => !available.includes(id))) {
    const item = byId.get(id);
    reasons.add((item ? item.name + '（' + item.location + '）の残量がゼロです。' : '必須の食材が冷蔵庫にありません。') +
      '冷蔵庫の残量か、食材手札の指定を見直してください。');
  }
  if (required.length > 2) reasons.add('「必ず使う」追加食材は2件までです。食材手札の指定を見直してください。');
  const extraSets = reasons.size ? [] : combinations(available).filter(ids => required.every(id => ids.includes(id)));

  const equipmentCards = session.cards.filter(card => card.type === 'equipment');
  const timeCards = session.cards.filter(card => card.type === 'time');
  const limit = Math.min(Infinity, ...timeCards.filter(card => card.required).map(card => card.minutes));
  const candidates = [];
  for (const [templateIndex, template] of menuTemplates.entries()) {
    const tools = equipmentCards.filter(card => card.equipment === template.equipment);
    const usable = tools.filter(card => card.mode === 'available');
    if (tools.some(card => card.mode === 'excluded')) {
      reasons.add(template.equipment + 'は「使わない」に指定されています。器具の手札を見直してください。');
      continue;
    }
    if (!usable.length) {
      reasons.add(template.equipment + 'が未申告です。使える場合は器具の手札を追加してください。');
      continue;
    }
    if (template.minutes > limit) {
      reasons.add(template.method + '（' + template.minutes + '分）は必須の上限' + limit + '分を超えます。時間の手札を見直してください。');
      continue;
    }
    if (available.length < template.minExtraIngredients) {
      reasons.add(template.method + 'には残量のある追加食材が' + template.minExtraIngredients + '件必要です。食材の手札か冷蔵庫の残量を見直してください。');
      continue;
    }
    const satisfied = timeCards.filter(card => template.minutes <= card.minutes);
    for (const extraIds of extraSets.filter(ids => ids.length >= template.minExtraIngredients)) {
      const ingredientIds = [hero.id, ...extraIds];
      const usedCards = [...foodCards.filter(card => extraIds.includes(card.ingredientId)), ...usable, ...satisfied];
      candidates.push({
        key: JSON.stringify([template.id, ...extraIds]),
        template, templateIndex, extraIds, ingredientIds, usedCards,
        hopeCount: satisfied.filter(card => !card.required).length,
        name: template.namePattern.replace('{ingredients}', () => ingredientIds.map(id => byId.get(id).name).join('と')),
      });
    }
  }
  candidates.sort((a, b) => b.hopeCount - a.hopeCount || a.template.minutes - b.template.minutes ||
    a.templateIndex - b.templateIndex || compareIngredientLists(a.extraIds, b.extraIds));
  return { candidates, reasons: candidates.length ? [] : [...reasons] };
}

function splitChoices(candidates) {
  if (candidates.length < 2) return [];
  const first = candidates[0];
  const differentMethods = candidates.some(candidate => candidate.template.id !== first.template.id);
  const groups = differentMethods ? [
    candidates.filter(candidate => candidate.template.id === first.template.id),
    candidates.filter(candidate => candidate.template.id !== first.template.id),
  ] : [[first], candidates.slice(1)];
  return groups.map(group => ({
    key: JSON.stringify(group.map(candidate => candidate.key).sort(compareIds)),
    candidates: group,
    differentMethods,
  }));
}

export function replayChoices(candidates, choicePath) {
  for (const key of choicePath) {
    const choice = splitChoices(candidates).find(option => option.key === key);
    if (!choice) return { candidates, valid: false };
    candidates = choice.candidates;
  }
  return { candidates, valid: candidates.length > 0 };
}

export function buildChoices(candidates, ingredients, cards) {
  const byId = new Map(ingredients.map(item => [item.id, item]));
  const excluded = new Set(cards.filter(card => card.type === 'ingredient' && card.mode === 'excluded')
    .map(card => card.ingredientId));
  return splitChoices(candidates).map(option => {
    const group = option.candidates;
    const used = group.map(candidate => new Set(candidate.usedCards.map(card => card.id)));
    const labels = option.differentMethods ? [...new Set(group.map(candidate => candidate.template.method))]
      : group.map(candidate => candidate.extraIds.length
        ? candidate.extraIds.map(id => {
          const item = byId.get(id);
          return item.name + '（' + formatQuantity(item.quantity100, item.unit) + '・' + item.location + '）';
        }).join('と') + 'を合わせる'
        : '主役のみ');

    const remaining = { unused: [], leftover: [], variable: [] };
    const usageCounts = new Map();
    for (const candidate of group) {
      for (const id of candidate.ingredientIds) usageCounts.set(id, (usageCounts.get(id) ?? 0) + 1);
    }
    for (const item of ingredients) {
      const { quantity100, id } = item;
      const count = usageCounts.get(id) ?? 0;
      const afterUse = quantity100 - initialUsage(quantity100);
      if (!count && (quantity100 > 0 || excluded.has(id))) remaining.unused.push({ item, quantity100, excluded: excluded.has(id) });
      else if (count && count < group.length) remaining.variable.push({ item, quantity100: afterUse });
      else if (count && afterUse > 0) remaining.leftover.push({ item, quantity100: afterUse });
    }
    return {
      ...option, labels, remaining,
      commonCards: cards.filter(card => used.every(ids => ids.has(card.id))),
      variableCards: cards.filter(card => used.some(ids => ids.has(card.id)) && !used.every(ids => ids.has(card.id))),
    };
  });
}

export function plannedRows(candidate, ingredients, plannedUsage) {
  const byId = new Map(ingredients.map(item => [item.id, item]));
  return candidate.ingredientIds.map(id => {
    const ingredient = byId.get(id);
    const input = plannedUsage[id] ?? formatQuantity(initialUsage(ingredient.quantity100));
    return {
      ingredient, input,
      ...parseQuantity(input, { minimum100: 1, maximum100: ingredient.quantity100, unit: ingredient.unit }),
    };
  });
}
