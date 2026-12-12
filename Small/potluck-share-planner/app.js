"use strict";

const categories = ["料理", "飲み物", "道具"];
const storageKey = "mochiyori-kakari-v1";
const fragmentPrefix = "table-v1=";
const isSnapshotHash = (hash) => hash.startsWith("#table-");
const readOnly = isSnapshotHash(location.hash);
const byId = (id) => document.getElementById(id);
const emptyState = () => ({ people: [], items: [] });
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[character]);
const format = new Intl.NumberFormat("ja-JP");
let state = emptyState();
let sharedItems = [];

function parseCount(value) {
  const digits = String(value ?? "").trim().normalize("NFKC");
  return /^(?:0*[1-9][0-9]*)$/.test(digits) ? BigInt(digits).toString() : null;
}

function quantity(count, unit) {
  return `${format.format(BigInt(count))}${escapeHtml(unit)}`;
}

function getTotals(item) {
  const needed = BigInt(item.needed);
  const brought = item.assignments.reduce((sum, entry) => sum + BigInt(entry.count), 0n);
  return {
    brought,
    short: brought < needed ? needed - brought : 0n,
    over: brought > needed ? brought - needed : 0n
  };
}

function displayItems() {
  if (readOnly) return sharedItems;
  const names = new Map(state.people.map((person) => [person.id, person.name]));
  return state.items.map((item) => ({
    ...item,
    assignments: item.assignments.map((entry) => ({ ...entry, name: names.get(entry.person) }))
  }));
}

function field(name, id, title, input) {
  return `<div class="field"><label for="${id}">${title}</label>${input}
    <div class="field-error" id="${id}-error" data-error="${name}" aria-live="polite"></div></div>`;
}

function textField(name, id, title, value = "", numeric = false) {
  return field(name, id, title, `<input name="${name}" id="${id}" value="${escapeHtml(value)}"
    aria-describedby="${id}-error" ${name === "unit" ? "" : "required"} ${numeric ? 'inputmode="numeric"' : ""}>`);
}

function itemEdit(item) {
  const id = item.id;
  const categoryField = field("category", `category-${id}`, "分類", `<select name="category" id="category-${id}">
    ${categories.map((category) => `<option${item.category === category ? " selected" : ""}>${category}</option>`).join("")}</select>`);
  return `<details class="item-editor" id="item-edit-${id}"><summary>品目を編集</summary>
    <form data-action="edit-item" data-item="${id}" novalidate>
      ${textField("name", `name-${id}`, "品名", item.name)}${categoryField}
      <div class="form-pair">${textField("needed", `needed-${id}`, "必要数", item.needed, true)}
      ${textField("unit", `unit-${id}`, "単位 <small>任意</small>", item.unit)}</div>
      <div class="editor-actions"><button class="button primary">品目を保存</button>
        <button class="button quiet danger" type="button" data-command="delete-item" data-item="${id}">品目を削除</button></div>
    </form></details>`;
}

function assignmentEditor(item) {
  const id = item.id;
  if (!state.people.length) return '<p class="small-note">担当を追加するには、名簿に参加者を登録してください。</p>';
  const assigned = new Set(item.assignments.map((entry) => entry.person));
  const available = state.people.filter((person) => !assigned.has(person.id));
  if (!available.length) return "";
  const select = field("person", `assignee-${id}`, "担当者", `<select name="person" id="assignee-${id}" required aria-describedby="assignee-${id}-error">
    <option value="">参加者を選択</option>${available.map((person) => `<option value="${person.id}">${escapeHtml(person.name)}</option>`).join("")}</select>`);
  return `<details class="item-editor" id="assignment-add-${id}"><summary>担当を追加</summary>
    <form data-action="add-assignment" data-item="${id}" novalidate>
      <div class="form-pair">${select}${textField("count", `count-${id}`, "持参数", "", true)}</div>
      <button class="button primary">担当を追加</button>
    </form></details>`;
}

function assignmentRow(item, entry) {
  const name = escapeHtml(entry.name);
  const label = `${name} ${quantity(entry.count, item.unit)}`;
  if (readOnly) return `<div class="assignment-row"><span>${name}</span><strong>${quantity(entry.count, item.unit)}</strong></div>`;
  const id = `${item.id}-${entry.person}`;
  return `<div class="assignment-row"><span>${label}</span><div class="row-actions">
      <button class="button quiet" type="button" data-command="toggle" data-target="assignment-edit-${id}" aria-controls="assignment-edit-${id}" aria-expanded="false" aria-label="${name}の担当を編集">編集</button>
      <button class="button quiet danger" type="button" data-command="delete-assignment" data-item="${item.id}" data-person="${entry.person}" aria-label="${name}の担当を削除">削除</button>
    </div></div>
    <form class="assignment-edit" id="assignment-edit-${id}" data-action="edit-assignment" data-item="${item.id}" data-person="${entry.person}" novalidate hidden>
      ${textField("count", `assigned-count-${id}`, "持参数", entry.count, true)}<button class="button primary">担当を保存</button></form>`;
}

