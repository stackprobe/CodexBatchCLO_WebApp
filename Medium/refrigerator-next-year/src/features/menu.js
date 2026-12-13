import { runWrite } from '../db.js';
import { evaluateCandidates, plannedRows, replayChoices } from '../domain/menu.js';
import { formatQuantity } from '../domain/validation.js';
import { readActiveSession, resetMenu, SessionError } from './session.js';

export function getMenuState(session, ingredients) {
  const { candidates, reasons } = evaluateCandidates(session, ingredients);
  if (!candidates.length) return { reasons };
  const remaining = replayChoices(candidates, session.choicePath);
  if (!remaining.valid || (session.menuCandidateKey &&
      (remaining.candidates.length !== 1 || remaining.candidates[0].key !== session.menuCandidateKey))) {
    return { reasons: ['冷蔵庫の残量が変わり、保存した選択を続けられません。主役や手札を確認して、献立を考え直してください。'] };
  }
  return remaining;
}

function startPlanning(session, candidates, ingredients) {
  if (candidates.length !== 1) return;
  const candidate = candidates[0];
  session.menuCandidateKey = candidate.key;
  session.plannedUsage = Object.fromEntries(plannedRows(candidate, ingredients, session.plannedUsage)
    .map(row => [row.ingredient.id, row.input]));
}

export async function updateMenu(id, action, expectedRevision) {
  return runWrite(['sessions', 'ingredients'], expectedRevision, async (changes, state) => {
    const session = await readActiveSession(changes, state, id, [action.type === 'start' ? 'collecting' : 'choosing']);
    const ingredients = await changes.getAll('ingredients');
    const { candidates, reasons } = getMenuState(session, ingredients);
    if (reasons) {
      if (session.status === 'choosing') {
        session.status = 'collecting';
        resetMenu(session);
        session.updatedAt = new Date().toISOString();
        await changes.put('sessions', session);
      }
      return { session, reasons };
    }

    switch (action.type) {
      case 'start':
        session.status = 'choosing';
        startPlanning(session, candidates, ingredients);
        break;
      case 'choose': {
        const next = replayChoices(candidates, [action.key]);
        if (!next.valid) throw new SessionError('選択肢が変わりました。画面を開き直してください。');
        session.choicePath.push(action.key);
        startPlanning(session, next.candidates, ingredients);
        break;
      }
      case 'back':
        session.plannedUsage = {};
        session.menuCandidateKey = null;
        if (session.choicePath.length) session.choicePath.pop();
        else session.status = 'collecting';
        break;
      case 'draft':
      case 'confirm': {
        if (candidates.length !== 1) throw new SessionError('献立を一つに絞ってください。');
        const candidate = candidates[0];
        const rows = plannedRows(candidate, ingredients, action.type === 'draft' ? action.usage : session.plannedUsage);
        if (action.type === 'draft') {
          session.menuCandidateKey = candidate.key;
          session.plannedUsage = Object.fromEntries(rows.map(row => [row.ingredient.id, row.input]));
          break;
        }
        const invalid = rows.find(row => row.error);
        if (invalid) {
          const { ingredient } = invalid;
          throw new SessionError(invalid.error + ' 現在の残量は' +
            formatQuantity(ingredient.quantity100, ingredient.unit) + 'です。', ingredient.id);
        }
        session.confirmedMenu = {
          name: candidate.name,
          heroIngredientId: session.heroIngredientId,
          templateId: candidate.template.id,
          method: candidate.template.method,
          minutes: candidate.template.minutes,
          equipment: candidate.template.equipment,
          usedCards: candidate.usedCards.map(card => {
            const ingredient = ingredients.find(item => item.id === card.ingredientId);
            return {
              ...card,
              participantName: session.participants.find(person => person.id === card.participantId)?.name,
              ...(ingredient && { ingredientName: ingredient.name, unit: ingredient.unit, location: ingredient.location }),
            };
          }),
          plannedUsage: rows.map(({ ingredient, value }) => ({
            ingredientId: ingredient.id, name: ingredient.name, unit: ingredient.unit, quantity100: value,
          })),
        };
        session.status = 'awaitingRecord';
        break;
      }
      default:
        throw new SessionError('操作を選び直してください。');
    }
    session.updatedAt = new Date().toISOString();
    await changes.put('sessions', session);
    return { session };
  });
}
