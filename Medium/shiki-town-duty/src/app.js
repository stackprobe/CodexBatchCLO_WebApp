import {
  applyCommand, createSession, DEFAULT_DISPLAY_NAMES, getAlbumModel, getHandoffModel,
  getObservationModel, getPlacementModel, getResultModel,
} from "./session.js";
import { loadSession, saveSession, subscribeToSaveChanges } from "./storage.js";
import { renderAlbum } from "./views/album.js";
import { renderObservation } from "./views/observation.js";
import { renderHandoff, renderPlacement } from "./views/placement.js";
import { renderResult } from "./views/result.js";
import { renderHome, renderSetup } from "./views/setup.js";

const COMMAND_SCREENS = Object.freeze({
  visitPlace: "observation",
  beginPlacement: "observation",
  beginTurn: "handoff",
  confirmPlacement: "placement",
  advanceWeek: "result",
  finishYear: "result",
});
const CONFLICT_MESSAGE = "別のタブで保存が変更されました。ホームから最新の保存を開いてください。";
const WRITE_MESSAGE = "保存できませんでした。ブラウザの保存設定や空き容量を確認し、もう一度お試しください。";

function readError(save) {
  if (save.status !== "unreadable") return "";
  return save.reason === "access" ? "ブラウザの保存データにアクセスできません。"
    : "保存データを読み込めません。新しく始めると既存の保存が置き換わります。";
}

function resumedScreen(session) {
  if (session.phase === "placement") return "handoff";
  if (session.phase === "finished") return "album";
  return session.phase;
}

export function createAppController({ render, notify, restoreOnStart = false }) {
  let save = loadSession();
  let screen = restoreOnStart && save.status === "valid" ? resumedScreen(save.session) : "home";
  let conflict = false;
  let error = readError(save);

  function getModel() {
    const session = save.session;
    switch (screen) {
      case "setup":
        return { displayNames: [...DEFAULT_DISPLAY_NAMES], replacementRequired: save.raw != null };
      case "observation": return getObservationModel(session);
      case "handoff": return getHandoffModel(session);
      case "placement": return getPlacementModel(session);
      case "result": return getResultModel(session);
      case "album":
        return {
          ...getAlbumModel(session),
          returnScreen: session.phase === "finished" ? "home" : session.phase,
        };
      default:
        return {
          saveStatus: save.status,
          conflict,
          savedAt: session?.savedAt ?? null,
          seasonId: session?.currentWeek.seasonId ?? null,
          weekNumber: session?.currentWeek.weekNumber ?? null,
        };
    }
  }

  function draw({ updateObservation = false } = {}) {
    const session = save.session;
    const renderedScreen = screen;
    render(screen, getModel(), {
      ...actions,
      dispatch(command) {
        if (screen !== renderedScreen || save.session !== session) return { ok: false };
        return dispatch({ ...command, sessionId: session?.sessionId, weekId: session?.currentWeek.weekId });
      },
    }, { updateObservation });
    notify(error);
  }

  function report(message) {
    error = message;
    notify(message);
    return { ok: false, message };
  }

  function markConflict() {
    conflict = true;
    screen = "home";
    error = CONFLICT_MESSAGE;
    draw();
    return { ok: false, reason: "conflict", message: error };
  }

  function commit(session) {
    const expectedRaw = save.raw;
    const written = saveSession(session, expectedRaw);
    if (!written.ok) {
      if (written.reason === "conflict" && expectedRaw !== undefined) return markConflict();
      return report(WRITE_MESSAGE);
    }
    save = { status: "valid", raw: written.raw, session: written.session };
    error = "";
    return { ok: true };
  }

  function dispatch(command) {
    if (conflict || COMMAND_SCREENS[command?.type] !== screen) return { ok: false };
    const result = applyCommand(save.session, command);
    if (!result.ok) return report(result.message);

    if (result.session !== save.session) {
      const written = commit(result.session);
      if (!written.ok) return written;
    }
    screen = save.session.phase === "finished" ? "album" : save.session.phase;
    error = "";
    draw({ updateObservation: command.type === "visitPlace" });
    return { ok: true };
  }

  function reload() {
    save = loadSession();
    conflict = false;
    error = readError(save);
  }

  const actions = {
    openSetup() {
      if (screen !== "home" || conflict) return;
      screen = "setup";
      draw();
    },
    start(displayNames, replacementConfirmed = false) {
      if (screen !== "setup" || conflict) return { ok: false };
      const created = createSession(displayNames);
      if (!created.ok) return created;
      if (save.raw === undefined) {
        const available = loadSession();
        if (available.raw === undefined) return report(WRITE_MESSAGE);
        if (available.raw !== null) return markConflict();
        save = available;
      }
      if (save.raw !== null && replacementConfirmed !== true) return { ok: false, replacementRequired: true };
      const written = commit(created.session);
      if (!written.ok) return written;
      screen = "observation";
      draw();
      return { ok: true };
    },
    resume() {
      if (screen !== "home") return;
      reload();
      screen = save.status === "valid" ? resumedScreen(save.session) : "home";
      draw();
    },
    showHome() {
      screen = "home";
      error = conflict ? CONFLICT_MESSAGE : readError(save);
      draw();
    },
    openAlbum() {
      if (conflict || !["observation", "result"].includes(screen)) return;
      screen = "album";
      draw();
    },
    closeAlbum() {
      if (screen !== "album") return;
      screen = save.session.phase === "finished" ? "home" : save.session.phase;
      draw();
    },
  };

  function restore() {
    const latest = loadSession();
    if (latest.raw !== save.raw || conflict) {
      markConflict();
      return;
    }
    save = latest;
    error = readError(save);
    screen = save.status === "valid" ? resumedScreen(save.session) : "home";
    draw();
  }

  const unsubscribe = subscribeToSaveChanges(raw => {
    if (raw !== save.raw) markConflict();
  });
  const onPageShow = event => {
    if (event.persisted) restore();
  };
  globalThis.addEventListener("popstate", restore);
  globalThis.addEventListener("pageshow", onPageShow);
  draw();
  return {
    dispose() {
      unsubscribe();
      globalThis.removeEventListener("popstate", restore);
      globalThis.removeEventListener("pageshow", onPageShow);
    },
  };
}

function mountApp(root, errorRegion) {
  const navigationType = globalThis.performance?.getEntriesByType("navigation")[0]?.type;
  let observationView;
  let observationWeekId;
  let disposePlacement;
  return createAppController({
    restoreOnStart: navigationType === "reload" || navigationType === "back_forward",
    render(screen, model, actions, { updateObservation }) {
      if (updateObservation && screen === "observation" && observationView && observationWeekId === model.weekId) {
        observationView.update(model, actions);
        return;
      }
      observationView?.dispose();
      observationView = undefined;
      disposePlacement?.();
      disposePlacement = undefined;
      switch (screen) {
        case "home": renderHome(root, model, actions); break;
        case "setup": renderSetup(root, model, actions); break;
        case "observation":
          observationView = renderObservation(root, model, actions);
          observationWeekId = model.weekId;
          break;
        case "handoff": renderHandoff(root, model, actions); break;
        case "placement": disposePlacement = renderPlacement(root, model, actions); break;
        case "result": renderResult(root, model, actions); break;
        case "album": renderAlbum(root, model, actions); break;
      }
    },
    notify(message) {
      if (errorRegion.textContent !== message) errorRegion.textContent = message;
    },
  });
}

const screenRoot = globalThis.document?.getElementById("screen");
const errorRegion = globalThis.document?.getElementById("progress-error");
if (screenRoot && errorRegion) mountApp(screenRoot, errorRegion);
