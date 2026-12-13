"use strict";

const storageKey = "bakery-prep-board-v1";
const opening = document.querySelector("#opening-time");
const openingError = document.querySelector("#opening-error");
const storageNotice = document.querySelector("#storage-notice");
const storageStatus = document.querySelector("#storage-status");
const productList = document.querySelector("#product-list");
const ovenList = document.querySelector("#oven-list");
const materialsList = document.querySelector("#materials-list");
const editor = document.querySelector("#editor");
const editorForm = document.querySelector("#editor-form");
const editorFields = document.querySelector("#editor-fields");
const editorSubmit = document.querySelector("#editor-submit");

const productFields = [
  { key: "name", label: "商品名", kind: "name" },
  { key: "quantity", label: "必要数（個）", kind: "integer" },
  { key: "shape", label: "成形（分）", kind: "integer", size: "third" },
  { key: "proof", label: "発酵（分）", kind: "integer", size: "third" },
  { key: "bake", label: "焼成（分）", kind: "integer", size: "third" },
  { key: "start", label: "成形開始時刻", kind: "time" },
  { key: "material", label: "材料確認状況", kind: "material" },
];
const bakeField = { key: "bakeStart", label: "焼成開始時刻", kind: "time", size: "full" };
const timePattern = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
const integerPattern = /^[1-9][0-9]*$/;
const timeError = "00:00〜23:59の時刻を入力してください。";
let activeEdit;

function startingBoard() {
  return {
    opening: "08:00",
    products: [
      { id: 1, name: "食パン", quantity: "12", shape: "15", proof: "60", bake: "30", start: "05:45", material: "confirmed", bakeStart: "07:00" },
      { id: 2, name: "ロールパン", quantity: "24", shape: "15", proof: "45", bake: "15", start: "06:30", material: "confirmed", bakeStart: "07:30" },
      { id: 3, name: "くるみパン", quantity: "16", shape: "12", proof: "40", bake: "20", start: "06:50", material: "pending", bakeStart: null },
    ],
  };
}

function reportStorage(message = "") {
  storageNotice.textContent = message;
  storageNotice.hidden = !message;
  storageStatus.innerHTML = message ? "保存状態を確認" : "<span></span>この端末に保存";
}

function isTime(value) {
  return typeof value === "string" && value.length === 5 && timePattern.test(value);
}

function readBoard() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved === null) return startingBoard();
    const data = JSON.parse(saved);
    const ids = new Set();
    if (!isTime(data.opening) || !Array.isArray(data.products)) throw new Error("Invalid board");
    for (const product of data.products) {
      const { id, name, quantity, shape, proof, bake, start, material, bakeStart } = product;
      if (!Number.isSafeInteger(id) || id < 1 || ids.has(id) || typeof name !== "string" || !name.trim() ||
          ![quantity, shape, proof, bake].every(value => typeof value === "string" && integerPattern.test(value)) ||
          !isTime(start) || !["pending", "confirmed"].includes(material) ||
          (bakeStart !== null && !isTime(bakeStart))) throw new Error("Invalid product");
      ids.add(id);
    }
    return data;
  } catch {
    reportStorage("保存済みの仕込み情報を読み込めませんでした。現在は初期データを表示しています。");
    return startingBoard();
  }
}

const state = readBoard();

function saveBoard() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    reportStorage();
  } catch {
    reportStorage("変更をこの端末に保存できませんでした。再読み込みすると変更が失われる場合があります。");
  }
}

function minutes(time) {
  const [hours, mins] = time.split(":").map(BigInt);
  return hours * 60n + mins;
}

