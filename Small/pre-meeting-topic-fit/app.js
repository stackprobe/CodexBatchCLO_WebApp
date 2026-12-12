"use strict";

const storageKey = "ronten-hamekomi-v1";
const lanes = [
  { id: "today", name: "当日" },
  { id: "before", name: "事前確認" },
  { id: "next", name: "次回" },
];
const byId = (id) => document.getElementById(id);
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);

function minutes(value) {
  const digits = value.trim().replace(/[０-９]/g, (digit) =>
    String(digit.charCodeAt(0) - 0xff10));
  return /^\d+$/.test(digits) && BigInt(digits) > 0n ? BigInt(digits).toString() : null;
}

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    const limit = typeof saved?.limit === "string" ? minutes(saved.limit) : null;
    if (limit && Number.isSafeInteger(saved.nextId) && saved.nextId > 0 &&
        Array.isArray(saved.memos) && Array.isArray(saved.cards)) {
      const validId = (id) => Number.isSafeInteger(id) && id > 0 && id < saved.nextId;
      const cardIds = new Set();
      const validCards = saved.cards.every((card) => {
        if (!card || !validId(card.id) || cardIds.has(card.id) ||
            typeof card.title !== "string" || typeof card.decision !== "string" ||
            typeof card.time !== "string" || (card.time !== "" && !/^[1-9]\d*$/.test(card.time)) ||
            !lanes.some((lane) => lane.id === card.lane)) return false;
        cardIds.add(card.id);
        return true;
      });
      const validMemos = saved.memos.every((memo) => memo && validId(memo.id) &&
        typeof memo.person === "string" && typeof memo.text === "string" &&
        Array.isArray(memo.lines) && memo.lines.every((line) =>
          line && typeof line.text === "string" && cardIds.has(line.cardId)));
      if (validCards && validMemos) return { ...saved, limit };
    }
  } catch {
    // The app can start with a new agenda if browser storage is unavailable.
  }
  return { limit: "30", memos: [], cards: [], nextId: 1 };
}

const state = load();
const selected = new Set();
const invalidTimes = new Map();
let editingMemoId = null;
const limitInput = byId("limit");
const personInput = byId("person");
const memoInput = byId("memo");
const board = byId("lanes");
const mergeForm = byId("merge-form");
const mergeKeep = byId("merge-keep");
const integerError = "1以上の整数を入力してください。";

function setError(input, message = "") {
  const target = byId(input.getAttribute("aria-describedby"));
  input.setAttribute("aria-invalid", String(Boolean(message)));
  target.textContent = message;
  target.hidden = !message;
}

function status(id, message = "", error = false) {
  const output = byId(id);
  output.textContent = message;
  output.dataset.error = String(error);
}

function cardsIn(lane) {
  return state.cards.filter((card) => card.lane === lane);
}

function collectSources() {
  const sources = new Map();
  for (const memo of state.memos) {
    for (const { cardId } of memo.lines) {
      if (!sources.has(cardId)) sources.set(cardId, new Map());
      sources.get(cardId).set(memo.id, memo);
    }
  }
  return sources;
}

function nameFor(card, sources) {
  if (card.title.trim()) return card.title.trim();
  for (const memo of sources.get(card.id)?.values() ?? []) {
    const source = memo.lines.find((line) => line.cardId === card.id);
    if (source) return source.text;
  }
  return "話題名未設定";
}

function personCount(card, sources) {
  return new Set(Array.from(sources.get(card.id)?.values() ?? [], (memo) => memo.person)).size;
}

function reconcileCards() {
  const sources = collectSources();
  state.cards = state.cards.filter((card) => {
    if (sources.has(card.id)) return true;
    selected.delete(card.id);
    invalidTimes.delete(card.id);
    return false;
  });
}

function assignLines(text) {
  const byText = new Map();
  for (const memo of state.memos) {
    for (const line of memo.lines) byText.set(line.text, line.cardId);
  }

  const lines = text.split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);
  return Array.from(new Set(lines), (line) => {
    if (!byText.has(line)) {
      const id = state.nextId++;
      state.cards.push({ id, title: line, decision: "", time: "", lane: "today" });
      byText.set(line, id);
    }
    return { text: line, cardId: byText.get(line) };
  });
}

function timing() {
  const limit = BigInt(state.limit);
  const outside = new Set();
  let used = 0n;
  let unset = 0;
  for (const card of cardsIn("today")) {
    if (card.time) used += BigInt(card.time);
    else unset++;
    if (used > limit) outside.add(card.id);
  }
  return { limit, used, remaining: limit - used, outside, unset };
}

