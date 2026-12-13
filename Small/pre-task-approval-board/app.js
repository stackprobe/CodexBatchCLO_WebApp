"use strict";

const storageKey = "prestart-approval-board-v1";
const decisions = { pending: "未確認", accepted: "承認", returned: "差し戻し" };
const byId = (id) => document.getElementById(id);

const itemList = byId("items");
const emptyState = byId("empty");
const storageError = byId("storage-error");
const itemDialog = byId("item-dialog");
const itemForm = byId("item-form");
const categoryInput = byId("category");
const contentInput = byId("item-content");
const contentError = byId("content-error");
const assigneeInputs = byId("assignee-inputs");
const decisionDialog = byId("decision-dialog");
const decisionForm = byId("decision-form");
const decisionInput = byId("decision");
const commentInput = byId("comment");

let items = loadItems();
let editingIndex = null;
let decisionTarget = null;
let fieldSequence = 0;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, onClick) {
  const node = element("button", "button secondary", label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function isSavedAssignee(assignee) {
  return assignee != null
    && typeof assignee.name === "string"
    && typeof assignee.decision === "string"
    && Object.hasOwn(decisions, assignee.decision)
    && typeof assignee.comment === "string";
}

function isSavedItem(item) {
  return item != null
    && typeof item.category === "string"
    && typeof item.content === "string"
    && Array.isArray(item.assignees)
    && item.assignees.length > 0
    && item.assignees.every(isSavedAssignee);
}

function loadItems() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === null) return [];
    const savedItems = JSON.parse(saved);
    if (!Array.isArray(savedItems) || !savedItems.every(isSavedItem)) {
      throw new Error("Invalid board");
    }
    return savedItems;
  } catch {
    storageError.textContent = "保存された確認項目を読み込めませんでした。";
    storageError.hidden = false;
    return [];
  }
}

function saveItems(nextItems, form) {
  const error = form.querySelector(".save-error");
  try {
    localStorage.setItem(storageKey, JSON.stringify(nextItems));
  } catch {
    error.textContent = "ブラウザに保存できませんでした。保存設定や空き容量を確認して、もう一度保存してください。";
    error.hidden = false;
    return false;
  }
  items = nextItems;
  storageError.hidden = true;
  return true;
}

function isApproved(item) {
  return item.assignees.length > 0 && item.assignees.every(({ decision }) => decision === "accepted");
}

function render() {
  let approved = 0;
  const cards = items.map((item, index) => {
    const approvedItem = isApproved(item);
    if (approvedItem) approved += 1;
    return renderItem(item, index, approvedItem);
  });
  itemList.replaceChildren(...cards);
  emptyState.hidden = items.length > 0;
  const ready = items.length > 0 && approved === items.length;
  const status = byId("board-status");
  status.textContent = ready ? "着手可" : "確認中";
  status.classList.toggle("ready", ready);
  byId("approved-count").textContent = String(approved);
  byId("total-count").textContent = String(items.length);
  byId("progress-fill").style.width = items.length ? `${approved / items.length * 100}%` : "0%";
}

function renderItem(item, index, approved) {
  const card = element("article", "item");
  const header = element("div", "item-head");
  const meta = element("div", "item-meta");
  meta.append(element("span", "category", item.category));
  if (approved) {
    const approval = element("span", "item-approved");
    const leaf = element("i", "leaf");
    leaf.setAttribute("aria-hidden", "true");
    approval.append(leaf, "承認済み");
    meta.append(approval);
  }
  const edit = button("編集", () => openItem(index));
  edit.setAttribute("aria-label", `項目 ${index + 1} を編集`);
  header.append(meta, edit);

  const reviewers = element("ul", "assignees");
  item.assignees.forEach((assignee, personIndex) => {
    const row = element("li", "assignee");
    const details = element("div", "assignee-details");
    const person = element("div", "assignee-meta");
    person.append(
      element("strong", "assignee-name", assignee.name),
      element("span", `decision-tag ${assignee.decision}`, decisions[assignee.decision])
    );
    details.append(person);
    if (assignee.comment) details.append(element("p", "comment", assignee.comment));
    const record = button("判定を記録", () => openDecision(index, personIndex));
    record.setAttribute("aria-label", `${assignee.name}の判定を記録`);
    row.append(details, record);
    reviewers.append(row);
  });
  card.append(header, element("h3", "item-content", item.content), reviewers);
  return card;
}

function setError(input, error, message) {
  error.textContent = message;
  error.hidden = !message;
  if (message) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
}

