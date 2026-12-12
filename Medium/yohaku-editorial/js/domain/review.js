import { REQUIRED_SLOT_IDS, SLOT_IDS } from "./model.js";

const RULE_CHECKS = Object.freeze({
  "distinct-evidence-types": ([first, second]) => first.typeId !== second.typeId,
  "older-supplement": ([intro, supplement]) => supplement.year < intro.year,
  "chronological-evidence": ([first, second]) => first.year <= second.year,
  "shared-evidence-location": ([first, second]) => first.locationId === second.locationId,
  "distinct-intro-supplement-types": ([intro, supplement]) => intro.typeId !== supplement.typeId,
  "required-topic-in-evidence": (cards, request) => cards.some(
    (card) => request.requiredTopicIds.some((topicId) => card.topicIds.includes(topicId)),
  ),
});

function findItem(byId, id) {
  return typeof id === "string" ? byId[id] : undefined;
}

export function reviewIssue(content, { requestId, slots, activeRuleIds }) {
  const request = findItem(content.requestsById, requestId);
  const requestStatus = request ? "selected" : requestId == null ? "missing" : "invalid";
  const missing = new Set(REQUIRED_SLOT_IDS.filter((slotId) => slots[slotId] == null));
  const invalidSlotIds = [];
  const cardsBySlot = {};
  const firstSlotByCard = new Map();
  const duplicated = new Set();

  for (const slotId of SLOT_IDS) {
    const cardId = slots[slotId];
    if (cardId == null) {
      continue;
    }
    const card = findItem(content.cardsById, cardId);
    if (!card) {
      invalidSlotIds.push(slotId);
      continue;
    }
    cardsBySlot[slotId] = card;
    if (firstSlotByCard.has(cardId)) {
      duplicated.add(firstSlotByCard.get(cardId));
      duplicated.add(slotId);
    } else {
      firstSlotByCard.set(cardId, slotId);
    }
  }

  const topicResults = (request?.requiredTopicIds ?? []).map((topicId) => ({
    topicId,
    cardIds: [...firstSlotByCard.entries()]
      .filter(([, slotId]) => cardsBySlot[slotId].topicIds.includes(topicId))
      .map(([cardId]) => cardId),
  }));
  const unmetTopicIds = topicResults.filter(({ cardIds }) => !cardIds.length)
    .map(({ topicId }) => topicId);

  const seenRuleIds = new Set();
  const invalidRuleIds = [];
  const ruleResults = [];

  for (const ruleId of activeRuleIds) {
    const rule = findItem(content.rulesById, ruleId);
    if (!rule || seenRuleIds.has(ruleId)) {
      invalidRuleIds.push(ruleId);
      continue;
    }
    seenRuleIds.add(ruleId);
    const { slotIds } = rule;
    const missingSlotIds = slotIds.filter((slotId) => slots[slotId] == null);
    for (const slotId of missingSlotIds) {
      missing.add(slotId);
    }
    const canEvaluate = slotIds.every((slotId) => cardsBySlot[slotId] && !duplicated.has(slotId))
      && (ruleId !== "required-topic-in-evidence" || request);
    let status = "pending";
    if (canEvaluate) {
      status = RULE_CHECKS[ruleId](slotIds.map((slotId) => cardsBySlot[slotId]), request)
        ? "met" : "unmet";
    }
    ruleResults.push({ ruleId, status, slotIds, missingSlotIds });
  }

  const missingSlotIds = SLOT_IDS.filter((slotId) => missing.has(slotId));
  const duplicateSlotIds = SLOT_IDS.filter((slotId) => duplicated.has(slotId));
  const passed = requestStatus === "selected"
    && !missingSlotIds.length && !invalidSlotIds.length && !duplicateSlotIds.length
    && !unmetTopicIds.length && !invalidRuleIds.length
    && ruleResults.every(({ status }) => status === "met");

  return {
    passed, requestStatus, missingSlotIds, invalidSlotIds, duplicateSlotIds,
    topicResults, unmetTopicIds, invalidRuleIds, ruleResults,
  };
}
