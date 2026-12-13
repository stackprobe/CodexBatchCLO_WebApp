"use strict";

const storageKey = "appliance-care-cards-v1";
const byId = (id) => document.getElementById(id);
const views = ["list", "form", "detail"];
const form = byId("card-form");
const search = byId("search");
const storageError = byId("storage-error");
let cards = [];
let selectedId = null;
let editing = false;
let loaded = false;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showStorageError(message) {
  storageError.hidden = false;
  storageError.textContent = message;
  storageError.scrollIntoView({ block: "nearest" });
}

function isStoredCard(card) {
  return card !== null && typeof card === "object" &&
    ["id", "model", "task", "notes", "pages"].every((name) => typeof card[name] === "string") &&
    Array.isArray(card.steps) && card.steps.length > 0 &&
    card.steps.every((step) => typeof step === "string") &&
    Array.isArray(card.checked) && card.checked.length === card.steps.length &&
    card.checked.every((checked) => typeof checked === "boolean") &&
    typeof card.complete === "boolean" &&
    Array.isArray(card.history) && card.history.every((date) => typeof date === "string");
}

function loadCards() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (!Array.isArray(value) || !value.every(isStoredCard)) throw new Error("Invalid stored cards");
    cards = value;
    loaded = true;
  } catch {
    showStorageError("カードを読み込めませんでした。ブラウザの保存設定を確認してください。");
  }
}

function saveCards(nextCards) {
  if (!loaded) {
    showStorageError("保存データを読み込めなかったため、変更を保存できません。");
    return false;
  }
  try {
    localStorage.setItem(storageKey, JSON.stringify(nextCards));
  } catch {
    showStorageError("変更を保存できませんでした。ブラウザの空き容量や保存設定を確認してください。");
    return false;
  }
  cards = nextCards;
  storageError.hidden = true;
  return true;
}

function saveCard(card) {
  const exists = cards.some((item) => item.id === card.id);
  return saveCards(exists
    ? cards.map((item) => item.id === card.id ? card : item)
    : [card, ...cards]);
}

function showView(name) {
  for (const view of views) byId(view + "-view").hidden = view !== name;
  if (loaded) storageError.hidden = true;
  byId(name + "-title").focus();
  window.scrollTo(0, 0);
}

function lastDate(card) {
  return card.history[0] ?? "未実施";
}

