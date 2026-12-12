(() => {
  "use strict";

  const { createId } = window.Dandori.model;

  function createSession(mode, snapshot, { adoptedPlanId } = {}) {
    return {
      id: createId(),
      mode,
      snapshot,
      status: "ready",
      currentIndex: 0,
      currentElapsedMs: 0,
      runningSinceMs: null,
      results: [],
      ...(mode === "rehearsal" ? { currentMemo: "" } : { adoptedPlanId }),
    };
  }

  function getElapsedMs(session, nowMs) {
    return session.currentElapsedMs + (session.status === "running"
      ? Math.max(0, nowMs - session.runningSinceMs)
      : 0);
  }

  function transitionSession(session, action, nowMs) {
    const { status, currentIndex, snapshot } = session;
    if ((action === "start" && status === "ready") || (action === "resume" && status === "paused")) {
      return { ...session, status: "running", runningSinceMs: nowMs };
    }
    if (status !== "running" && status !== "paused") return null;
    const elapsedMs = getElapsedMs(session, nowMs);
    if (action === "pause" && status === "running") {
      return { ...session, status: "paused", currentElapsedMs: elapsedMs, runningSinceMs: null };
    }
    if (action === "end" && session.mode === "day") {
      return { ...session, status: "ended", currentElapsedMs: elapsedMs, runningSinceMs: null };
    }

    const last = currentIndex === snapshot.cards.length - 1;
    if (!((action === "next" && !last) || (action === "finish" && last))) return null;
    const result = { cardId: snapshot.cards[currentIndex].id, elapsedMs };
    if (session.mode === "rehearsal") result.memo = session.currentMemo;
    const results = [...session.results, result];
    if (last) {
      return { ...session, status: "ended", currentElapsedMs: elapsedMs, runningSinceMs: null, results };
    }
    return {
      ...session,
      currentIndex: currentIndex + 1,
      currentElapsedMs: 0,
      runningSinceMs: status === "running" ? nowMs : null,
      results,
      ...(session.mode === "rehearsal" ? { currentMemo: "" } : {}),
    };
  }

  function formatDuration(seconds) {
    return `${Math.floor(seconds / 60)}分${String(seconds % 60).padStart(2, "0")}秒`;
  }

  function getDayRemainingMs(session, nowMs) {
    const { snapshot, currentIndex, results } = session;
    const elapsedMs = getElapsedMs(session, nowMs);
    // 最終カードの完了後も現在カードの経過は一度だけ加算する。
    const previousMs = results.slice(0, currentIndex).reduce((total, result) => total + result.elapsedMs, 0);
    return {
      cardMs: snapshot.cards[currentIndex].plannedMinutes * 60_000 - elapsedMs,
      slotMs: snapshot.slotMinutes * 60_000 - previousMs - elapsedMs,
    };
  }

  function formatRemainingTime(remainingMs) {
    const seconds = Math.ceil(Math.abs(remainingMs) / 1000);
    return remainingMs < 0
      ? `超過 ${Math.floor(seconds / 60)}分${seconds % 60}秒`
      : formatDuration(seconds);
  }

  function formatDifference(seconds) {
    if (seconds === 0) return "±0分00秒（予定どおり）";
    const sign = seconds > 0 ? "+" : "-";
    const label = seconds > 0 ? "超過" : "短縮";
    return `${sign}${formatDuration(Math.abs(seconds))}（${label}）`;
  }

  function getRehearsalComparison(record) {
    const totals = { plannedSeconds: 0, elapsedSeconds: 0, differenceSeconds: 0 };
    const rows = record.snapshot.cards.map((card, index) => {
      const { memo, elapsedMs } = record.results[index];
      const plannedSeconds = card.plannedMinutes * 60;
      const elapsedSeconds = Math.round(elapsedMs / 1000);
      const differenceSeconds = elapsedSeconds - plannedSeconds;
      totals.plannedSeconds += plannedSeconds;
      totals.elapsedSeconds += elapsedSeconds;
      totals.differenceSeconds += differenceSeconds;
      return { card, memo, plannedSeconds, elapsedSeconds, differenceSeconds };
    });
    return { rows, totals };
  }

  function getRehearsalHistory(state) {
    const records = [...state.rehearsals].reverse().sort((a, b) => b.completedAt - a.completedAt);
    return { records, selected: records.find(({ id }) => id === state.selectedRehearsalId) ?? records[0] };
  }

  const dateFormat = new Intl.DateTimeFormat("ja-JP", {
    year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
  });

  function formatRehearsalLabel(record) {
    return `${dateFormat.format(record.completedAt)} 完了 — ${record.snapshot.title}`;
  }

  window.Dandori.session = Object.freeze({
    createSession, getElapsedMs, transitionSession, formatDuration, formatDifference,
    getRehearsalComparison, getRehearsalHistory, formatRehearsalLabel, getDayRemainingMs, formatRemainingTime,
  });
})();
