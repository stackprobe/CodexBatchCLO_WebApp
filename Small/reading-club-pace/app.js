"use strict";

const form = document.querySelector("#planner");
const peopleList = document.querySelector("#people-list");
const dateList = document.querySelector("#date-list");
const resultList = document.querySelector("#result-list");
const placeholder = document.querySelector("#result-placeholder");
const formStatus = document.querySelector("#form-status");
const startPage = document.querySelector("#start-page");
const goal = document.querySelector("#goal");
const people = [];
const dates = [];
const formatDate = new Intl.DateTimeFormat("ja-JP", { dateStyle: "full", timeZone: "UTC" });
let nextPerson = 1;
let nextDate = 1;
let hasCalculated = false;

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function entry() {
  const card = element("div", "entry");
  const head = element("div", "entry-head");
  const title = element("h3");
  const remove = element("button", "remove");
  remove.type = "button";
  remove.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#trash"/></svg>削除';
  head.append(title, remove);
  card.append(head);
  return { card, title, remove };
}

function field({ id, caption, type = "text", example, unit, className = "field" }) {
  const wrapper = element("div", className);
  const label = element("label", "", caption);
  label.htmlFor = id;
  const inputWrap = element("div", "input-wrap");
  const input = element("input");
  input.type = type;
  input.id = id;
  input.required = true;
  if (example) input.placeholder = example;
  if (unit) input.inputMode = "numeric";
  const error = element("p", "field-error");
  error.id = id + "-error";
  error.hidden = true;
  input.setAttribute("aria-describedby", error.id);
  inputWrap.append(input);
  if (unit) inputWrap.append(element("span", "", unit));
  wrapper.append(label, inputWrap, error);
  return { wrapper, label, input };
}

function showError(input, message = "") {
  const error = document.getElementById(input.getAttribute("aria-describedby"));
  error.textContent = message;
  error.hidden = !message;
  if (message) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
}

function invalidateResults() {
  resultList.replaceChildren();
  placeholder.hidden = false;
  if (hasCalculated) placeholder.textContent = "入力が変更されました。「計算する」を押して再計算してください。";
  formStatus.textContent = "";
}

function personName(person, index) {
  return person.name.value.trim() || "参加者 " + (index + 1);
}

function refreshPeople() {
  people.forEach((person, index) => {
    person.title.textContent = "参加者 " + (index + 1);
    person.remove.disabled = people.length === 1;
    person.remove.setAttribute("aria-label", person.title.textContent + "を削除");
    for (const date of dates) {
      date.days.get(person.id).label.textContent = personName(person, index);
    }
  });
}

function refreshDates() {
  dates.forEach((date, index) => {
    date.title.textContent = "候補日 " + (index + 1);
    date.remove.disabled = dates.length === 1;
    date.remove.setAttribute("aria-label", date.title.textContent + "を削除");
  });
}

function addDays(date, person) {
  const day = field({
    id: "days-" + date.id + "-" + person.id,
    example: "例：3",
    unit: "日",
    className: "field day-field",
  });
  date.days.set(person.id, day);
  date.dayFields.append(day.wrapper);
}

function addPerson(focus = false) {
  const person = { ...entry(), id: nextPerson++ };
  const name = field({ id: "name-" + person.id, caption: "名前", example: "例：葵" });
  const pace = field({ id: "pace-" + person.id, caption: "読書ペース", example: "例：10", unit: "ページ／日" });
  person.name = name.input;
  person.pace = pace.input;
  const fields = element("div", "fields");
  fields.append(name.wrapper, pace.wrapper);
  person.card.append(fields);
  people.push(person);
  peopleList.append(person.card);
  for (const date of dates) addDays(date, person);
  refreshPeople();
  person.name.addEventListener("input", refreshPeople);
  person.remove.addEventListener("click", () => {
    const index = people.indexOf(person);
    people.splice(index, 1);
    person.card.remove();
    for (const date of dates) {
      date.days.get(person.id).wrapper.remove();
      date.days.delete(person.id);
    }
    refreshPeople();
    invalidateResults();
    people[Math.min(index, people.length - 1)].name.focus();
  });
  if (focus) {
    invalidateResults();
    person.name.focus();
  }
}

function clearDuplicateDates() {
  for (const date of dates) {
    const error = document.getElementById(date.input.id + "-error");
    if (error.textContent === "同じ日付が入力されています。") showError(date.input);
  }
}