function formatTime(total) {
  const days = total / 1440n;
  const hours = (total % 1440n) / 60n;
  const mins = total % 60n;
  const time = `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
  if (days === 0n) return time;
  return `${days === 1n ? "翌日" : `${days}日後`} ${time}`;
}

function proofEnd(product) {
  return minutes(product.start) + BigInt(product.shape) + BigInt(product.proof);
}

function schedule() {
  const openingMinutes = minutes(state.opening);
  const slots = state.products.filter(product => product.bakeStart !== null).map(product => {
    const start = minutes(product.bakeStart);
    const end = start + BigInt(product.bake);
    return { product, start, end, overlap: false, early: start < proofEnd(product), late: end > openingMinutes };
  }).sort((a, b) => Number(a.start - b.start));

  for (const [index, slot] of slots.entries()) {
    for (let nextIndex = index + 1; nextIndex < slots.length; nextIndex++) {
      const next = slots[nextIndex];
      if (next.start >= slot.end) break;
      slot.overlap = true;
      next.overlap = true;
    }
  }
  return slots;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

function icon(name) {
  return `<svg class="icon" aria-hidden="true"><use href="#${name}"/></svg>`;
}

function actionButton(action, product, label, style = "subtle", iconName = "") {
  return `<button type="button" class="button ${style}" data-action="${action}" data-id="${product.id}" aria-label="${escapeHtml(`${product.name}を対象に${label}`)}">${iconName ? icon(iconName) : ""}${label}</button>`;
}

function productCard(product) {
  const assigned = product.bakeStart !== null;
  const confirmed = product.material === "confirmed";
  return `<article class="product">
    <div class="product-top">
      <div class="product-name"><h3>${escapeHtml(product.name)}</h3><span class="quantity">必要数 ${product.quantity}個</span></div>
      <span class="badge${confirmed ? "" : " pending"}">${confirmed ? icon("check") : '<span class="dot" aria-hidden="true"></span>'}材料${confirmed ? "確認済み" : "未確認"}</span>
    </div>
    <dl class="product-details">
      <div><dt>成形</dt><dd>${product.shape}分</dd></div>
      <div><dt>発酵</dt><dd>${product.proof}分</dd></div>
      <div><dt>焼成</dt><dd>${product.bake}分</dd></div>
      <div><dt>成形開始</dt><dd>${product.start}</dd></div>
      <div><dt>発酵終了</dt><dd class="end-value">${formatTime(proofEnd(product))}</dd></div>
    </dl>
    <div class="product-footer">
      <span class="assignment${assigned ? "" : " unassigned"}">${icon("oven")}${assigned ? `焼成 ${product.bakeStart}〜` : "焼成未割り当て"}</span>
      <div class="product-actions">
        ${assigned ? "" : actionButton("assign", product, "焼成を割り当て", "secondary")}
        ${actionButton("edit", product, "編集", "subtle", "edit")}
        ${actionButton("delete", product, "削除", "subtle", "trash")}
      </div>
    </div>
  </article>`;
}

function warningsFor(slot) {
  const messages = [];
  if (slot.overlap) messages.push("オーブン使用時間が重複");
  if (slot.early) messages.push("発酵終了前に焼成開始");
  if (slot.late) messages.push("開店に間に合わない");
  return messages;
}

function warningItems(messages) {
  return messages.map(message => `<li class="warning">${icon("alert")}${message}</li>`).join("");
}

function ovenSlot(slot) {
  const { product, start, end } = slot;
  const warnings = warningsFor(slot);
  return `<li class="slot${warnings.length ? " flagged" : ""}" data-slot="${product.id}">
    <div class="slot-top"><h3>${escapeHtml(product.name)}</h3><span class="quantity">${product.quantity}個</span></div>
    <div class="slot-times"><span>${formatTime(start)}</span><span class="dash">〜</span><span>${formatTime(end)}</span></div>
    <ul class="warnings" aria-live="polite" ${warnings.length ? "" : "hidden"}>${warningItems(warnings)}</ul>
    <div class="slot-actions">${actionButton("reschedule", product, "時刻を変更", "subtle", "edit")}${actionButton("unassign", product, "割り当て解除")}</div>
  </li>`;
}

function materialRow(product) {
  return `<li class="material-row"><div class="material-name">${escapeHtml(product.name)}<span class="quantity">${product.quantity}個</span></div>${actionButton("confirm", product, "確認済みにする", "secondary", "check")}</li>`;
}

function render() {
  const slots = schedule();
  const pending = state.products.filter(product => product.material === "pending");
  document.querySelector("#total-count").textContent = state.products.length;
  document.querySelector("#oven-count").textContent = slots.length;
  document.querySelector("#materials-count").textContent = pending.length;
  productList.innerHTML = state.products.length ? state.products.map(productCard).join("") : '<p class="empty-products">商品を追加して、今日の仕込みを組み立てましょう。</p>';
  ovenList.innerHTML = slots.length ? `<ol class="oven-list">${slots.map(ovenSlot).join("")}</ol>` : '<p class="empty">焼成の割り当てはありません。</p>';
  materialsList.innerHTML = pending.length ? `<ul>${pending.map(materialRow).join("")}</ul>` : '<p class="empty">未確認の商品はありません</p>';
}

function showFieldError(input, output, message) {
  input.setAttribute("aria-invalid", message ? "true" : "false");
  output.textContent = message;
  output.hidden = !message;
}

function updateOpening() {
  const value = opening.value.normalize("NFKC").trim();
  const message = isTime(value) ? "" : timeError;
  showFieldError(opening, openingError, message);
  if (message) return;
  opening.value = value;
  if (value === state.opening) return;
  state.opening = value;
  saveBoard();
  for (const slot of schedule()) {
    const item = ovenList.querySelector(`[data-slot="${slot.product.id}"]`);
    const warnings = warningsFor(slot);
    const list = item.querySelector(".warnings");
    item.classList.toggle("flagged", warnings.length > 0);
    list.innerHTML = warningItems(warnings);
    list.hidden = !warnings.length;
  }
}

function fieldMarkup(field, value) {
  const { key, label, kind, size = "" } = field;
  const id = `field-${key}`;
  const attributes = `id="${id}" name="${key}" aria-describedby="${id}-error"`;
  const control = kind === "material"
    ? `<select ${attributes}><option value="pending">未確認</option><option value="confirmed" ${value === "confirmed" ? "selected" : ""}>確認済み</option></select>`
    : `<input ${attributes} type="text" required value="${escapeHtml(value ?? "")}" ${kind === "integer" ? 'inputmode="numeric"' : ""} ${kind === "time" ? 'placeholder="07:00"' : ""}>`;
  return `<div class="field ${size}"><label for="${id}">${label}</label>${control}<p class="field-error" id="${id}-error" aria-live="polite" hidden></p></div>`;
}

function openEditor(action, product, trigger) {
  let title;
  let fields;
  let label = "保存する";
  if (action === "add" || action === "edit") {
    title = action === "add" ? "商品を追加" : "商品を編集";
    fields = productFields;
  } else if (action === "delete") {
    title = "商品を削除";
    label = "削除する";
    fields = [];
  } else {
    title = action === "assign" ? "焼成を割り当て" : "焼成開始時刻を変更";
    fields = [bakeField];
  }
  activeEdit = { action, product, fields, trigger };
  document.querySelector("#editor-title").textContent = title;
  editorSubmit.textContent = label;
  editorSubmit.classList.toggle("primary", action !== "delete");
  editorSubmit.classList.toggle("danger", action === "delete");
  editorFields.innerHTML = fields.length ? fields.map(field => fieldMarkup(field, product?.[field.key])).join("")
    : `<p class="dialog-message">「${escapeHtml(product.name)}」を削除します。割り当て済みの焼成枠も削除されます。</p>`;
  editor.showModal();
  const firstControl = editorFields.querySelector("input") ?? editor.querySelector(".dialog-actions [data-action='cancel']");
  firstControl.focus();
}

function validateEditor(fields) {
  const values = {};
  let firstInvalid = null;
  for (const field of fields) {
    const input = editorForm.elements.namedItem(field.key);
    const entered = input.value.trim();
    let value = entered;
    let message = "";
    if (field.kind === "name" && !value) message = "商品名を入力してください。";
    if (field.kind === "time") {
      value = entered.normalize("NFKC");
      if (!isTime(value)) message = timeError;
    }
    if (field.kind === "integer") {
      value = entered.normalize("NFKC").replace(/^0+(?=[0-9])/, "");
      if (!integerPattern.test(value)) message = "1以上の整数を入力してください。";
    }
    showFieldError(input, document.getElementById(`${input.id}-error`), message);
    if (message && !firstInvalid) firstInvalid = input;
    values[field.key] = value;
  }
  if (firstInvalid) {
    firstInvalid.focus();
    return null;
  }
  return values;
}

function focusAction(action, id) {
  const target = document.querySelector(`[data-action="${action}"][data-id="${id}"]`) ?? document.querySelector('[data-action="add"]');
  target.focus();
}

editorForm.addEventListener("submit", event => {
  event.preventDefault();
  const { action, product, fields } = activeEdit;
  const values = validateEditor(fields);
  if (!values) return;
  let id = product?.id;
  if (action === "add") {
    id = state.products.reduce((max, entry) => Math.max(max, entry.id), 0) + 1;
    state.products.push({ id, ...values, bakeStart: null });
  } else if (action === "delete") {
    state.products = state.products.filter(entry => entry.id !== id);
  } else {
    Object.assign(product, values);
  }
  activeEdit = undefined;
  editor.close();
  saveBoard();
  render();
  focusAction(action === "assign" || action === "reschedule" ? "reschedule" : "edit", id);
});

editor.addEventListener("close", () => {
  if (editor.open) return;
  const trigger = activeEdit?.trigger;
  activeEdit = undefined;
  if (trigger?.isConnected) trigger.focus();
});

document.addEventListener("click", event => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const { action, id } = button.dataset;
  if (action === "cancel") {
    editor.close();
    return;
  }
  const product = state.products.find(entry => entry.id === Number(id));
  if (action === "confirm" || action === "unassign") {
    if (action === "confirm") product.material = "confirmed";
    else product.bakeStart = null;
    saveBoard();
    render();
    focusAction(action === "confirm" ? "edit" : "assign", id);
    return;
  }
  openEditor(action, product, button);
});

opening.value = state.opening;
opening.addEventListener("change", updateOpening);
opening.addEventListener("keydown", event => {
  if (event.key === "Enter") updateOpening();
});
render();
