(() => {
  "use strict";

  const { createInitialState, validateMemo } = window.Dandori.model;
  const { loadState, saveState, deleteState, subscribeToExternalChanges } = window.Dandori.storage;
  const { createSession, transitionSession } = window.Dandori.session;
  const screenNames = { editor: "進行表編集", rehearsal: "通し稽古", review: "振り返り", day: "当日表示" };
  const screen = document.querySelector("#screen");
  const notice = document.querySelector("#notice");
  const noticeMessage = document.querySelector("#notice-message");
  const noticeAction = document.querySelector("#notice-action");
  const status = document.querySelector("#status");
  const navigation = [...document.querySelectorAll("[data-screen]")];
  const views = new Map();

  let savedRaw;
  let state = null;
  let currentScreen = "editor";
  let operationsStopped = false;
  let pendingSave = null;
  let disposeView;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function showNotice(message, actionLabel, action) {
    notice.hidden = !message;
    noticeMessage.textContent = message;
    noticeAction.hidden = !action;
    noticeAction.textContent = actionLabel ?? "";
    noticeAction.onclick = action ?? null;
  }

  function sessionScreen(savedState) {
    return savedState?.session?.mode ?? null;
  }

  function canOpen(name, savedState) {
    if (!savedState || !Object.hasOwn(screenNames, name)) return false;
    const active = sessionScreen(savedState);
    if (active) return name === active;
    return name === "editor" || name === "review" || (name === "day" && Boolean(savedState.adoptedPlan));
  }

  function renderNavigation() {
    for (const button of navigation) {
      const name = button.dataset.screen;
      button.disabled = operationsStopped || !(canOpen(name, state) || canLeaveRehearsalFor(name) || canLeaveDayFor(name));
      if (name === currentScreen && state !== null) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
  }

  function metric(label, value) {
    const entry = element("div");
    entry.append(element("dt", label), element("dd", value));
    return entry;
  }

  function renderFoundation(container, viewModel, dispatchAction) {
    const { state: savedState, screen: name, hasSavedState } = viewModel;
    const overview = element("section", undefined, "overview");
    if (!savedState) {
      overview.append(element("h1", "保存データを復元できません"));
      container.append(overview);
      return;
    }

    const plan = savedState.session?.snapshot ??
      (name === "day" ? savedState.adoptedPlan.snapshot : savedState.project);
    overview.append(element("p", screenNames[name], "screen-label"), element("h1", plan.title));
    const metrics = element("dl", undefined, "metrics");
    metrics.append(metric("開始予定", plan.startTime), metric("開催枠", `${plan.slotMinutes} 分`),
      metric("進行カード", `${plan.cards.length} 枚`));
    overview.append(metrics);

    const panel = element("section", undefined, "panel");
    if (name === "editor") {
      panel.append(element("h2", "企画の保存"));
      panel.append(element("p", hasSavedState ? "このブラウザに企画を保存済みです。" : "企画を保存すると次回も同じ内容で開けます。"));
      if (!savedState.adoptedPlan) panel.append(element("p", "進行表を採用すると当日表示を開けます。"));
      if (!hasSavedState) {
        const button = element("button", "初期の企画を保存", "button");
        button.type = "button";
        button.addEventListener("click", () => dispatchAction({ type: "commit", nextState: savedState }));
        panel.append(button);
      }
    } else if (name === "review") {
      panel.append(element("h2", "稽古履歴"),
        element("p", savedState.rehearsals.length
          ? `${savedState.rehearsals.length} 件の完了記録が保存されています。`
          : "完了した稽古はありません。"));
    } else {
      panel.append(element("h2", "進行の状態"), element("p", savedState.session
        ? `保存した進行を復元しました（${savedState.session.currentIndex + 1} 枚目）。`
        : "採用した進行表を読み込みました。"));
    }
    container.append(overview, panel);
  }

  function render({ focus = false } = {}) {
    disposeView?.();
    renderNavigation();
    screen.replaceChildren();
    const viewModel = { state: state && structuredClone(state), screen: currentScreen, hasSavedState: savedRaw != null };
    const view = state && views.get(currentScreen);
    disposeView = (view || renderFoundation)(screen, viewModel, dispatch);
    if (focus) {
      const heading = screen.querySelector("h1");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }
    }
  }

  function reload() {
    window.location.reload();
  }

  function stopForExternalChange() {
    operationsStopped = true;
    pendingSave = null;
    disposeView?.();
    disposeView = undefined;
    screen.inert = true;
    renderNavigation();
    showNotice("別のタブで保存データが更新されました。最新の状態を読み込むには、再読み込みしてください。",
      "再読み込み", reload);
    noticeAction.focus();
  }

  function resetSavedData() {
    if (!window.confirm("このブラウザに保存された企画、稽古履歴、採用版、進行状況を削除して、新しい企画を始めますか？")) return;
    const result = deleteState(savedRaw);
    if (result.kind === "external") {
      stopForExternalChange();
      return;
    }
    if (result.kind !== "ok") {
      showNotice("保存データを削除できませんでした。", "データを削除して新規開始", resetSavedData);
      return;
    }
    initialize();
    status.textContent = "保存データを削除し、新しい企画を開きました。";
    render({ focus: true });
  }

  function initialize() {
    const loaded = loadState();
    savedRaw = loaded.raw;
    state = loaded.kind === "ok" ? loaded.state : loaded.kind === "missing" ? createInitialState() : null;
    currentScreen = sessionScreen(state) ?? "editor";
    operationsStopped = !state;
    screen.inert = false;
    if (loaded.kind === "corrupt" || loaded.kind === "unsupported") {
      showNotice(loaded.message, "データを削除して新規開始", resetSavedData);
    } else if (loaded.kind === "unavailable") {
      showNotice(loaded.message, "再読み込み", reload);
    } else {
      showNotice("");
    }
    render();
  }

  function commit(nextState, requestedScreen, feedback) {
    const name = requestedScreen ?? sessionScreen(nextState) ??
      (canOpen(currentScreen, nextState) ? currentScreen : "editor");
    if (!canOpen(name, nextState)) return false;
    const fromNotice = document.activeElement === noticeAction;
    const result = saveState(nextState, savedRaw);
    if (result.kind === "external") {
      stopForExternalChange();
      return false;
    }
    if (result.kind === "invalid") {
      pendingSave = null;
      showNotice(`保存できませんでした。 ${result.message}`);
      return false;
    }
    if (result.kind !== "ok") {
      pendingSave = { nextState, requestedScreen, feedback };
      showNotice("保存できませんでした。入力を保持しています。", "保存を再試行",
        () => dispatch({ type: "retrySave" }));
      return false;
    }
    const shouldFocus = currentScreen !== name || fromNotice || savedRaw === null;
    savedRaw = result.raw;
    state = nextState;
    currentScreen = name;
    pendingSave = null;
    showNotice("");
    if (feedback?.keepView) {
      if (fromNotice) document.getElementById(feedback.focusId)?.focus();
      return true;
    }
    render({ focus: shouldFocus && !feedback?.focusId });
    if (feedback?.focusId) document.getElementById(feedback.focusId)?.focus();
    status.textContent = feedback?.message ?? "保存しました。";
    return true;
  }

  function canLeaveRehearsalFor(name) {
    return state?.session?.mode === "rehearsal" && canOpen(name, { ...state, session: null });
  }

  function leaveRehearsal(name) {
    if (!canLeaveRehearsalFor(name) ||
        !window.confirm("通し稽古を中止しますか？ この回の計測とメモは破棄されます。")) return false;
    const feedback = { message: "通し稽古を中止しました。" };
    if (name === "day") return openDay(feedback);
    return commit({ ...state, session: null }, name, feedback);
  }

  function newDaySession() {
    const { id, snapshot } = state.adoptedPlan;
    return createSession("day", structuredClone(snapshot), { adoptedPlanId: id });
  }

  function openDay(feedback) {
    return commit({ ...state, session: newDaySession() }, "day", feedback);
  }

  function canLeaveDayFor(name) {
    return name === "editor" && state?.session?.mode === "day";
  }

  function confirmDayEnd() {
    return window.confirm("当日の進行を終了しますか？");
  }

  function leaveDay() {
    const active = ["running", "paused"].includes(state.session.status);
    if (active && !confirmDayEnd()) return false;
    return commit({ ...state, session: null }, "editor",
      { message: active ? "当日の進行を終了しました。" : "進行表編集に戻りました。" });
  }

  function changeDay(control) {
    const session = state.session;
    if (session?.mode !== "day") return false;
    if (control === "reset") {
      if (session.status !== "ended") return false;
      return openDay({ focusId: "day-timer-control", message: "開始前の状態に戻しました。" });
    }
    if (control === "end" && (!["running", "paused"].includes(session.status) || !confirmDayEnd())) return false;
    const next = transitionSession(session, control, Date.now());
    if (!next) return false;
    const focusId = control === "next" || next.status === "ended" ? "day-title" : "day-timer-control";
    const message = next.status === "ended" ? "当日の進行を終了しました。" : "当日の進行を保存しました。";
    return commit({ ...state, session: next }, "day", { focusId, message });
  }

  function changeRehearsal(control, memo) {
    const session = state.session;
    if (session?.mode !== "rehearsal" || validateMemo(memo).error) return false;
    if (control === "memo") {
      return commit({ ...state, session: { ...session, currentMemo: memo } }, "rehearsal",
        { keepView: true, focusId: "rehearsal-memo" });
    }

    const nowMs = Date.now();
    const next = transitionSession({ ...session, currentMemo: memo }, control, nowMs);
    if (!next) return false;
    if (control === "finish") {
      const record = { id: next.id, snapshot: next.snapshot, completedAt: nowMs, results: next.results };
      return commit({
        ...state,
        rehearsals: [...state.rehearsals, record],
        selectedRehearsalId: record.id,
        session: null,
      }, "review", { message: "稽古を完了しました。" });
    }
    return commit({ ...state, session: next }, "rehearsal",
      { focusId: control === "next" ? "rehearsal-card-title" : "rehearsal-timer-control" });
  }

  function dispatch(action) {
    if (operationsStopped) return false;
    switch (action.type) {
      case "navigate":
        if (canLeaveRehearsalFor(action.screen)) return leaveRehearsal(action.screen);
        if (canLeaveDayFor(action.screen)) return leaveDay();
        if (!canOpen(action.screen, state)) return false;
        if (currentScreen === "editor" && action.screen !== "editor" && screen.querySelector("form") &&
            !window.confirm("編集中の入力を破棄して、画面を切り替えますか？")) return false;
        if (action.screen === "day" && !state.session) return openDay();
        if (currentScreen !== action.screen) {
          pendingSave = null;
          showNotice("");
          currentScreen = action.screen;
          render({ focus: true });
        }
        return true;
      case "rehearsal":
        return changeRehearsal(action.control, action.memo);
      case "day":
        return changeDay(action.control);
      case "commit":
        return commit(structuredClone(action.nextState), action.screen, action.feedback);
      case "retrySave":
        return pendingSave ? commit(pendingSave.nextState, pendingSave.requestedScreen, pendingSave.feedback) : false;
      case "dismissSave":
        pendingSave = null;
        showNotice("");
        return true;
      default:
        return false;
    }
  }

  function registerView(name, view) {
    if (!Object.hasOwn(screenNames, name) || typeof view !== "function") return false;
    views.set(name, view);
    if (name === currentScreen && state && !operationsStopped && !pendingSave) render();
    return true;
  }

  for (const button of navigation) {
    button.addEventListener("click", () => dispatch({ type: "navigate", screen: button.dataset.screen }));
  }
  screen.addEventListener("input", () => {
    if (pendingSave) dispatch({ type: "dismissSave" });
  }, { capture: true });
  subscribeToExternalChanges(stopForExternalChange);
  window.Dandori.app = Object.freeze({ dispatch, registerView });
  initialize();
})();
