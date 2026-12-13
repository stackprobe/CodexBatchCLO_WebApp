import { createId, runWrite } from '../db.js';
import { defaultLocation, validateText } from '../domain/validation.js';

export const equipmentOptions = Object.freeze(['フライパン', '鍋', '電子レンジ']);
export const cardModes = Object.freeze({
  available: '使用可',
  required: '必ず使う',
  excluded: '使わない',
});
const cancellableStatuses = ['collecting', 'choosing', 'awaitingRecord'];
export const cardLimit = 3;

export class SessionError extends Error {
  constructor(message, field) {
    super(message);
    this.field = field;
  }
}

export function getSession(snapshot, id = snapshot.appState.activeSessionId) {
  return snapshot.sessions.find(session => session.id === id);
}

export function getHeroOptions(ingredients) {
  return ingredients.filter(item => item.quantity100 > 0).sort((a, b) =>
    Number(b.location === defaultLocation) - Number(a.location === defaultLocation));
}

export function getReferencedIngredientIds(session) {
  return [
    session.heroIngredientId,
    ...session.cards.filter(card => card.type === 'ingredient').map(card => card.ingredientId),
    ...(session.confirmedMenu?.plannedUsage ?? []).map(row => row.ingredientId),
    ...(session.mealDraft?.usage ?? []).map(row => row.ingredientId),
  ].filter(Boolean);
}

export function getSelectableMessages(messages) {
  return messages.filter(message => message.openedAt && message.note?.trim());
}

export async function startSession(expectedRevision) {
  return runWrite(['sessions'], expectedRevision, async (changes, state) => {
    if (state.activeSessionId) {
      throw new SessionError('進行中の会があります。ホームから続きを開いてください。');
    }
    const now = new Date().toISOString();
    const session = {
      id: createId(),
      status: 'collecting',
      heroIngredientId: null,
      participants: [{ id: createId(), name: '自分' }],
      cards: [],
      messageId: null,
      choicePath: [],
      plannedUsage: {},
      confirmedMenu: null,
      mealDraft: null,
      createdAt: now,
      updatedAt: now,
    };
    await changes.add('sessions', session);
    state.activeSessionId = session.id;
    return session;
  });
}

export async function readActiveSession(changes, state, id, statuses) {
  const session = state.activeSessionId === id && await changes.get('sessions', id);
  if (!session || !statuses.includes(session.status)) {
    throw new SessionError('この会の状態が変わりました。ホームから開き直してください。');
  }
  return session;
}

function participantName(session, input, participantId) {
  const { value, error } = validateText('participantName', input);
  const field = participantId ? 'participant-name' : 'new-participant';
  if (error) throw new SessionError(error, field);
  if (session.participants.some(person => person.id !== participantId && person.name === value)) {
    throw new SessionError('同じ名前の参加者がいます。別の名前を入力してください。', field);
  }
  return value;
}

async function makeCard(changes, session, participantId, input, existing) {
  const card = { id: existing?.id ?? createId(), participantId, type: input.type };
  switch (input.type) {
    case 'ingredient': {
      const { ingredientId, ingredientMode: mode } = input;
      if (!ingredientId || !await changes.get('ingredients', ingredientId)) {
        throw new SessionError('冷蔵庫に登録した食材を選んでください。', 'card-ingredient');
      }
      if (ingredientId === session.heroIngredientId) {
        throw new SessionError('主役の食材は手札の枠を使いません。別の食材を選んでください。', 'card-ingredient');
      }
      if (session.cards.some(item => item.id !== card.id && item.ingredientId === ingredientId)) {
        throw new SessionError('この食材はすでに会の手札にあります。別の食材を選んでください。', 'card-ingredient');
      }
      if (!['available', 'required', 'excluded'].includes(mode)) {
        throw new SessionError('食材の指定を選んでください。', 'card-ingredient-mode');
      }
      return { ...card, ingredientId, mode };
    }
    case 'equipment':
      if (!equipmentOptions.includes(input.equipment)) {
        throw new SessionError('一覧から器具を選んでください。', 'card-equipment');
      }
      if (!['available', 'excluded'].includes(input.equipmentMode)) {
        throw new SessionError('器具の指定を選んでください。', 'card-equipment-mode');
      }
      return { ...card, equipment: input.equipment, mode: input.equipmentMode };
    case 'time': {
      const minutes = Number(input.minutes);
      if (!/^[0-9]+$/.test(String(input.minutes).trim()) || minutes < 1 || minutes > 180) {
        throw new SessionError('時間を1〜180の整数で入力してください。', 'card-minutes');
      }
      if (typeof input.required !== 'boolean') {
        throw new SessionError('「希望」または「必須」を選んでください。', 'card-time-mode');
      }
      return { ...card, minutes, required: input.required };
    }
    default:
      throw new SessionError('手札の種類を選んでください。', 'card-type');
  }
}

