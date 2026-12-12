import { getViableRuleIds } from "./feasibility.js";
import { createEmptyDraft, createInitialRecord, FINAL_ISSUE_NUMBER, PHASES, SLOT_IDS } from "./model.js";
import { reviewIssue } from "./review.js";

function rejected(message) {
  return { status: "rejected", message };
}

function snapshot(content, { draft, progress }, publishedAt) {
  const request = content.requestsById[draft.requestId];
  const topicLabels = (ids) => ids.map((id) => content.topicsById[id].label);
  const entries = SLOT_IDS.filter((slotId) => draft.slots[slotId] != null).map((slotId) => {
    const card = content.cardsById[draft.slots[slotId]];
    return {
      slotId, cardId: card.id, title: card.title, excerpt: card.excerpt, source: card.source,
      locationLabel: content.locationsById[card.locationId].label, year: card.year,
      typeLabel: content.typesById[card.typeId].label, topicLabels: topicLabels(card.topicIds),
    };
  });
  return {
    runId: progress.runId,
    issueNumber: progress.issueNumber,
    publishedAt,
    request: { id: request.id, text: request.text, requiredTopicLabels: topicLabels(request.requiredTopicIds) },
    entries,
    rules: progress.activeRuleIds.map((id) => ({ id, label: content.rulesById[id].label })),
  };
}

function submitReview(record, content, now) {
  const { draft, progress, runs, publications } = record;
  const { phase, runId, issueNumber, activeRuleIds } = progress;
  if (phase !== PHASES.EDITING || publications.some((issue) => issue.runId === runId && issue.issueNumber === issueNumber)) {
    return rejected("この号は審査に出せません。");
  }
  const review = reviewIssue(content, { ...draft, activeRuleIds });
  if (review.requestStatus !== "selected") return rejected("先に今号の問いを選んでください。");
  if (!review.passed) return { status: "failed-review", review };

  const completed = issueNumber === FINAL_ISSUE_NUMBER;
  const pendingRuleIds = completed ? [] : getViableRuleIds(content, issueNumber, activeRuleIds).slice(0, 2);
  if (!completed && pendingRuleIds.length !== 2) {
    return rejected("次号の編集ルール候補を用意できませんでした。");
  }
  const publishedAt = new Date(now).toISOString();
  return {
    status: "updated",
    record: {
      ...record,
      progress: { ...progress, phase: completed ? PHASES.COMPLETED : PHASES.CHOOSING_RULE, pendingRuleIds },
      draft: createEmptyDraft(),
      runs: completed ? runs.map((run) => run.id === runId ? { ...run, completedAt: publishedAt } : run) : runs,
      publications: [...publications, snapshot(content, record, publishedAt)],
    },
  };
}

export function updatePublication(record, action, content, now = new Date()) {
  const { progress } = record;
  switch (action.type) {
    case "submit-review":
      return submitReview(record, content, now);
    case "confirm-rule": {
      const { ruleId } = action;
      const { issueNumber, phase, pendingRuleIds, activeRuleIds } = progress;
      if (phase !== PHASES.CHOOSING_RULE || pendingRuleIds.length !== 2 || !pendingRuleIds.includes(ruleId)
        || activeRuleIds.includes(ruleId) || !Object.hasOwn(content.rulesById, ruleId)) {
        return rejected("表示されている次号のルール候補から一つ選んでください。");
      }
      return {
        status: "updated",
        record: {
          ...record,
          progress: {
            ...progress, issueNumber: issueNumber + 1, phase: PHASES.EDITING,
            activeRuleIds: [...activeRuleIds, ruleId], pendingRuleIds: [],
          },
          draft: createEmptyDraft(),
        },
      };
    }
    case "restart-run": {
      if (progress.phase !== PHASES.COMPLETED) return rejected("全5号の刊行後に新しい周回を始められます。");
      const initial = createInitialRecord(now);
      const runId = progress.runId + 1;
      return {
        status: "updated",
        record: {
          ...record,
          progress: { ...initial.progress, runId },
          draft: initial.draft,
          runs: [...record.runs, { ...initial.runs[0], id: runId }],
        },
      };
    }
    default:
      return rejected("この操作は利用できません。");
  }
}