function itemCard(item, totals) {
  const metrics = [
    ["必要数", item.needed, ""], ["持参合計", totals.brought, ""],
    ["不足", totals.short, totals.short > 0n ? "short" : ""],
    ["超過", totals.over, totals.over > 0n ? "over" : ""]
  ];
  return `<article class="item-card" ${readOnly ? "" : `id="item-${item.id}"`}>
    <div class="item-heading"><h4 ${readOnly ? "" : 'tabindex="-1"'}>${escapeHtml(item.name)}</h4></div>
    <div class="metrics">${metrics.map(([label, count, tone]) => `<span class="metric ${tone}">${label} <strong>${quantity(count, item.unit)}</strong></span>`).join("")}</div>
    <p class="assignment-title">担当</p>
    ${item.assignments.length ? item.assignments.map((entry) => assignmentRow(item, entry)).join("") : '<p class="small-note">担当者なし</p>'}
    ${readOnly ? "" : `${assignmentEditor(item)}${itemEdit(item)}`}
  </article>`;
}

function renderBoard() {
  const items = displayItems().map((item) => ({ item, totals: getTotals(item) }));
  const summary = [
    ["準備数ぴったり", items.filter(({ totals }) => totals.short === 0n && totals.over === 0n).length, ""],
    ["不足あり", items.filter(({ totals }) => totals.short > 0n).length, "short"],
    ["超過あり", items.filter(({ totals }) => totals.over > 0n).length, "over"]
  ];
  byId("board-count").textContent = `全 ${items.length} 品目`;
  byId("stats").innerHTML = summary.map(([label, count, tone]) => `<div class="stat ${tone}"><span class="stat-label">${label}</span><strong class="stat-value">${count}<small>件</small></strong></div>`).join("");
  const empty = `<div class="empty-board"><span class="empty-icon" aria-hidden="true"><i class="basket"></i></span>
    <h3>まだ品目がありません</h3>${readOnly ? "" : "<p>品目を追加すると、ここに分担表が表示されます。</p>"}</div>`;
  const groups = categories.map((category) => {
    const group = items.filter(({ item }) => item.category === category);
    return `<section class="group"><h3 class="group-heading"><span class="category-mark" aria-hidden="true"></span>${category}<span class="count-label">${group.length} 件</span></h3>
      ${group.map(({ item, totals }) => itemCard(item, totals)).join("")}</section>`;
  });
  byId("items").innerHTML = (items.length ? "" : empty) + groups.join("");
}

function renderRoster() {
  byId("roster-count").textContent = `${state.people.length} 人`;
  byId("roster").innerHTML = state.people.map((person) => {
    const id = person.id;
    const name = escapeHtml(person.name);
    return `<div class="person-row" id="person-${id}"><span tabindex="-1">${name}</span><div class="row-actions">
      <button class="button quiet" type="button" data-command="toggle" data-target="person-edit-${id}" aria-controls="person-edit-${id}" aria-expanded="false" aria-label="${name}を編集">編集</button>
      <button class="button quiet danger" type="button" data-command="delete-person" data-person="${id}" aria-label="${name}を削除">削除</button>
    </div></div><form id="person-edit-${id}" data-action="edit-person" data-person="${id}" novalidate hidden>
      ${textField("name", `person-name-${id}`, "参加者名", person.name)}<button class="button primary">参加者を保存</button></form>`;
  }).join("");
}

function storageNotice(message) {
  const notice = byId("storage-notice");
  notice.textContent = message;
  notice.hidden = !message;
}

function save(message, { roster = false, focus } = {}) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    storageNotice("");
  } catch {
    storageNotice("このブラウザに変更を保存できませんでした。画面を閉じると変更が失われる可能性があります。");
  }
  if (roster) renderRoster();
  renderBoard();
  if (focus) document.querySelector(focus)?.focus();
  byId("announcement").textContent = message;
}

function showError(form, name, message, detail = "") {
  const control = form.elements.namedItem(name);
  control.setAttribute("aria-invalid", "true");
  form.querySelector(`[data-error="${name}"]`).innerHTML = escapeHtml(message) + detail;
}