export function resetMenu(session) {
  session.choicePath = [];
  session.plannedUsage = {};
  session.menuCandidateKey = null;
}

export async function updateSession(id, action, expectedRevision) {
  return runWrite(['sessions', 'ingredients', 'messages'], expectedRevision, async (changes, state) => {
    const session = await readActiveSession(changes, state, id, ['collecting']);
    const { type, participantId } = action;
    const participant = session.participants.find(person => person.id === participantId);
    const draft = session.cardsDraft ?? { activeParticipantId: session.participants[0].id, participants: {} };

    switch (type) {
      case 'draft':
        session.cardsDraft = action.draft;
        break;
      case 'hero': {
        const ingredient = action.ingredientId && await changes.get('ingredients', action.ingredientId);
        if (!ingredient || ingredient.quantity100 <= 0) {
          throw new SessionError('残量がある食材を主役に選んでください。冷蔵庫で残量を編集できます。', 'session-hero');
        }
        if (session.cards.some(card => card.ingredientId === ingredient.id)) {
          throw new SessionError('この食材の手札を外してから主役に選んでください。', 'session-hero');
        }
        if (session.heroIngredientId !== ingredient.id) {
          session.heroIngredientId = ingredient.id;
          resetMenu(session);
        }
        break;
      }
      case 'addParticipant': {
        const name = participantName(session, draft.newParticipantName);
        const person = { id: createId(), name };
        session.participants.push(person);
        draft.activeParticipantId = person.id;
        delete draft.newParticipantName;
        session.cardsDraft = draft;
        break;
      }
      case 'renameParticipant':
        if (!participant) throw new SessionError('参加者を選び直してください。');
        participant.name = participantName(session, draft.participants[participant.id]?.name, participant.id);
        delete draft.participants[participant.id].name;
        break;
      case 'saveCard': {
        if (!participant) throw new SessionError('参加者を選び直してください。');
        const input = draft.participants[participant.id]?.card;
        if (!input) throw new SessionError('手札の入力欄を開いてください。', 'card-type');
        const existing = session.cards.find(card => card.id === input.id && card.participantId === participant.id);
        if (input.id && !existing) throw new SessionError('編集する手札を選び直してください。');
        if (!existing && session.cards.filter(card => card.participantId === participant.id).length >= cardLimit) {
          throw new SessionError('手札は一人三枚までです。追加するには手札を一枚外してください。', 'card-type');
        }
        const card = await makeCard(changes, session, participant.id, input, existing);
        if (existing) session.cards[session.cards.indexOf(existing)] = card;
        else session.cards.push(card);
        delete draft.participants[participant.id].card;
        if (!existing || Object.keys(card).some(key => card[key] !== existing[key])) resetMenu(session);
        break;
      }
      case 'removeCard': {
        const index = session.cards.findIndex(card => card.id === action.cardId && card.participantId === participantId);
        if (index < 0) throw new SessionError('外す手札を選び直してください。');
        session.cards.splice(index, 1);
        if (draft.participants[participantId]?.card?.id === action.cardId) {
          delete draft.participants[participantId].card;
        }
        resetMenu(session);
        break;
      }
      case 'message': {
        if (action.messageId !== null) {
          const message = await changes.get('messages', action.messageId);
          if (!message || !getSelectableMessages([message]).length) {
            throw new SessionError('開封済みでメモのある伝言を選んでください。', 'session-message');
          }
        }
        session.messageId = action.messageId;
        break;
      }
      default:
        throw new SessionError('操作を選び直してください。');
    }
    session.updatedAt = new Date().toISOString();
    await changes.put('sessions', session);
    return session;
  });
}

export async function cancelSession(id, expectedRevision) {
  return runWrite(['sessions'], expectedRevision, async (changes, state) => {
    const session = await readActiveSession(changes, state, id, cancellableStatuses);
    session.status = 'cancelled';
    session.updatedAt = new Date().toISOString();
    await changes.put('sessions', session);
    state.activeSessionId = null;
    return session;
  });
}
