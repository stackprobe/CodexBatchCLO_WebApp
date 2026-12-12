import { loadContent } from "./content.js";
import { updateDraft } from "./domain/draft.js";
import { isViable } from "./domain/feasibility.js";
import { createInitialRecord, PHASES } from "./domain/model.js";
import { updatePublication } from "./domain/publication.js";
import { commitRecord, initializeRecord, loadRecord } from "./storage.js";
import { renderDesk, renderQuestions, renderShelf } from "./views/editing.js";
import { renderHistory, renderProgress } from "./views/publication.js";
import { linkButton } from "./views/shared.js";

const page = document.querySelector("#page");
const navigation = document.querySelector(".navigation");
const navButtons = [...navigation.querySelectorAll("button")];
const issueLabel = document.querySelector("#issue-label");
const saveStatus = document.querySelector("#save-status");
const notice = document.querySelector("#notice");
const noticeText = document.querySelector("#notice-text");
const retryButton = document.querySelector("#retry");

const EMPTY_FILTERS = Object.freeze({ location: "", decade: "", type: "", topic: "" });
const EDITING_PAGES = ["questions", "shelf", "desk"];
const DRAFT_ACTIONS = ["select-request", "add-candidate", "remove-candidate", "clear-slot"];

let content;
let record;
let currentPage;
let filters = { ...EMPTY_FILTERS };
let filtersOpen = true;
let busy = false;
let retry;
let failedReview;
let selectedRuleId;
let recoveredPublications = [];

function startPage() {
  if (record.progress.phase !== PHASES.EDITING) return "progress";
  return record.draft.requestId || record.draft.candidateIds.length ? "desk" : "questions";
}

function historyReturnLabel() {
  if (!record) return "読み込みエラーに戻る";
  switch (record.progress.phase) {
    case PHASES.CHOOSING_RULE: return "ルール選択に戻る";
    case PHASES.COMPLETED: return "完走画面に戻る";
    default: return startPage() === "desk" ? "編集台に戻る" : "問いの一覧に戻る";
  }
}

function setSaveStatus(message, state = "") {
  saveStatus.textContent = message;
  saveStatus.dataset.state = state;
}

function setNotice(message = "", retryOperation) {
  retry = retryOperation;
  notice.hidden = !message;
  retryButton.hidden = !retryOperation;
  noticeText.textContent = message;
}

function setBusy(value) {
  busy = value;
  page.inert = value;
  navigation.inert = value;
  retryButton.disabled = value;
}

function resetIssueState() {
  filters = { ...EMPTY_FILTERS };
  filtersOpen = true;
  failedReview = undefined;
  selectedRuleId = undefined;
}

function showLoadError(message, publications = []) {
  record = undefined;
  recoveredPublications = publications;
  currentPage = "error";
  setSaveStatus("読み込みエラー", "error");
  setNotice(message, start);
  render("retry");
}

function render(focusId) {
  const editing = record?.progress.phase === PHASES.EDITING;
  for (const button of navButtons) {
    const name = button.dataset.page;
    button.disabled = name === "history" ? !record && !recoveredPublications.length : !editing;
    if (name === currentPage) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }

  if (!record) {
    issueLabel.textContent = "編集室を開けませんでした";
    page.innerHTML = currentPage === "history"
      ? renderHistory(recoveredPublications, historyReturnLabel())
      : `<div class="page-heading">
          <h1 id="page-title" tabindex="-1">読み込みエラー</h1>
          ${recoveredPublications.length ? linkButton("history", "刊行履歴を読む") : ""}
        </div>`;
  } else {
    const { phase, issueNumber } = record.progress;
    issueLabel.textContent = phase === PHASES.COMPLETED ? "全5号 完走" : `第${issueNumber}号`;
    switch (currentPage) {
      case "questions":
        page.innerHTML = renderQuestions(content, record);
        break;
      case "shelf":
        page.innerHTML = renderShelf(content, record, filters, filtersOpen);
        break;
      case "desk":
        page.innerHTML = renderDesk(content, record, failedReview);
        break;
      case "history":
        page.innerHTML = renderHistory(record.publications, historyReturnLabel());
        break;
      case "progress":
        page.innerHTML = renderProgress(content, record, selectedRuleId);
    }
  }

  if (focusId) (document.getElementById(focusId) ?? page.querySelector("h1")).focus();
}

function rememberFiltersOpen() {
  const panel = page.querySelector(".filters");
  if (panel) filtersOpen = panel.open;
}

function showPage(name) {
  if (!record) {
    if (!recoveredPublications.length || (name !== "history" && name !== "resume")) return;
    currentPage = name === "history" ? "history" : "error";
    render(currentPage === "history" ? "page-title" : "retry");
    return;
  }
  if (name === "resume") name = startPage();
  const allowedPages = record.progress.phase === PHASES.EDITING ? EDITING_PAGES : ["progress"];
  if (name !== "history" && !allowedPages.includes(name)) return;
  rememberFiltersOpen();
  currentPage = name;
  if (!retry) setNotice();
  render("page-title");
}