function clearError(control) {
  control.removeAttribute("aria-invalid");
  const message = control.form?.querySelector(`[data-error="${control.name}"]`);
  if (message) message.textContent = "";
}

function duplicateDetail(item) {
  const totals = getTotals(item);
  const assignments = item.assignments.map((entry) => `${escapeHtml(entry.name)} ${quantity(entry.count, item.unit)}`);
  return `<span class="duplicate"><strong>${escapeHtml(item.name)}</strong>（${escapeHtml(item.category)}）
    <span>必要数 ${quantity(item.needed, item.unit)} ／ 持参合計 ${quantity(totals.brought, item.unit)}</span>
    <span>不足 ${quantity(totals.short, item.unit)} ／ 超過 ${quantity(totals.over, item.unit)}</span>
    <span>担当 ${assignments.join("、") || "なし"}</span></span>`;
}

const makeId = () => Array.from(crypto.getRandomValues(new Uint32Array(3)), (part) => part.toString(36)).join("-");

function submitEditor(event) {
  const form = event.target;
  const action = form.dataset.action;
  if (!action) return;
  event.preventDefault();
  form.querySelectorAll("[aria-invalid]").forEach(clearError);
  const values = new FormData(form);
  const item = state.items.find((entry) => entry.id === form.dataset.item);
  const name = String(values.get("name") ?? "").trim();
  if (action === "add-person" || action === "edit-person") {
    if (!name) showError(form, "name", "参加者名を入力してください。");
    else if (action === "add-person") {
      state.people.push({ id: makeId(), name });
      form.reset();
      save(`${name}を名簿に追加しました。`, { roster: true, focus: "#person-name" });
    } else {
      const person = state.people.find((entry) => entry.id === form.dataset.person);
      person.name = name;
      save("参加者名を保存しました。", { roster: true, focus: `#person-${person.id} > span` });
    }
  } else if (action === "add-item" || action === "edit-item") {
    const needed = parseCount(values.get("needed"));
    const duplicate = displayItems().find((entry) => entry.id !== item?.id && entry.name === name);
    if (!name) showError(form, "name", "品名を入力してください。");
    else if (duplicate) showError(form, "name", "同じ品名の品目が登録されています。", duplicateDetail(duplicate));
    if (!needed) showError(form, "needed", "必要数は1以上の整数を入力してください。");
    if (name && needed && !duplicate) {
      const details = { name, needed, category: values.get("category"), unit: String(values.get("unit")).trim() };
      if (item) {
        Object.assign(item, details);
        save("品目を保存しました。", { focus: `#item-${item.id} h4` });
      } else {
        state.items.push({ id: makeId(), ...details, assignments: [] });
        form.reset();
        save(`${name}を追加しました。`, { focus: "#item-name" });
      }
    }
  } else {
    const person = action === "add-assignment" ? values.get("person") : form.dataset.person;
    const count = parseCount(values.get("count"));
    const entry = item.assignments.find((assignment) => assignment.person === person);
    const adding = action === "add-assignment";
    if (adding && (!person || entry)) showError(form, "person", entry ? "担当済みです。既存の担当を編集してください。" : "担当者を選択してください。");
    if (!count) showError(form, "count", "持参数は1以上の整数を入力してください。");
    if (count && person && (adding ? !entry : entry)) {
      if (adding) item.assignments.push({ person, count });
      else entry.count = count;
      save("担当を保存しました。", { focus: `#item-${item.id} h4` });
    }
  }
  form.querySelector('[aria-invalid="true"]')?.focus();
}

function handleCommand(event) {
  const button = event.target.closest("button[data-command]");
  if (!button) return;
  const { command, target, item: itemId, person: personId } = button.dataset;
  if (command === "toggle") {
    const editor = byId(target);
    editor.hidden = !editor.hidden;
    button.setAttribute("aria-expanded", String(!editor.hidden));
    if (!editor.hidden) editor.querySelector("input").focus();
  } else if (command === "delete-person") {
    const person = state.people.find((entry) => entry.id === personId);
    const assignedItems = state.items.filter((entry) => entry.assignments.some((assignment) => assignment.person === personId));
    if (assignedItems.length && !confirm(`${person.name}を名簿から削除すると、${assignedItems.length}件の品目からこの参加者の担当も削除されます。削除しますか？`)) return;
    state.people = state.people.filter((entry) => entry.id !== personId);
    for (const item of assignedItems) item.assignments = item.assignments.filter((entry) => entry.person !== personId);
    save("参加者を削除しました。", { roster: true, focus: "#person-name" });
  } else if (command === "delete-item") {
    const item = state.items.find((entry) => entry.id === itemId);
    const detail = item.assignments.length ? "登録した担当も削除されます。" : "";
    if (!confirm(`「${item.name}」を削除しますか？${detail}`)) return;
    state.items = state.items.filter((entry) => entry.id !== itemId);
    save("品目を削除しました。", { focus: "#item-name" });
  } else if (command === "delete-assignment") {
    const item = state.items.find((entry) => entry.id === itemId);
    item.assignments = item.assignments.filter((entry) => entry.person !== personId);
    save("担当を削除しました。", { focus: `#item-${item.id} h4` });
  }
}