function refreshTimes() {
  const { limit, used, remaining, outside, unset } = timing();
  const over = remaining < 0n;
  byId("allocated").textContent = `${used}分`;
  byId("remaining-label").textContent = over ? "超過時間" : "残り時間";
  const remainingOutput = byId("remaining");
  remainingOutput.textContent = over ? `${-remaining}分超過` : `${remaining}分`;
  remainingOutput.parentElement.classList.toggle("over", over);
  const fill = byId("meter-fill");
  fill.style.width = over ? "100%" : `${used * 100n / limit}%`;
  fill.classList.toggle("over", over);
  const summary = byId("unset-summary");
  summary.hidden = unset === 0;
  summary.textContent = unset ? `「当日」に時間未設定の論点が${unset}件あります。` : "";
  for (const card of state.cards) {
    byId(`unset-${card.id}`).hidden = Boolean(card.time);
    byId(`outside-${card.id}`).hidden = !outside.has(card.id);
  }
}

function renderMemos() {
  const list = byId("memo-list");
  const open = new Set([...list.querySelectorAll("details[open]")].map((item) => Number(item.dataset.id)));
  byId("memo-count").textContent = `${state.memos.length}件`;
  list.innerHTML = state.memos.map((memo) => `
    <article class="memo-entry">
      <details data-id="${memo.id}" ${open.has(memo.id) ? "open" : ""}>
        <summary>${escapeHtml(memo.person)} <span class="count">${memo.lines.length}件</span></summary>
        <p>${escapeHtml(memo.text)}</p>
      </details>
      <div class="mini-actions">
        <button type="button" class="button secondary" data-action="edit" data-id="${memo.id}">編集</button>
        <button type="button" class="button secondary" data-action="delete" data-id="${memo.id}">削除</button>
      </div>
    </article>`).join("") || '<p class="memo-empty">参加者メモはまだありません。</p>';
}

function renderCard(card, index, count, sources, open) {
  const { id } = card;
  const original = Array.from(sources.get(id)?.values() ?? [], (memo) =>
    `<li><strong>${escapeHtml(memo.person)}</strong><p>${escapeHtml(memo.text)}</p></li>`).join("");
  const title = nameFor(card, sources);
  return `
    <article class="card" data-id="${id}" data-selected="${selected.has(id)}" aria-label="${escapeHtml(title)}">
      <div class="card-top">
        <label class="check"><input type="checkbox" data-action="select" ${selected.has(id) ? "checked" : ""}>選択</label>
        <span class="tag">${personCount(card, sources)}人</span>
        <span class="tag unset" id="unset-${id}" hidden>時間未設定</span>
        <span class="tag outside" id="outside-${id}" hidden>時間枠外</span>
      </div>
      <div class="card-fields">
        <div>
          <label for="title-${id}">話題名</label>
          <input id="title-${id}" data-field="title" value="${escapeHtml(card.title)}" placeholder="${escapeHtml(title)}">
        </div>
        <div>
          <label for="decision-${id}">決めたいこと</label>
          <input id="decision-${id}" data-field="decision" value="${escapeHtml(card.decision)}" placeholder="例：雨天時の会場を決める">
        </div>
        <div>
          <label for="time-${id}">見積もり時間</label>
          <div class="unit-field"><input id="time-${id}" data-field="time" type="text" inputmode="numeric" value="${escapeHtml(invalidTimes.get(id) ?? card.time)}" aria-describedby="time-error-${id}"><span>分</span></div>
          <p id="time-error-${id}" class="error" hidden></p>
        </div>
      </div>
      <div class="card-tools">
        <button class="button secondary" type="button" data-action="up" ${index === 0 ? "disabled" : ""}>↑ 上へ</button>
        <button class="button secondary" type="button" data-action="down" ${index === count - 1 ? "disabled" : ""}>↓ 下へ</button>
        <div class="move-field">
          <label for="move-${id}">移動先</label>
          <select id="move-${id}" data-action="move">${lanes.map((lane) =>
            `<option value="${lane.id}" ${lane.id === card.lane ? "selected" : ""}>${lane.name}</option>`).join("")}</select>
        </div>
      </div>
      <details class="sources" ${open ? "open" : ""}>
        <summary>元のメモを表示</summary>
        <ul>${original}</ul>
      </details>
    </article>`;
}

function renderBoard() {
  const open = new Set([...board.querySelectorAll("details[open]")].map((item) => Number(item.closest(".card").dataset.id)));
  const sources = collectSources();
  board.innerHTML = lanes.map((lane) => {
    const cards = cardsIn(lane.id);
    const empty = lane.id === "today"
      ? '<div class="lane-empty"><div class="empty-icon" aria-hidden="true"></div><p>参加者メモを追加すると論点が並びます。</p></div>'
      : '<p class="lane-empty">論点はまだありません。</p>';
    return `<section class="lane" data-lane="${lane.id}" aria-labelledby="lane-${lane.id}">
      <div class="lane-heading"><span class="lane-dot" aria-hidden="true"></span><h3 id="lane-${lane.id}">${lane.name}</h3><span class="count">${cards.length}件</span></div>
      ${cards.map((card, index) => renderCard(card, index, cards.length, sources, open.has(card.id))).join("") || empty}
    </section>`;
  }).join("");
  for (const id of invalidTimes.keys()) setError(byId(`time-${id}`), integerError);
  refreshTimes();
  refreshMerge();
}