function updateAssigneeControls() {
  const rows = [...assigneeInputs.children];
  rows.forEach((row, index) => {
    row.querySelector("input").setAttribute("aria-label", `担当者名 ${index + 1}`);
    const remove = row.querySelector("button");
    remove.setAttribute("aria-label", `担当者 ${index + 1} を削除`);
    remove.hidden = rows.length === 1;
  });
}

function addAssignee(name = "") {
  const row = element("div", "assignee-input");
  const field = element("div", "field");
  const input = element("input");
  const error = element("p", "field-error");
  error.id = `assignee-error-${++fieldSequence}`;
  error.hidden = true;
  input.type = "text";
  input.required = true;
  input.value = name;
  input.setAttribute("aria-describedby", error.id);
  const remove = button("削除", () => {
    const adjacent = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    updateAssigneeControls();
    adjacent?.querySelector("input").focus();
  });
  field.append(input, error);
  row.append(field, remove);
  assigneeInputs.append(row);
  updateAssigneeControls();
  return input;
}

function openItem(index) {
  editingIndex = index;
  const item = items[index];
  byId("item-dialog-title").textContent = item ? "項目を編集" : "項目を追加";
  byId("edit-warning").hidden = !item;
  categoryInput.value = item?.category ?? "目的";
  contentInput.value = item?.content ?? "";
  setError(contentInput, contentError, "");
  itemForm.querySelector(".save-error").hidden = true;
  assigneeInputs.replaceChildren();
  const names = item ? item.assignees.map(({ name }) => name) : [""];
  names.forEach(addAssignee);
  itemDialog.showModal();
}

function validateItem() {
  const content = contentInput.value.trim();
  const fields = [...assigneeInputs.querySelectorAll("input")];
  const names = fields.map((input) => input.value.trim());
  const frequencies = new Map();
  names.forEach((name) => frequencies.set(name, (frequencies.get(name) ?? 0) + 1));

  setError(contentInput, contentError, content ? "" : "確認内容を入力してください。");
  fields.forEach((input, index) => {
    const name = names[index];
    let message = "";
    if (!name) message = "担当者名を入力してください。";
    else if (frequencies.get(name) > 1) message = "同じ名前の担当者が登録されています。";
    setError(input, input.nextElementSibling, message);
  });
  const invalid = itemForm.querySelector('[aria-invalid="true"]');
  if (invalid) {
    invalid.focus();
    return null;
  }
  return { category: categoryInput.value, content, names };
}

itemForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const values = validateItem();
  if (!values) return;

  const { category, content, names } = values;
  const original = items[editingIndex];
  const unchanged = original && original.category === category && original.content === content
    && original.assignees.length === names.length
    && original.assignees.every(({ name }, index) => name === names[index]);
  if (unchanged) {
    itemDialog.close();
    return;
  }

  const item = {
    category,
    content,
    assignees: names.map((name) => ({ name, decision: "pending", comment: "" }))
  };
  const index = editingIndex ?? items.length;
  const nextItems = [...items];
  nextItems[index] = item;
  if (saveItems(nextItems, itemForm)) {
    itemDialog.close();
    render();
    itemList.children[index].querySelector(".item-head button").focus();
  }
});

function openDecision(itemIndex, personIndex) {
  decisionTarget = { itemIndex, personIndex };
  const person = items[itemIndex].assignees[personIndex];
  byId("decision-person").textContent = person.name;
  decisionInput.value = person.decision;
  commentInput.value = person.comment;
  decisionForm.querySelector(".save-error").hidden = true;
  decisionDialog.showModal();
}

decisionForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const { itemIndex, personIndex } = decisionTarget;
  const item = items[itemIndex];
  const assignees = [...item.assignees];
  assignees[personIndex] = {
    ...assignees[personIndex],
    decision: decisionInput.value,
    comment: commentInput.value
  };
  const nextItems = [...items];
  nextItems[itemIndex] = { ...item, assignees };
  if (saveItems(nextItems, decisionForm)) {
    decisionDialog.close();
    render();
    itemList.children[itemIndex].querySelector(".assignees").children[personIndex].querySelector("button").focus();
  }
});

byId("add-item").addEventListener("click", () => openItem(null));
byId("add-assignee").addEventListener("click", () => addAssignee().focus());
document.querySelectorAll("[data-close]").forEach((control) => {
  control.addEventListener("click", () => control.closest("dialog").close());
});
render();