async function start() {
  if (busy) return;
  setBusy(true);
  setNotice();
  issueLabel.textContent = "読み込み中";
  setSaveStatus("保存データを確認中…");

  try {
    content = loadContent();
    if (!isViable(content, 1, [])) throw new Error("Invalid initial rule set");
  } catch {
    content = undefined;
    const result = await loadRecord(null);
    setBusy(false);
    const message = "資料・問い・編集ルールを読み込めませんでした。";
    showLoadError(result.status === "error" ? `${message} ${result.message}` : message, result.publications);
    return;
  }

  let result = await loadRecord(content);
  if (result.status === "missing") result = await initializeRecord(createInitialRecord(), content);
  setBusy(false);
  if (result.status === "error") {
    showLoadError(result.message, result.publications);
    return;
  }

  record = result.record;
  recoveredPublications = [];
  resetIssueState();
  currentPage = startPage();
  setSaveStatus("保存済み", "saved");
  render("page-title");
}

async function saveRecord(nextRecord) {
  setBusy(true);
  setNotice();
  setSaveStatus("保存中…", "pending");
  const previous = record.progress;
  const result = await commitRecord(record.revision, nextRecord, content);
  setBusy(false);
  if (result.status === "committed" || result.status === "conflict") {
    record = result.record;
  }
  if (result.status === "conflict") {
    failedReview = undefined;
    selectedRuleId = undefined;
    rememberFiltersOpen();
    const { phase, runId, issueNumber } = record.progress;
    if (phase !== previous.phase || runId !== previous.runId || issueNumber !== previous.issueNumber) {
      resetIssueState();
      currentPage = startPage();
    }
    setSaveStatus("保存済み・先行更新あり", "saved");
    setNotice("別のタブの先行更新を反映しました。現在の状態を確認して操作し直してください。");
    render("page-title");
  }
  if (result.status === "error" && ["invalid-record", "unsupported-version"].includes(result.code)) {
    showLoadError(result.message, result.publications);
  }
  return result;
}

async function runDraftAction(action, focusId) {
  if (busy || !record) return;
  const update = updateDraft(record, action, content);
  if (update.status === "rejected") {
    setNotice(update.message);
    return;
  }
  if (update.status === "unchanged") {
    if (action.type === "select-request") showPage("desk");
    return;
  }

  const result = await saveRecord(update.record);
  if (result.status === "error") {
    if (!record) return;
    setSaveStatus("保存できませんでした", "error");
    setNotice(`${result.message} 最後に保存した状態を表示しています。`, () => runDraftAction(action, focusId));
    retryButton.focus();
    return;
  }
  if (result.status !== "committed") return;

  failedReview = undefined;
  setSaveStatus("自動保存済み", "saved");
  if (action.type === "select-request") {
    showPage("desk");
  } else {
    rememberFiltersOpen();
    render(focusId);
  }
}

async function runPublicationAction(action) {
  if (busy || !record) return;
  const update = updatePublication(record, action, content);
  if (update.status === "rejected") {
    setNotice(update.message);
    return;
  }
  if (update.status === "failed-review") {
    setNotice();
    failedReview = update.review;
    currentPage = "desk";
    render("review-results-title");
    return;
  }

  const result = await saveRecord(update.record);
  if (result.status === "error") {
    if (!record) return;
    setSaveStatus("保存できませんでした", "error");
    setNotice(`${result.message} 最後に保存した状態を表示しています。`, () => runPublicationAction(action));
    retryButton.focus();
    return;
  }
  if (result.status !== "committed") return;

  resetIssueState();
  setSaveStatus("保存済み", "saved");
  showPage("resume");
}

document.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button || button.disabled || busy) return;
  const { action, page: destination, requestId, cardId, slotId, topicId } = button.dataset;

  if (action === "retry") {
    retry?.();
  } else if (action === "navigate") {
    showPage(destination);
  } else if (!record) {
    return;
  } else if (action === "find-topic") {
    if (!Object.hasOwn(content.topicsById, topicId)) return;
    filters = { ...EMPTY_FILTERS, topic: topicId };
    filtersOpen = true;
    showPage("shelf");
  } else if (action === "reset-filters") {
    filters = { ...EMPTY_FILTERS };
    rememberFiltersOpen();
    render(button.id || "shelf-results");
  } else if (action === "submit-review" || action === "restart-run") {
    runPublicationAction({ type: action });
  } else if (DRAFT_ACTIONS.includes(action)) {
    const focusId = action === "clear-slot" ? `slot-${slotId}` : button.id || "candidates";
    runDraftAction({ type: action, requestId, cardId, slotId }, focusId);
  }
});

page.addEventListener("change", (event) => {
  if (busy || !record) return;
  const target = event.target;
  if (target.matches('#rule-selection input[name="ruleId"]')) {
    if (!record.progress.pendingRuleIds.includes(target.value)) return;
    if (retry && selectedRuleId !== target.value) setNotice();
    selectedRuleId = target.value;
    document.getElementById("confirm-rule").disabled = false;
    return;
  }
  const { filter } = target.dataset;
  if (currentPage !== "shelf" || !Object.hasOwn(EMPTY_FILTERS, filter)) return;
  filters = { ...filters, [filter]: event.target.value };
  rememberFiltersOpen();
  render(event.target.id);
});

page.addEventListener("submit", (event) => {
  const form = event.target;
  if (form.id === "rule-selection") {
    event.preventDefault();
    runPublicationAction({ type: "confirm-rule", ruleId: selectedRuleId });
    return;
  }
  if (!form.matches(".placement")) return;
  event.preventDefault();
  const slotId = form.elements.slotId.value;
  runDraftAction({ type: "place-card", cardId: form.dataset.cardId, slotId }, `slot-${slotId}`);
});

start();
