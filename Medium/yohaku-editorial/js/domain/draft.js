import { PHASES, SLOT_IDS } from "./model.js";

export function findCardSlot(slots, cardId) {
  return typeof cardId === "string" ? SLOT_IDS.find((slotId) => slots[slotId] === cardId) : undefined;
}

function hasId(index, id) {
  return typeof id === "string" && Object.hasOwn(index, id);
}

function rejected(message) {
  return { status: "rejected", message };
}

export function updateDraft(record, action, content) {
  if (record.progress.phase !== PHASES.EDITING) {
    return rejected("現在の号は編集できません。");
  }

  const { type, requestId, cardId, slotId } = action ?? {};
  const { draft } = record;
  const sourceSlot = findCardSlot(draft.slots, cardId);
  const isCandidate = draft.candidateIds.includes(cardId);
  let nextDraft;

  switch (type) {
    case "select-request":
      if (!hasId(content.requestsById, requestId)) {
        return rejected("指定された問いが見つかりません。");
      }
      if (draft.requestId !== requestId) nextDraft = { ...draft, requestId };
      break;

    case "add-candidate":
      if (!hasId(content.cardsById, cardId)) {
        return rejected("指定された資料が見つかりません。");
      }
      if (!isCandidate) {
        nextDraft = { ...draft, candidateIds: [...draft.candidateIds, cardId] };
      }
      break;

    case "remove-candidate":
      if (!hasId(content.cardsById, cardId) || !isCandidate) {
        return rejected("指定された資料は候補にありません。");
      }
      if (sourceSlot) return rejected("候補から外すには、先に編集台で配置を解除してください。");
      nextDraft = { ...draft, candidateIds: draft.candidateIds.filter((id) => id !== cardId) };
      break;

    case "place-card": {
      if (!hasId(content.cardsById, cardId) || !isCandidate) {
        return rejected("指定された資料は候補にありません。");
      }
      if (!SLOT_IDS.includes(slotId)) return rejected("指定された掲載枠が見つかりません。");
      if (sourceSlot === slotId) break;
      const slots = { ...draft.slots, [slotId]: cardId };
      if (sourceSlot) slots[sourceSlot] = draft.slots[slotId];
      nextDraft = { ...draft, slots };
      break;
    }

    case "clear-slot":
      if (!SLOT_IDS.includes(slotId)) return rejected("指定された掲載枠が見つかりません。");
      if (draft.slots[slotId] !== cardId || !hasId(content.cardsById, cardId)) {
        return rejected("掲載枠の資料が変わりました。現在の配置を確認してください。");
      }
      nextDraft = { ...draft, slots: { ...draft.slots, [slotId]: null } };
      break;

    default:
      return rejected("この編集操作は指定できません。");
  }

  return nextDraft
    ? { status: "updated", record: { ...record, draft: nextDraft } }
    : { status: "unchanged" };
}
