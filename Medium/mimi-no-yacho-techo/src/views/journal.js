import { getBird } from "../catalog-data.js";
import { setSlots } from "../compare-state.js";
import { getObservation, getObservationAudio, listObservations } from "../storage.js";
import { checkStoredAudio, createAudioPlayer } from "./journal-audio.js";
import { createJournalForm } from "./journal-form.js";
import { createNotesList } from "./notes.js";
import { button, element } from "./ui.js";

function action(label, hash, className = "button button-secondary") {
  const link = element("a", className, label);
  link.href = hash;
  return link;
}

function heading(title) {
  const root = element("div", "page-heading");
  root.append(element("h1", "", title));
  return root;
}

function statusLine() {
  const status = element("p", "note-status");
  status.setAttribute("role", "status");
  return status;
}

function detailHash(id) {
  return `#/journal/${encodeURIComponent(id)}`;
}

function observationTime(observation) {
  const time = element("time", "", new Date(observation.observedAt).toLocaleString("ja-JP", {
    dateStyle: "medium", timeStyle: "short",
  }));
  time.dateTime = observation.observedAt;
  return time;
}

function candidateStatus(observation) {
  return observation.candidateBirdIds.length ? "候補あり" : "未判定";
}

function candidateNames(observation) {
  return observation.candidateBirdIds.map((id) => getBird(id)?.nameJa ?? "図鑑にない候補").join("、");
}

function emptyState(message, control, error = false) {
  const root = element("div", "empty-state");
  const status = statusLine();
  status.dataset.error = String(error);
  status.textContent = message;
  root.append(status, control);
  return root;
}

function mountList(container) {
  const title = heading("観察手帖");
  title.append(element("p", "", "観察や音声は、この端末のブラウザのこのサイトに保存されます。サイトデータを消去すると記録も消えます。"));
  const add = action("観察を追加", "#/journal/new", "button");
  const content = element("div");
  container.replaceChildren(title, content);
  let disposed = false;

  async function load() {
    const status = statusLine();
    status.textContent = "観察を読み込み中です。";
    content.replaceChildren(status);
    try {
      const observations = await listObservations();
      if (disposed) return;
      if (!observations.length) {
        content.replaceChildren(emptyState("まだ観察がありません。", add));
        return;
      }
      const list = element("ul", "journal-list");
      for (const observation of observations) {
        const row = element("li", "journal-panel");
        const rowTitle = element("h2");
        const link = element("a");
        link.href = detailHash(observation.observationId);
        link.append(observationTime(observation));
        rowTitle.append(link);
        const candidates = candidateNames(observation);
        row.append(rowTitle, element("p", "journal-state", candidateStatus(observation)));
        if (observation.location) row.append(element("p", "note-body", observation.location));
        if (candidates) row.append(element("p", "note-body", candidates));
        list.append(row);
      }
      const toolbar = element("div", "journal-toolbar");
      toolbar.append(add);
      content.replaceChildren(toolbar, list);
    } catch {
      if (disposed) return;
      const retry = button("観察一覧を再読み込み");
      retry.addEventListener("click", load);
      content.replaceChildren(emptyState("観察一覧を読み込めませんでした。", retry, true));
    }
  }
  load();
  return { dispose() { disposed = true; } };
}

function mountDetail(content, observation, context, navigate, signal) {
  const fields = element("dl", "journal-details");
  const status = statusLine();
  if (context?.saved) status.textContent = "観察を保存しました。";
  const overview = element("section", "journal-panel");
  overview.append(element("h2", "", "観察内容"), fields);
  function fact(label, value) {
    const item = element("dd", "note-body", typeof value === "string" ? value : undefined);
    if (typeof value !== "string") item.append(value);
    fields.append(element("dt", "", label), item);
  }
  fact("観察日時", observationTime(observation));
  fact("場所のメモ", observation.location || "記録なし");
  fact("候補の鳥", candidateNames(observation) || "未判定");
  fact("聞き取った特徴", observation.features || "記録なし");

  const hash = detailHash(observation.observationId);
  const actions = element("div", "journal-toolbar");
  const compare = button("聞き比べを開く", "button");
  compare.addEventListener("click", () => {
    setSlots({ a: { kind: "observation", id: observation.observationId }, b: null });
    navigate("#/compare", { observationId: observation.observationId });
  });
  actions.append(action("観察を編集", `${hash}/edit`), compare);

  const audio = element("section", "journal-panel");
  const audioStatus = statusLine();
  const player = createAudioPlayer();
  const retry = button("観察音声を再読み込み");
  retry.addEventListener("click", loadAudio);
  audio.append(element("h2", "", "観察音声"), audioStatus, retry, player.root);

  async function loadAudio() {
    player.setAudio();
    retry.hidden = true;
    delete audioStatus.dataset.error;
    audioStatus.textContent = "観察音声を読み込み中です。";
    try {
      const stored = await getObservationAudio(observation.observationId);
      if (signal.aborted) return;
      const duration = await checkStoredAudio(stored?.blob, signal);
      if (signal.aborted) return;
      const label = stored.originalFileName || "マイク録音";
      audioStatus.textContent = `${label}（${Number(duration.toFixed(2))}秒）`;
      player.setAudio(stored.blob);
    } catch {
      if (signal.aborted) return;
      audioStatus.textContent = "観察音声を読み込めませんでした。";
      audioStatus.dataset.error = "true";
      retry.hidden = false;
    }
  }

  const notes = element("section", "journal-panel");
  const notesContent = element("div");
  const notesList = createNotesList(notesContent);
  notes.append(element("h2", "", "関連する聞き分けメモ"), notesContent);
  content.replaceChildren(status, element("p", "journal-state", candidateStatus(observation)), actions, audio, overview, notes);
  notesList.load({ observationId: observation.observationId });
  loadAudio();
  return () => {
    player.stop();
    notesList.load(null);
  };
}

export function mount(container, route, context, navigate) {
  if (route.view === "journal") return mountList(container);
  const creating = route.view === "journal-new";
  const editing = route.view === "journal-edit";
  const title = heading(creating ? "観察を追加" : editing ? "観察を編集" : "観察の詳細");
  title.append(action("手帖一覧へ", "#/journal", "journal-back"));
  const content = element("div", "journal-content");
  container.replaceChildren(title, content);

  if (creating) {
    const form = createJournalForm({ context, navigate });
    content.append(form.root);
    return form;
  }

  const lifetime = new AbortController();
  let form;
  let disposeDetail;
  async function load() {
    const status = statusLine();
    status.textContent = "観察を読み込み中です。";
    content.replaceChildren(status);
    try {
      const observation = await getObservation(route.observationId);
      if (lifetime.signal.aborted) return;
      if (!observation) {
        content.replaceChildren(emptyState("指定の観察が見つかりませんでした。", action("手帖一覧へ", "#/journal")));
        return;
      }
      if (editing) {
        form = createJournalForm({ observation, context, navigate, detailHash: detailHash(route.observationId) });
        content.replaceChildren(form.root);
      } else {
        disposeDetail = mountDetail(content, observation, context, navigate, lifetime.signal);
      }
    } catch {
      if (lifetime.signal.aborted) return;
      const retry = button("観察を再読み込み");
      retry.addEventListener("click", load);
      content.replaceChildren(emptyState("観察を読み込めませんでした。", retry, true));
    }
  }
  load();
  return {
    canLeave: () => form?.canLeave(),
    dispose() {
      lifetime.abort();
      form?.dispose();
      disposeDetail?.();
    },
  };
}
