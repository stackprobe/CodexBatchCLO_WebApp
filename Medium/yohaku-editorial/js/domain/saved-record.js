import { FINAL_ISSUE_NUMBER, PHASES, REQUIRED_SLOT_IDS, SCHEMA_VERSION, SLOT_IDS } from "./model.js";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isPositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;
const isIssueNumber = (value) => isPositiveInteger(value) && value <= FINAL_ISSUE_NUMBER;
const isText = (value) => typeof value === "string" && value.trim().length > 0;
const isId = (value) => typeof value === "string" && /^[a-z0-9-]+$/.test(value);
const isRevision = (value) => Number.isSafeInteger(value) && value >= 0;

function isTimestamp(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value;
}

function isList(value, accepts) {
  return Array.isArray(value) && Array.from(value).every(accepts);
}

function isUniqueIdList(value, accepts = isId) {
  return isList(value, accepts) && new Set(value).size === value.length;
}

function knownId(index) {
  return (id) => isId(id) && Object.hasOwn(index, id);
}

function isDraft(draft, content) {
  if (!isObject(draft) || !isObject(draft.slots)
    || Object.keys(draft.slots).length !== SLOT_IDS.length
    || (draft.requestId !== null && !knownId(content.requestsById)(draft.requestId))
    || !isUniqueIdList(draft.candidateIds, knownId(content.cardsById))) {
    return false;
  }
  const placedIds = SLOT_IDS.map((slotId) => draft.slots[slotId]).filter((id) => id !== null);
  return isUniqueIdList(placedIds) && placedIds.every((id) => draft.candidateIds.includes(id));
}

function isEmptyDraft(draft) {
  return draft.requestId === null && draft.candidateIds.length === 0
    && SLOT_IDS.every((id) => draft.slots[id] === null);
}

function isProgress(progress, content) {
  if (!isObject(progress) || !isPositiveInteger(progress.runId) || !isIssueNumber(progress.issueNumber)
    || !Object.values(PHASES).includes(progress.phase)) {
    return false;
  }
  const { phase, issueNumber, activeRuleIds, pendingRuleIds } = progress;
  const isRuleId = knownId(content.rulesById);
  return isUniqueIdList(activeRuleIds, isRuleId) && activeRuleIds.length === issueNumber - 1
    && isUniqueIdList(pendingRuleIds, isRuleId)
    && pendingRuleIds.every((id) => !activeRuleIds.includes(id))
    && (phase === PHASES.CHOOSING_RULE
      ? issueNumber < FINAL_ISSUE_NUMBER && pendingRuleIds.length === 2
      : pendingRuleIds.length === 0)
    && (phase !== PHASES.COMPLETED || issueNumber === FINAL_ISSUE_NUMBER);
}

function isRun(run, index) {
  return isObject(run) && run.id === index + 1 && isTimestamp(run.startedAt)
    && (run.completedAt === null || isTimestamp(run.completedAt));
}

function hasPublicationKey(item) {
  return isObject(item) && isPositiveInteger(item.runId) && isIssueNumber(item.issueNumber);
}

function publicationKey({ runId, issueNumber }) {
  return `${runId}/${issueNumber}`;
}

function isEntry(entry, index) {
  return isObject(entry) && entry.slotId === SLOT_IDS[index] && isId(entry.cardId)
    && isText(entry.title) && isText(entry.excerpt) && isText(entry.source)
    && isText(entry.locationLabel) && isPositiveInteger(entry.year) && isText(entry.typeLabel)
    && isList(entry.topicLabels, isText) && entry.topicLabels.length > 0;
}

function isPublication(item) {
  if (!hasPublicationKey(item) || !isTimestamp(item.publishedAt)) {
    return false;
  }
  const { request, entries, rules, issueNumber } = item;
  return isObject(request) && isId(request.id) && isText(request.text)
    && isList(request.requiredTopicLabels, isText) && request.requiredTopicLabels.length >= 2
    && Array.isArray(entries) && entries.length >= REQUIRED_SLOT_IDS.length
    && entries.length <= SLOT_IDS.length && Array.from(entries).every(isEntry)
    && isUniqueIdList(entries.map((entry) => entry.cardId))
    && isList(rules, (rule) => isObject(rule) && isText(rule.label))
    && rules.length === issueNumber - 1 && isUniqueIdList(rules.map((rule) => rule.id));
}

export function readPublicationSnapshots(record) {
  if (record?.schemaVersion !== SCHEMA_VERSION || !Array.isArray(record.publications)) {
    return [];
  }
  const counts = new Map();
  for (const item of record.publications) {
    if (hasPublicationKey(item)) {
      const key = publicationKey(item);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return record.publications.filter((item) => isPublication(item) && counts.get(publicationKey(item)) === 1);
}

function hasRulePrefix(ruleIds, prefix) {
  return prefix.every((id, index) => id === ruleIds[index]);
}

function hasConsistentHistory({ runs, publications, progress }) {
  const { runId, issueNumber, phase, activeRuleIds } = progress;
  if (!isList(runs, isRun) || runs.length !== runId || !isList(publications, isPublication)) {
    return false;
  }
  const byIssue = new Map(publications.map((item) => [publicationKey(item), item]));
  if (byIssue.size !== publications.length) {
    return false;
  }
  let expectedCount = 0;
  for (const run of runs) {
    const isCurrent = run.id === runId;
    const isComplete = !isCurrent || phase === PHASES.COMPLETED;
    if ((run.completedAt !== null) !== isComplete) {
      return false;
    }
    const publishedCount = isCurrent ? issueNumber - Number(phase === PHASES.EDITING) : FINAL_ISSUE_NUMBER;
    expectedCount += publishedCount;
    let lastRuleIds = [];
    for (let number = 1; number <= publishedCount; number += 1) {
      const issue = byIssue.get(publicationKey({ runId: run.id, issueNumber: number }));
      if (!issue) {
        return false;
      }
      const ruleIds = issue.rules.map((rule) => rule.id);
      if (!hasRulePrefix(ruleIds, lastRuleIds)) {
        return false;
      }
      lastRuleIds = ruleIds;
    }
    if (isCurrent && !hasRulePrefix(activeRuleIds, lastRuleIds)) {
      return false;
    }
  }
  return byIssue.size === expectedCount;
}

export function isSavedRecord(record, content) {
  return isObject(record) && record.schemaVersion === SCHEMA_VERSION && isRevision(record.revision)
    && isProgress(record.progress, content) && isDraft(record.draft, content)
    && (record.progress.phase === PHASES.EDITING || isEmptyDraft(record.draft))
    && hasConsistentHistory(record);
}

export function isInitialRecord(record, content) {
  return isSavedRecord(record, content) && record.revision === 0
    && record.progress.runId === 1 && record.progress.issueNumber === 1
    && record.progress.phase === PHASES.EDITING && isEmptyDraft(record.draft);
}