function localDate() {
  const now = new Date();
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}/${month}/${day}`;
}

function renderList() {
  const query = search.value.trim().toLowerCase();
  const matches = cards.filter(({ model, task }) =>
    [model, task].some((value) => value.toLowerCase().includes(query))
  );
  const entries = matches.map((card) => {
    const button = element("button", "card");
    button.type = "button";
    const content = element("span", "card-content");
    const date = element("span", "last-date", "最終実施日 ");
    date.append(element("strong", "", lastDate(card)));
    content.append(element("span", "model", card.model), element("strong", "card-task", card.task), date);
    const arrow = element("span", "icon icon-chevron");
    arrow.setAttribute("aria-hidden", "true");
    button.append(content, arrow);
    button.addEventListener("click", () => openDetail(card.id));
    return button;
  });
  byId("card-list").replaceChildren(...entries);
  byId("card-count").textContent = `${matches.length}件`;
  byId("empty-state").hidden = matches.length > 0;
  byId("empty-title").textContent = cards.length ? "該当するカードがありません" : "カードはまだありません";
  byId("empty-help").textContent = cards.length
    ? "型番や作業名を変えて検索してください。"
    : "「新規カード」から、型番とお手入れの手順を登録しましょう。";
}

function openList() {
  selectedId = null;
  renderList();
  showView("list");
}

function currentCard() {
  return cards.find((card) => card.id === selectedId);
}

function setError(name, message) {
  const field = form.elements[name];
  const error = byId(name + "-error");
  error.textContent = message;
  error.hidden = !message;
  if (message) field.setAttribute("aria-invalid", "true");
  else field.removeAttribute("aria-invalid");
}

function openForm(card) {
  editing = Boolean(card);
  byId("form-title").textContent = editing ? "カードの編集" : "新規カード";
  form.reset();
  for (const name of ["model", "task", "steps"]) setError(name, "");
  if (card) {
    for (const name of ["model", "task", "notes", "pages"]) form.elements[name].value = card[name];
    form.elements.steps.value = card.steps.join("\n");
  }
  showView("form");
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  const model = data.model.trim();
  const task = data.task.trim();
  const steps = data.steps.split(/\r?\n/).map((step) => step.trim()).filter(Boolean);
  const errors = {
    model: model ? "" : "型番を入力してください。",
    task: task ? "" : "作業名を入力してください。",
    steps: steps.length ? "" : "手順を1件以上入力してください。",
  };
  for (const [name, message] of Object.entries(errors)) setError(name, message);
  const firstError = form.querySelector('[aria-invalid="true"]');
  if (firstError) {
    firstError.focus();
    return;
  }

  const previous = editing ? currentCard() : null;
  const sameSteps = previous && steps.length === previous.steps.length &&
    steps.every((step, index) => step === previous.steps[index]);
  const card = {
    id: previous?.id ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
    model,
    task,
    steps,
    notes: data.notes.trim(),
    pages: data.pages.trim(),
    checked: sameSteps ? previous.checked : steps.map(() => false),
    complete: sameSteps ? previous.complete : false,
    history: previous?.history ?? [],
  };
  if (saveCard(card)) openDetail(card.id);
});

function renderRecord(card) {
  const completedCount = card.checked.filter(Boolean).length;
  byId("progress-count").textContent = `${completedCount} / ${card.steps.length}`;
  byId("detail-date").textContent = lastDate(card);
  byId("complete-state").hidden = !card.complete;
  byId("complete-message").textContent = card.complete ? "お手入れが完了しました。" : "";
  byId("history-empty").hidden = card.history.length > 0;
  byId("history").replaceChildren(...card.history.map((date) => element("li", "", date)));
}

function setCheck(index, checkbox) {
  const card = currentCard();
  if (!card || card.complete) return;
  const checked = [...card.checked];
  checked[index] = checkbox.checked;
  const complete = checked.every(Boolean);
  const history = complete ? [localDate(), ...card.history] : card.history;
  const updated = { ...card, checked, complete, history };
  if (!saveCard(updated)) {
    checkbox.checked = card.checked[index];
    return;
  }
  if (complete) {
    for (const input of byId("checklist").querySelectorAll("input")) input.disabled = true;
  }
  renderRecord(updated);
  if (complete) byId("restart").focus({ preventScroll: true });
}

function renderDetail(card) {
  byId("detail-title").textContent = card.task;
  byId("detail-model").textContent = card.model;
  byId("notes-block").hidden = !card.notes;
  byId("pages-block").hidden = !card.pages;
  byId("detail-meta").hidden = !card.notes && !card.pages;
  byId("detail-notes").textContent = card.notes;
  byId("detail-pages").textContent = card.pages;
  const rows = card.steps.map((step, index) => {
    const item = element("li");
    const label = element("label", "check-row");
    const input = element("input");
    input.type = "checkbox";
    input.checked = card.checked[index];
    input.disabled = card.complete;
    input.addEventListener("change", () => setCheck(index, input));
    label.append(input, element("span", "", step));
    item.append(label);
    return item;
  });
  byId("checklist").replaceChildren(...rows);
  renderRecord(card);
}

function openDetail(id) {
  selectedId = id;
  renderDetail(currentCard());
  showView("detail");
}

byId("restart").addEventListener("click", () => {
  const card = currentCard();
  if (!card?.complete) return;
  const updated = { ...card, checked: card.steps.map(() => false), complete: false };
  if (saveCard(updated)) {
    renderDetail(updated);
    byId("checklist").querySelector("input").focus({ preventScroll: true });
  }
});

search.addEventListener("input", renderList);
byId("new-card").addEventListener("click", () => openForm());
byId("back").addEventListener("click", openList);
byId("edit").addEventListener("click", () => openForm(currentCard()));
byId("cancel").addEventListener("click", () => {
  if (editing) openDetail(selectedId);
  else openList();
});

loadCards();
renderList();
