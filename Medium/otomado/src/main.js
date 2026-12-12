import { createAudioService } from "./audio.js";
import { describeStorageError, openDb } from "./db.js";
import { initialSelection, views } from "./model.js";
import { renderCardForm, renderCards } from "./screens/cards.js";
import { renderExplorer } from "./screens/explorer.js";
import { renderRecordings } from "./screens/recordings.js";
import { renderWalks } from "./screens/walks.js";
import { createWorkState } from "./work-state.js";

const waitingMessages = {
  recordings: "録音の取り込み機能は準備中です。",
  explorer: "波形の表示と区間の調整機能は準備中です。",
  cards: "音のカードの作成と編集機能は準備中です。",
  walks: "散歩の作成と編集機能は準備中です。",
};

export function createApp({ screens = {}, audio = null } = {}) {
  const screen = document.querySelector("#screen");
  const status = document.querySelector("#app-status");
  const errorBox = document.querySelector("#app-error");
  const retry = document.querySelector("#retry-storage");
  const nav = [...document.querySelectorAll(".app-nav [data-view]")];
  const renderers = new Map();
  let db;
  let workState;
  let cleanup;
  let renderVersion = 0;
  let starting = false;
  let storageNotice = "";
  let screenError = "";

  function updateNotice() {
    errorBox.textContent = [storageNotice, screenError].filter(Boolean).join(" ");
  }

  function showStorageError(message, error, label = "保存を再試行") {
    storageNotice = `${message} ${describeStorageError(error)}`;
    retry.textContent = label;
    retry.hidden = false;
    updateNotice();
  }

  function clearStorageError() {
    storageNotice = "";
    retry.hidden = true;
    updateNotice();
  }

  function notify(message = "", { error = false } = {}) {
    status.textContent = error ? "" : message;
    screenError = error ? message : "";
    updateNotice();
  }

  function registerScreen(view, render) {
    if (!Object.hasOwn(views, view) || typeof render !== "function") {
      throw new TypeError("Invalid screen registration");
    }
    renderers.set(view, render);
  }
  for (const [view, render] of Object.entries(screens)) registerScreen(view, render);

  async function refresh({ focus = false } = {}) {
    const version = ++renderVersion;
    const state = workState.read();
    const { view } = state;
    const current = view === "explorer" ? state.explorerOrigin?.view ?? "recordings" : view;
    for (const button of nav) {
      if (button.dataset.view === current) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    document.title = `${views[view]} | 音窓`;
    cleanup?.();
    cleanup = undefined;
    const heading = document.createElement("h1");
    heading.id = "screen-title";
    heading.textContent = views[view];
    const content = document.createElement("div");
    screen.setAttribute("aria-busy", "true");
    screen.replaceChildren(heading, content);
    const render = renderers.get(view);
    try {
      if (render) {
        const dispose = await render(content, {
          db, workState, audio, navigate, refresh, backFromExplorer, notify,
        });
        if (version !== renderVersion) {
          dispose?.();
          return;
        }
        cleanup = dispose;
      } else {
        const message = document.createElement("p");
        message.className = "panel muted";
        message.textContent = waitingMessages[view];
        content.append(message);
      }
    } catch {
      if (version === renderVersion) notify("画面を読み込めませんでした。画面を選び直してください。", { error: true });
    } finally {
      if (version === renderVersion) {
        screen.setAttribute("aria-busy", "false");
        if (focus) (content.querySelector("[data-screen-focus]") ?? screen).focus();
      }
    }
  }

  async function saveCurrentState() {
    if (!workState) return;
    try {
      await workState.flush();
      clearStorageError();
    } catch (error) {
      showStorageError("作業状態を保存できませんでした。", error);
    }
  }

  async function navigate(view, selection = {}, options = {}) {
    if (!Object.hasOwn(views, view)) throw new RangeError("Unknown screen");
    audio?.stop();
    const before = workState.read();
    const explorerOrigin = view === "explorer"
      ? options.explorerOrigin ?? (before.view === "explorer" ? before.explorerOrigin
        : { view: before.view, selection: before.selection })
      : null;
    notify();
    workState.update({
      view,
      selection: { ...initialSelection(), ...selection },
      explorerOrigin,
      cardPicker: view === "cards" ? options.cardPicker ?? null : null,
    });
    const saved = saveCurrentState();
    await refresh({ focus: true });
    await saved;
  }

  function backFromExplorer() {
    const origin = workState.read().explorerOrigin;
    return navigate(origin?.view ?? "recordings", origin?.selection);
  }

  async function start() {
    if (starting || workState) return;
    starting = true;
    retry.disabled = true;
    try {
      db = await openDb({
        onVersionChange: () => {
          showStorageError("保存データの形式が更新されました。ページを開き直してください。", new DOMException("", "InvalidStateError"));
          retry.hidden = true;
        },
      });
      const service = createWorkState(db, {
        onSaveError: (error) => showStorageError("作業状態を自動保存できませんでした。", error),
        onSaveSuccess: clearStorageError,
      });
      await service.restore();
      workState = service;
      clearStorageError();
      for (const button of nav) button.disabled = false;
      await refresh();
    } catch (error) {
      db?.close();
      db = undefined;
      const message = screen.querySelector("p");
      if (message) message.textContent = "保存データを確認できませんでした。";
      screen.setAttribute("aria-busy", "false");
      showStorageError("保存機能を開始できませんでした。", error, "保存機能を再接続");
    } finally {
      starting = false;
      retry.disabled = false;
    }
  }

  for (const button of nav) {
    button.addEventListener("click", () => {
      const { view, cardPicker } = workState.read();
      if (button.dataset.view === view && !cardPicker) return;
      navigate(button.dataset.view);
    });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") saveCurrentState();
  });
  window.addEventListener("pagehide", () => {
    audio?.stop();
    saveCurrentState();
  });
  retry.addEventListener("click", async () => {
    if (!workState) {
      await start();
      return;
    }
    retry.disabled = true;
    await saveCurrentState();
    retry.disabled = false;
  });

  return { start, registerScreen, navigate, refresh };
}

if (typeof document !== "undefined") {
  createApp({
    screens: {
      recordings: renderRecordings,
      explorer: (container, context) => renderExplorer(container, context, renderCardForm),
      cards: renderCards,
      walks: renderWalks,
    },
    audio: createAudioService(),
  }).start();
}