function addDate(focus = false) {
  const date = { ...entry(), id: nextDate++, days: new Map() };
  const dateField = field({ id: "date-" + date.id, caption: "開催日", type: "date" });
  date.input = dateField.input;
  date.dayFields = element("div", "day-fields");
  const group = element("div", "day-group");
  const title = element("p", "day-title", "読書に使える日数");
  title.id = "day-title-" + date.id;
  group.setAttribute("role", "group");
  group.setAttribute("aria-labelledby", title.id);
  group.append(title, date.dayFields);
  date.card.append(dateField.wrapper, group);
  dates.push(date);
  dateList.append(date.card);
  for (const person of people) addDays(date, person);
  refreshPeople();
  refreshDates();
  date.input.addEventListener("input", clearDuplicateDates);
  date.remove.addEventListener("click", () => {
    const index = dates.indexOf(date);
    dates.splice(index, 1);
    date.card.remove();
    clearDuplicateDates();
    refreshDates();
    invalidateResults();
    dates[Math.min(index, dates.length - 1)].input.focus();
  });
  if (focus) {
    invalidateResults();
    date.input.focus();
  }
}

function readInteger(input, minimum, optional = false) {
  const value = input.value.trim().replace(/[０-９]/g, digit => String(digit.charCodeAt(0) - 0xff10));
  if (optional && !value) return null;
  const parsed = /^[0-9]+$/.test(value) ? BigInt(value) : null;
  if (parsed !== null && parsed >= minimum) return parsed;
  showError(input, minimum === 0n ? "0以上の整数を入力してください。" : "1以上の整数を入力してください。");
  return null;
}

function readDates() {
  const byDate = new Map();
  for (const date of dates) {
    const timestamp = date.input.valueAsNumber;
    if (!date.input.validity.valid || !Number.isFinite(timestamp)) {
      showError(date.input, "有効な日付を入力してください。");
      continue;
    }
    if (byDate.has(timestamp)) {
      showError(byDate.get(timestamp), "同じ日付が入力されています。");
      showError(date.input, "同じ日付が入力されています。");
    } else {
      byDate.set(timestamp, date.input);
    }
  }
}

function renderResult(date, start, target, paces, dayCounts) {
  const pages = paces.map((pace, index) => pace * dayCounts[index]);
  const common = pages.reduce((minimum, value) => value < minimum ? value : minimum);
  const range = common === 0n ? "共通範囲なし" : start + "〜" + (start + common - 1n) + "ページ";
  const card = element("article", "panel result-card");
  card.append(
    element("h3", "", formatDate.format(date.input.valueAsNumber)),
    element("p", "result-range", range),
    element("p", "result-total", "共通ページ数 " + common + "ページ")
  );
  if (target !== null) {
    const achieved = common >= target;
    const label = achieved ? "目標達成" : "目標まであと" + (target - common) + "ページ";
    card.append(element("p", achieved ? "goal-status achieved" : "goal-status", label));
  }
  const breakdown = element("dl", "participant-results");
  people.forEach((person, index) => {
    const row = element("div");
    row.append(element("dt", "", personName(person, index)), element("dd", "", pages[index] + "ページ"));
    breakdown.append(row);
  });
  card.append(breakdown);
  return card;
}

form.addEventListener("input", event => {
  if (event.target instanceof HTMLInputElement) {
    showError(event.target);
    invalidateResults();
  }
});

form.addEventListener("submit", event => {
  event.preventDefault();
  for (const input of form.querySelectorAll("input[aria-invalid]")) showError(input);
  const start = readInteger(startPage, 1n);
  const target = readInteger(goal, 1n, true);
  const paces = people.map(person => {
    if (!person.name.value.trim()) showError(person.name, "名前を入力してください。");
    return readInteger(person.pace, 0n);
  });
  readDates();
  const counts = new Map(dates.map(date => [
    date.id,
    people.map(person => readInteger(date.days.get(person.id).input, 0n)),
  ]));
  const firstError = form.querySelector('input[aria-invalid="true"]');
  if (firstError) {
    resultList.replaceChildren();
    placeholder.hidden = true;
    formStatus.textContent = "入力内容を確認して、もう一度計算してください。";
    firstError.focus();
    return;
  }
  const sorted = [...dates].sort((a, b) => a.input.valueAsNumber - b.input.valueAsNumber);
  resultList.replaceChildren(...sorted.map(date => renderResult(date, start, target, paces, counts.get(date.id))));
  placeholder.hidden = true;
  formStatus.textContent = "";
  hasCalculated = true;
  document.querySelector("#results-title").focus();
});

document.querySelector("#add-person").addEventListener("click", () => addPerson(true));
document.querySelector("#add-date").addEventListener("click", () => addDate(true));
addPerson();
addDate();
