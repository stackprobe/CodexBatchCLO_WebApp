import { createEmptyDraft, FINAL_ISSUE_NUMBER, SLOT_IDS } from "./model.js";
import { reviewIssue } from "./review.js";

const caches = new WeakMap();

function getCache(content) {
  if (!caches.has(content)) {
    caches.set(content, { requests: new Map(), issues: new Map() });
  }
  return caches.get(content);
}

function normalizeRuleIds(content, ruleIds) {
  const requested = new Set(ruleIds);
  const ordered = content.rules.map(({ id }) => id).filter((id) => requested.has(id));
  return ordered.length === ruleIds.length ? ordered : null;
}

function searchPlacements(content, requestId, ruleIds) {
  const { slots } = createEmptyDraft();
  const used = new Set();

  function visit(slotIndex) {
    if (slotIndex === SLOT_IDS.length) {
      return reviewIssue(content, { requestId, slots, activeRuleIds: ruleIds }).passed;
    }
    const slotId = SLOT_IDS[slotIndex];
    if (slotId === "supplement") {
      const withoutSupplement = reviewIssue(content, { requestId, slots, activeRuleIds: ruleIds });
      if (withoutSupplement.passed) {
        return true;
      }
      // 補足が空の時点で違反しているルールは、補足を置いても満たせない。
      if (withoutSupplement.ruleResults.some(({ status }) => status === "unmet")) {
        return false;
      }
    }
    for (const { id } of content.cards) {
      if (used.has(id)) {
        continue;
      }
      slots[slotId] = id;
      used.add(id);
      if (visit(slotIndex + 1)) {
        return true;
      }
      used.delete(id);
    }
    slots[slotId] = null;
    return false;
  }

  return visit(0);
}

export function canFulfillRequest(content, requestId, ruleIds) {
  const ordered = normalizeRuleIds(content, ruleIds);
  if (!ordered || typeof requestId !== "string" || !Object.hasOwn(content.requestsById, requestId)) {
    return false;
  }

  const cache = getCache(content).requests;
  const key = [requestId, ...ordered].join(",");
  if (!cache.has(key)) {
    cache.set(key, searchPlacements(content, requestId, ordered));
  }
  return cache.get(key);
}

function checkIssue(content, issueNumber, ruleIds) {
  const cache = getCache(content).issues;
  const key = [issueNumber, ...ruleIds].join(",");
  if (cache.has(key)) {
    return cache.get(key);
  }

  const fulfillable = content.requests.some(({ id }) => canFulfillRequest(content, id, ruleIds));
  const viable = fulfillable && (issueNumber === FINAL_ISSUE_NUMBER
    || getViableRuleIds(content, issueNumber, ruleIds).length >= 2);
  cache.set(key, viable);
  return viable;
}

export function getViableRuleIds(content, issueNumber, activeRuleIds) {
  if (!Number.isInteger(issueNumber) || issueNumber < 1 || issueNumber >= FINAL_ISSUE_NUMBER
    || !normalizeRuleIds(content, activeRuleIds)) {
    return [];
  }

  return content.rules.map(({ id }) => id).filter((id) => {
    if (activeRuleIds.includes(id)) {
      return false;
    }
    const nextRuleIds = normalizeRuleIds(content, [...activeRuleIds, id]);
    return checkIssue(content, issueNumber + 1, nextRuleIds);
  });
}

export function isViable(content, issueNumber, ruleIds) {
  if (!Number.isInteger(issueNumber) || issueNumber < 1 || issueNumber > FINAL_ISSUE_NUMBER) {
    return false;
  }
  const ordered = normalizeRuleIds(content, ruleIds);
  return ordered !== null && checkIssue(content, issueNumber, ordered);
}
