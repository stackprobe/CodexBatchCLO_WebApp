import { createId, runWrite } from '../db.js';
import { toLocalDate } from '../domain/localDate.js';
import { formatQuantity, parseQuantity, validateText } from '../domain/validation.js';
import { readActiveSession, SessionError } from './session.js';

export function getMealDraft(session) {
  return session.mealDraft ?? {
    actualDishName: session.confirmedMenu.name,
    note: '',
    usage: session.confirmedMenu.plannedUsage.map(row => ({
      ingredientId: row.ingredientId,
      quantity: formatQuantity(row.quantity100),
    })),
  };
}

function checkDraftStructure(draft, menu) {
  if (typeof draft?.actualDishName !== 'string' || typeof draft.note !== 'string' || !Array.isArray(draft.usage)) {
    throw new SessionError('食後の入力を開き直してください。');
  }
  const ids = new Set();
  for (const row of draft.usage) {
    if (!row?.ingredientId || typeof row.ingredientId !== 'string' || typeof row.quantity !== 'string') {
      throw new SessionError('使用する食材と数量を入力してください。');
    }
    if (ids.has(row.ingredientId)) {
      throw new SessionError('同じ食材の使用量は一行にまとめてください。', row.ingredientId);
    }
    ids.add(row.ingredientId);
  }
  if (menu.plannedUsage.some(row => !ids.has(row.ingredientId))) {
    throw new SessionError('使わなかった予定食材の使用量にはゼロを入力してください。');
  }
}

export function checkMeal(draft, ingredients, menu) {
  const stock = new Map(ingredients.map(item => [item.id, item]));
  const planned = new Map(menu.plannedUsage.map(row => [row.ingredientId, row]));
  const dish = validateText('actualDishName', draft.actualDishName);
  const note = validateText('note', draft.note);
  const rows = draft.usage.map(({ ingredientId, quantity }) => {
    const ingredient = stock.get(ingredientId);
    const plan = planned.get(ingredientId);
    const name = ingredient?.name ?? plan?.name ?? '予定外の食材';
    const unit = ingredient?.unit ?? plan?.unit ?? '';
    const parsed = parseQuantity(quantity, { unit });
    const row = { ingredientId, name, unit, quantity100: parsed.value };
    if (!ingredient) return { ...row, error: '冷蔵庫にこの食材がありません。冷蔵庫の状態を確認してください。' };
    if (plan && plan.unit !== ingredient.unit) {
      return { ...row, error: '単位が変わりました。冷蔵庫の状態を確認してください。' };
    }
    if (parsed.error) return { ...row, error: parsed.error };
    if (parsed.value > ingredient.quantity100) {
      return { ...row, error: '現在の残量は ' + formatQuantity(ingredient.quantity100, unit) + ' です。残量以下にしてください。' };
    }
    return { ...row, remaining100: ingredient.quantity100 - parsed.value };
  });
  return { dish, note, rows };
}

export async function saveMealDraft(sessionId, draft, expectedRevision) {
  return runWrite(['sessions', 'ingredients'], expectedRevision, async (changes, state) => {
    const session = await readActiveSession(changes, state, sessionId, ['awaitingRecord']);
    checkDraftStructure(draft, session.confirmedMenu);
    const existingIds = new Set(getMealDraft(session).usage.map(row => row.ingredientId));
    for (const { ingredientId } of draft.usage) {
      if (!existingIds.has(ingredientId) && !await changes.get('ingredients', ingredientId)) {
        throw new SessionError('冷蔵庫にある食材を選び直してください。', ingredientId);
      }
    }
    session.mealDraft = draft;
    session.updatedAt = new Date().toISOString();
    await changes.put('sessions', session);
    return session;
  });
}

export async function finalizeMeal(sessionId, expectedRevision) {
  return runWrite(['sessions', 'ingredients', 'mealRecords'], expectedRevision, async (changes, state) => {
    const session = await readActiveSession(changes, state, sessionId, ['awaitingRecord']);
    if (await changes.getByIndex('mealRecords', 'sessionId', sessionId)) {
      throw new SessionError('この会の食後の記録は確定済みです。履歴から確認してください。');
    }
    const draft = getMealDraft(session);
    checkDraftStructure(draft, session.confirmedMenu);
    const ingredients = await changes.getAll('ingredients');
    const { dish, note, rows } = checkMeal(draft, ingredients, session.confirmedMenu);
    if (dish.error) throw new SessionError(dish.error, 'actualDishName');
    if (note.error) throw new SessionError(note.error, 'note');
    const invalid = rows.find(row => row.error);
    if (invalid) throw new SessionError(invalid.error, invalid.ingredientId);

    const now = new Date();
    const recordedAt = now.toISOString();
    const actualUsage = rows.map(({ ingredientId, name, unit, quantity100 }) => ({ ingredientId, name, unit, quantity100 }));
    const byId = new Map(ingredients.map(item => [item.id, item]));
    for (const row of rows) {
      if (!row.quantity100) continue;
      await changes.put('ingredients', {
        ...byId.get(row.ingredientId),
        quantity100: row.remaining100,
        updatedAt: recordedAt,
      });
    }
    await changes.add('mealRecords', {
      id: createId(), sessionId, confirmedMenu: session.confirmedMenu, actualDishName: dish.value,
      actualUsage, note: note.value, recordedAt, recordedLocalDate: toLocalDate(now),
    });
    await changes.put('sessions', { ...session, status: 'recorded', mealDraft: null, updatedAt: recordedAt });
    state.activeSessionId = null;
    return sessionId;
  });
}
