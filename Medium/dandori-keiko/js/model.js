window.Dandori = {};

(() => {
  "use strict";

  const schemaVersion = 1;
  const cardTypes = Object.freeze({
    intro: "導入",
    demo: "実演",
    individualWork: "個人作業",
    cleanup: "片付け",
    preparation: "準備",
    other: "その他",
  });

  function createId() {
    const crypto = window.crypto;
    if (typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  }

  function createInitialState() {
    return {
      schemaVersion,
      project: {
        id: createId(),
        title: "新しいワークショップ",
        startTime: "10:00",
        slotMinutes: 45,
        people: [],
        cards: [],
      },
      rehearsals: [],
      adoptedPlan: null,
      session: null,
      selectedRehearsalId: null,
    };
  }

  function createCardDefaults() {
    return {
      title: "",
      type: "other",
      plannedMinutes: 5,
      assigneeId: null,
      notes: "",
      preparationText: "",
      prerequisiteIds: [],
    };
  }

  function validateName(input) {
    const value = typeof input === "string" ? input.trim() : "";
    return value && Array.from(value).length <= 80
      ? { value }
      : { error: "1〜80文字で入力してください。" };
  }

  function validateTime(value) {
    return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) && value.length === 5
      ? { value }
      : { error: "00:00〜23:59の時刻を入力してください。" };
  }

  function validateMinutes(input) {
    const value = typeof input === "string" && /^\d+$/.test(input.trim()) ? Number(input.trim()) : input;
    return Number.isInteger(value) && value >= 1 && value <= 1440
      ? { value }
      : { error: "1〜1,440の整数を入力してください。" };
  }

  function validateMemo(value) {
    return typeof value === "string" && Array.from(value).length <= 1000
      ? { value }
      : { error: "1,000文字以内で入力してください。" };
  }

  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const isUuid = (value) => typeof value === "string" && value.length === 36 &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const isName = (value) => validateName(value).value === value && typeof value === "string";
  const isTime = (value) => !validateTime(value).error;
  const isMinutes = (value) => typeof value === "number" && !validateMinutes(value).error;
  const isMemo = (value) => !validateMemo(value).error;
  const isTimestamp = (value) => Number.isSafeInteger(value) && Math.abs(value) <= 8.64e15;
  const isElapsed = (value) => Number.isSafeInteger(value) && value >= 0;
  const unique = (values) => new Set(values).size === values.length;

  function isCard(card) {
    return isObject(card) && isUuid(card.id) && isName(card.title) &&
      typeof card.type === "string" && Object.hasOwn(cardTypes, card.type) &&
      isMinutes(card.plannedMinutes) && (card.assigneeId === null || isUuid(card.assigneeId)) &&
      isMemo(card.notes) && isMemo(card.preparationText) &&
      Array.isArray(card.prerequisiteIds) && Array.from(card.prerequisiteIds).every(isUuid) &&
      unique(card.prerequisiteIds);
  }

  function validatePrerequisites(cards) {
    const byId = new Map(cards.map((card) => [card.id, card]));
    const remaining = new Map(cards.map((card) => [card.id, card.prerequisiteIds.length]));
    const dependents = new Map(cards.filter((card) => card.type === "preparation").map((card) => [card.id, []]));
    const ready = [];
    for (const card of cards) {
      if (!card.prerequisiteIds.length) ready.push(card.id);
      for (const id of card.prerequisiteIds) {
        if (!byId.has(id)) return { error: "存在しないカードが指定されています。" };
        if (id === card.id) return { error: "このカード自身は指定できません。" };
        if (!dependents.has(id)) return { error: "種別が「準備」のカードを指定してください。" };
        dependents.get(id).push(card.id);
      }
    }
    // 依存先のないカードから辿り、循環によって辿れないカードを検出する。
    for (let i = 0; i < ready.length; i += 1) {
      for (const id of dependents.get(ready[i]) ?? []) {
        const count = remaining.get(id) - 1;
        remaining.set(id, count);
        if (count === 0) ready.push(id);
      }
    }
    return ready.length === cards.length ? {} : { error: "準備の参照が循環しています。指定を見直してください。" };
  }

  function hasPlanFields(plan) {
    return isObject(plan) && isName(plan.title) && isTime(plan.startTime) && isMinutes(plan.slotMinutes) &&
      Array.isArray(plan.cards) && Array.from(plan.cards).every(isCard) &&
      unique(plan.cards.map((card) => card.id)) && !validatePrerequisites(plan.cards).error;
  }

  function isProject(project) {
    if (!hasPlanFields(project) || !isUuid(project.id) || !Array.isArray(project.people) ||
        !Array.from(project.people).every((person) => isObject(person) && isUuid(person.id) && isName(person.name)) ||
        !unique(project.people.map((person) => person.id)) || !unique(project.people.map((person) => person.name))) {
      return false;
    }
    const peopleIds = new Set(project.people.map((person) => person.id));
    return project.cards.every((card) => card.assigneeId === null || peopleIds.has(card.assigneeId));
  }

  function isSnapshot(snapshot, projectId) {
    return hasPlanFields(snapshot) && snapshot.projectId === projectId && snapshot.cards.length > 0 &&
      snapshot.cards.every((card) => card.assigneeId === null ? card.assigneeName === null : isName(card.assigneeName));
  }

  function areResults(results, snapshot, withMemo) {
    if (!Array.isArray(results) || results.length > snapshot.cards.length) return false;
    return Array.from(results).every((result, index) =>
      isObject(result) && result.cardId === snapshot.cards[index].id &&
      isElapsed(result.elapsedMs) && (!withMemo || isMemo(result.memo)));
  }

  function isRehearsal(record, projectId) {
    return isObject(record) && isUuid(record.id) && isTimestamp(record.completedAt) &&
      isSnapshot(record.snapshot, projectId) && areResults(record.results, record.snapshot, true) &&
      record.results.length === record.snapshot.cards.length;
  }

  function isSession(session, projectId, adoptedPlan) {
    if (!isObject(session) || !isUuid(session.id) || !isSnapshot(session.snapshot, projectId) ||
        !["rehearsal", "day"].includes(session.mode) ||
        !["ready", "running", "paused", "ended"].includes(session.status) ||
        !Number.isInteger(session.currentIndex) || session.currentIndex < 0 ||
        session.currentIndex >= session.snapshot.cards.length || !isElapsed(session.currentElapsedMs)) {
      return false;
    }
    const rehearsal = session.mode === "rehearsal";
    if (!(session.status === "running" ? isTimestamp(session.runningSinceMs) : session.runningSinceMs === null) ||
        !(rehearsal ? isMemo(session.currentMemo) && session.status !== "ended"
          : adoptedPlan !== null && session.adoptedPlanId === adoptedPlan.id) ||
        !areResults(session.results, session.snapshot, rehearsal)) return false;

    const completedCount = session.results.length;
    if (session.status === "ready") {
      return session.currentIndex === 0 && session.currentElapsedMs === 0 && completedCount === 0;
    }
    if (completedCount === session.currentIndex) return true;
    // 最終カードを完了した当日セッションは、現在カードの結果も保持する。
    return session.status === "ended" && completedCount === session.snapshot.cards.length &&
      session.currentIndex === completedCount - 1 && session.results.at(-1).elapsedMs === session.currentElapsedMs;
  }

  function validateSavedState(value) {
    if (!isObject(value) || !Number.isInteger(value.schemaVersion)) {
      return { kind: "corrupt", message: "保存データの形式を確認できません。" };
    }
    if (value.schemaVersion !== schemaVersion) {
      return { kind: "unsupported", message: "保存データの版に対応していません。" };
    }
    if (!isProject(value.project)) {
      return { kind: "corrupt", message: "保存データの企画または進行表が壊れています。" };
    }
    const projectId = value.project.id;
    if (!Array.isArray(value.rehearsals) || !Array.from(value.rehearsals).every((record) => isRehearsal(record, projectId)) ||
        !unique(value.rehearsals.map((record) => record.id)) ||
        (value.selectedRehearsalId !== null && !value.rehearsals.some((record) => record.id === value.selectedRehearsalId))) {
      return { kind: "corrupt", message: "保存データの稽古履歴が壊れています。" };
    }
    const { adoptedPlan, session } = value;
    if (adoptedPlan !== null && (!isObject(adoptedPlan) || !isUuid(adoptedPlan.id) ||
        !isTimestamp(adoptedPlan.adoptedAt) || !isSnapshot(adoptedPlan.snapshot, projectId))) {
      return { kind: "corrupt", message: "保存データの採用版が壊れています。" };
    }
    if (session !== null && !isSession(session, projectId, adoptedPlan)) {
      return { kind: "corrupt", message: "保存データの進行セッションが壊れています。" };
    }
    return { kind: "ok", state: value };
  }

  window.Dandori.model = Object.freeze({
    cardTypes, createId, createInitialState, createCardDefaults,
    validateName, validateTime, validateMinutes, validateMemo, validatePrerequisites, validateSavedState,
  });
})();