function encodeSnapshot(items) {
  const bytes = new TextEncoder().encode(JSON.stringify(items));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const validId = (value) => typeof value === "string" && /^[a-z0-9-]+$/.test(value);
const validName = (value) => typeof value === "string" && value.trim() === value && value.length > 0;
const validCount = (value) => typeof value === "string" && /^[1-9][0-9]*$/.test(value);
const validItem = (item) => item && validName(item.name) && categories.includes(item.category) &&
  validCount(item.needed) && typeof item.unit === "string" && Array.isArray(item.assignments);
const unique = (array, key) => new Set(array.map((entry) => entry[key])).size === array.length;

function decodeSnapshot(hash) {
  if (!hash.startsWith(fragmentPrefix)) throw new Error("Unknown snapshot version");
  const payload = hash.slice(fragmentPrefix.length);
  if (!/^[a-zA-Z0-9_-]+$/.test(payload)) throw new Error("Invalid snapshot text");
  const binary = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const items = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (!Array.isArray(items) || !items.every((item) => validItem(item) &&
      item.assignments.every((entry) => entry && validName(entry.name) && validCount(entry.count))) || !unique(items, "name")) {
    throw new Error("Invalid snapshot data");
  }
  return items;
}

function readStorage() {
  const stored = localStorage.getItem(storageKey);
  if (stored === null) return emptyState();
  const data = JSON.parse(stored);
  if (!Array.isArray(data?.people) || !Array.isArray(data.items) ||
      !data.people.every((person) => person && validId(person.id) && validName(person.name)) || !unique(data.people, "id")) {
    throw new Error("Invalid roster data");
  }
  const people = new Set(data.people.map((person) => person.id));
  if (!data.items.every((item) => validItem(item) && validId(item.id) &&
      item.assignments.every((entry) => entry && people.has(entry.person) && validCount(entry.count)) &&
      unique(item.assignments, "person")) || !unique(data.items, "name") || !unique(data.items, "id")) {
    throw new Error("Invalid item data");
  }
  return data;
}

function openShare() {
  const items = displayItems().map(({ name, category, needed, unit, assignments }) => ({
    name, category, needed, unit, assignments: assignments.map(({ name, count }) => ({ name, count }))
  }));
  const url = new URL(location.href);
  url.hash = fragmentPrefix + encodeSnapshot(items);
  byId("share-url").value = url.href;
  byId("copy-status").textContent = "";
  byId("share-dialog").showModal();
  byId("share-url").focus();
  byId("share-url").select();
}

async function copyShare() {
  const input = byId("share-url");
  const status = byId("copy-status");
  try {
    await navigator.clipboard.writeText(input.value);
    status.textContent = "コピーしました。";
  } catch {
    input.focus();
    input.select();
    status.textContent = "自動でコピーできませんでした。選択したURLをコピーしてください。";
  }
}

if (readOnly) {
  byId("sidebar").hidden = true;
  byId("share-button").hidden = true;
  byId("workspace").classList.add("read-only");
  byId("brand").removeAttribute("href");
  byId("mode").textContent = "閲覧モード";
  byId("hero-description").textContent = "共有リンクの作成時点の分担表です。";
  byId("footer-text").textContent = "共有された分担表";
  try {
    sharedItems = decodeSnapshot(location.hash.slice(1));
    renderBoard();
  } catch {
    byId("workspace").hidden = true;
    byId("load-error").hidden = false;
  }
} else {
  try {
    state = readStorage();
  } catch {
    storageNotice("このブラウザに保存された編集内容を読み込めませんでした。");
  }
  renderRoster();
  renderBoard();
  document.addEventListener("submit", submitEditor);
  document.addEventListener("click", handleCommand);
  document.addEventListener("input", (event) => {
    if (event.target.matches("[aria-invalid]")) clearError(event.target);
  });
  byId("share-button").addEventListener("click", openShare);
  byId("copy-button").addEventListener("click", copyShare);
}

window.addEventListener("hashchange", (event) => {
  if (isSnapshotHash(new URL(event.oldURL).hash) || isSnapshotHash(location.hash)) {
    location.reload();
  }
});