function resetMemoForm() {
  editingMemoId = null;
  byId("memo-form").reset();
  setError(personInput);
  setError(memoInput);
  byId("memo-submit").innerHTML = '<span aria-hidden="true">＋</span> 追加';
  byId("memo-cancel").hidden = true;
}

byId("memo-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const person = personInput.value.trim();
  const message = memoInput.value.trim();
  setError(personInput, person ? "" : "参加者名を入力してください。");
  setError(memoInput, message ? "" : "メモを1行以上入力してください。");
  if (!person || !message) {
    (person ? memoInput : personInput).focus();
    return;
  }
  const existing = state.memos.find((memo) => memo.id === editingMemoId);
  const data = { person, text: message, lines: assignLines(message) };
  if (existing) Object.assign(existing, data);
  else state.memos.push({ id: state.nextId++, ...data });
  resetMemoForm();
  reconcileCards();
  renderMemos();
  renderBoard();
  status("memo-status", existing ? "メモを更新しました。" : "メモを追加しました。");
  personInput.focus();
});

for (const input of [personInput, memoInput]) {
  input.addEventListener("input", () => {
    if (input.value.trim()) setError(input);
    status("memo-status");
  });
}

byId("memo-cancel").addEventListener("click", () => {
  resetMemoForm();
  status("memo-status");
  personInput.focus();
});

byId("memo-list").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const id = Number(button.dataset.id);
  const memo = state.memos.find((entry) => entry.id === id);
  if (button.dataset.action === "edit") {
    editingMemoId = id;
    personInput.value = memo.person;
    memoInput.value = memo.text;
    setError(personInput);
    setError(memoInput);
    status("memo-status");
    byId("memo-submit").textContent = "更新";
    byId("memo-cancel").hidden = false;
  } else {
    state.memos = state.memos.filter((entry) => entry.id !== id);
    if (editingMemoId === id) resetMemoForm();
    reconcileCards();
    renderMemos();
    renderBoard();
    status("memo-status", "メモを削除しました。");
  }
  personInput.focus();
});

limitInput.value = state.limit;
limitInput.addEventListener("input", () => {
  const limit = minutes(limitInput.value);
  setError(limitInput, limit ? "" : integerError);
  if (!limit) return;
  state.limit = limit;
  refreshTimes();
});
limitInput.addEventListener("change", () => {
  if (minutes(limitInput.value)) limitInput.value = state.limit;
});

function cardFrom(control) {
  const id = Number(control.closest(".card").dataset.id);
  return state.cards.find((card) => card.id === id);
}

board.addEventListener("input", (event) => {
  const field = event.target.dataset.field;
  if (!field) return;
  const card = cardFrom(event.target);
  const value = event.target.value;
  if (field === "time") {
    const parsed = value.trim() ? minutes(value) : "";
    if (parsed === null) {
      invalidTimes.set(card.id, value);
      setError(event.target, integerError);
      return;
    }
    invalidTimes.delete(card.id);
    setError(event.target);
    card.time = parsed;
    refreshTimes();
  } else {
    card[field] = value;
    if (field === "title") {
      const title = nameFor(card, collectSources());
      event.target.closest(".card").setAttribute("aria-label", title);
      event.target.placeholder = title;
      refreshMerge();
    }
  }
});

board.addEventListener("change", (event) => {
  const control = event.target;
  if (control.dataset.field === "time") {
    const card = cardFrom(control);
    if (!invalidTimes.has(card.id)) control.value = card.time;
  }
  if (control.dataset.action === "select") {
    const card = cardFrom(control);
    if (control.checked) selected.add(card.id);
    else selected.delete(card.id);
    control.closest(".card").dataset.selected = String(control.checked);
    status("board-status");
    refreshMerge();
  }
  if (control.dataset.action === "move") {
    const card = cardFrom(control);
    state.cards.splice(state.cards.indexOf(card), 1);
    card.lane = control.value;
    state.cards.push(card);
    renderBoard();
    byId(`move-${card.id}`).focus();
    const lane = lanes.find((entry) => entry.id === card.lane);
    status("board-status", `「${lane.name}」の末尾に移動しました。`);
  }
});

