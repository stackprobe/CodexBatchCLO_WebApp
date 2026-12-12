export const SCHEMA_VERSION = 1;
export const FINAL_ISSUE_NUMBER = 5;

export const SLOT_IDS = Object.freeze(["intro", "evidence-1", "evidence-2", "supplement"]);
export const REQUIRED_SLOT_IDS = Object.freeze(SLOT_IDS.slice(0, 3));
export const SLOT_LABELS = Object.freeze({
  intro: "導入",
  "evidence-1": "根拠1",
  "evidence-2": "根拠2",
  supplement: "補足",
});

export const PHASES = Object.freeze({
  EDITING: "editing",
  CHOOSING_RULE: "choosing-rule",
  COMPLETED: "completed",
});

export function createEmptyDraft() {
  return {
    requestId: null,
    candidateIds: [],
    slots: Object.fromEntries(SLOT_IDS.map((id) => [id, null])),
  };
}

export function createInitialRecord(now = new Date()) {
  return {
    schemaVersion: SCHEMA_VERSION,
    revision: 0,
    progress: {
      runId: 1,
      issueNumber: 1,
      phase: PHASES.EDITING,
      activeRuleIds: [],
      pendingRuleIds: [],
    },
    draft: createEmptyDraft(),
    runs: [{ id: 1, startedAt: new Date(now).toISOString(), completedAt: null }],
    publications: [],
  };
}