board.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const direction = button.dataset.action;
  if (direction !== "up" && direction !== "down") return;
  const card = cardFrom(button);
  const sameLane = cardsIn(card.lane);
  const neighbor = sameLane[sameLane.indexOf(card) + (direction === "up" ? -1 : 1)];
  if (!neighbor) return;
  const first = state.cards.indexOf(card);
  const second = state.cards.indexOf(neighbor);
  [state.cards[first], state.cards[second]] = [state.cards[second], state.cards[first]];
  renderBoard();
  const cardElement = byId(`title-${card.id}`).closest(".card");
  (cardElement.querySelector(`[data-action="${direction}"]:not(:disabled)`) ??
    cardElement.querySelector("button:not(:disabled)")).focus();
  status("board-status", "カードの順番を変更しました。");
});

function refreshMerge() {
  const button = byId("merge-start");
  button.disabled = selected.size < 2;
  if (button.disabled) mergeForm.hidden = true;
  button.setAttribute("aria-expanded", String(!mergeForm.hidden));
  if (mergeForm.hidden) return;
  const previous = mergeKeep.value;
  const sources = collectSources();
  const options = lanes.flatMap((lane) => cardsIn(lane.id)
    .filter((card) => selected.has(card.id))
    .map((card) => `<option value="${card.id}">${escapeHtml(nameFor(card, sources))}（${lane.name}・${personCount(card, sources)}人）</option>`));
  mergeKeep.innerHTML = '<option value="">残すカードを選択</option>' + options.join("");
  if (selected.has(Number(previous))) mergeKeep.value = previous;
}

byId("merge-start").addEventListener("click", () => {
  mergeForm.hidden = !mergeForm.hidden;
  refreshMerge();
  if (!mergeForm.hidden) mergeKeep.focus();
});

byId("merge-cancel").addEventListener("click", () => {
  mergeForm.hidden = true;
  refreshMerge();
  byId("merge-start").focus();
});

mergeForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const keep = Number(mergeKeep.value);
  if (selected.size < 2 || !selected.has(keep)) return;
  const keptCard = state.cards.find((card) => card.id === keep);
  keptCard.title = nameFor(keptCard, collectSources());
  for (const memo of state.memos) {
    for (const line of memo.lines) {
      if (selected.has(line.cardId)) line.cardId = keep;
    }
  }
  const count = selected.size;
  selected.clear();
  mergeForm.hidden = true;
  reconcileCards();
  renderBoard();
  byId(`title-${keep}`).focus();
  status("board-status", `${count}枚のカードを1枚にまとめました。`);
});

function validTimesForExport() {
  const invalid = !minutes(limitInput.value)
    ? limitInput
    : board.querySelector('[data-field="time"][aria-invalid="true"]');
  if (!invalid) return true;
  status("export-status", "時間の入力欄に表示されたエラーを修正してください。", true);
  invalid.focus();
  return false;
}

byId("save").addEventListener("click", () => {
  if (!validTimesForExport()) return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    status("export-status", "このブラウザに保存しました。");
  } catch {
    status("export-status", "ブラウザへの保存に失敗しました。", true);
  }
});

function preparationText() {
  const { limit, used, remaining, outside, unset } = timing();
  const sources = collectSources();
  const output = [
    "会議前の準備メモ",
    `制限時間：${limit}分`,
    `割り当て時間：${used}分`,
    remaining < 0n ? `超過時間：${-remaining}分超過` : `残り時間：${remaining}分`,
  ];
  if (unset) output.push(`「当日」に時間未設定の論点が${unset}件あります。`);
  for (const lane of lanes) {
    output.push("", `【${lane.name}】`);
    const cards = cardsIn(lane.id);
    if (!cards.length) output.push("なし");
    cards.forEach((card, index) => {
      const time = card.time ? `${card.time}分` : "時間未設定";
      output.push(
        `${index + 1}. ${nameFor(card, sources)}（${personCount(card, sources)}人）`,
        `   決めたいこと：${card.decision.trim() || "未記入"}`,
        `   見積もり時間：${time}${outside.has(card.id) ? "（時間枠外）" : ""}`,
      );
    });
  }
  return output.join("\n");
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    // Some browsers restrict the Clipboard API when opening a local HTML file.
  }
  const focus = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.style.cssText = "position: fixed; top: 0; left: 0; width: 1px; height: 1px; opacity: 0;";
  document.body.append(field);
  try {
    field.select();
    if (!document.execCommand("copy")) throw new Error("copy failed");
  } finally {
    field.remove();
    focus?.focus();
  }
}

byId("copy").addEventListener("click", async () => {
  if (!validTimesForExport()) return;
  try {
    await copyText(preparationText());
    status("export-status", "準備メモをクリップボードにコピーしました。");
  } catch {
    status("export-status", "クリップボードにコピーできませんでした。", true);
  }
});

renderMemos();
renderBoard();
