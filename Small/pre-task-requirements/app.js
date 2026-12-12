"use strict";

const storageKey = "preflight-requirements.v1";
const screen = document.querySelector("#screen");
const breadcrumb = document.querySelector("#breadcrumb");
const home = document.querySelector("#home");
let tasks = [];
let savedData = null;
let readError = "";
let screenName = "list";
let editing = null;
let nextItemNumber = 0;

try {
  savedData = localStorage.getItem(storageKey);
  if (savedData !== null) {
    tasks = JSON.parse(savedData);
    if (!Array.isArray(tasks) || !tasks.every(task =>
      task && typeof task.id === "string" &&
      ["name", "purpose", "deliverable", "constraints"].every(key => typeof task[key] === "string") &&
      Array.isArray(task.items) && task.items.every(item =>
        item && typeof item.question === "string" && typeof item.answer === "string" &&
        typeof item.resolved === "boolean"
      )
    )) {
      throw new Error("Invalid data");
    }
  }
} catch {
  tasks = [];
  readError = "保存済みのデータを読み込めませんでした。データを保護するため、この画面からの保存はできません。";
}

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function button(label, style, action, withPlus = false) {
  const node = element("button", "button " + style, label);
  node.type = "button";
  node.addEventListener("click", action);
  if (withPlus) {
    const plus = element("span", "plus", "+");
    plus.setAttribute("aria-hidden", "true");
    node.prepend(plus);
  }
  return node;
}

function pending(task) {
  return task.items.filter(item => !item.resolved);
}

function beginScreen(name, title, description, focus = true) {
  screenName = name;
  screen.replaceChildren();
  breadcrumb.replaceChildren();
  if (name === "list") {
    home.setAttribute("aria-current", "page");
  } else {
    home.removeAttribute("aria-current");
    const link = element("button", "crumb-link", "作業一覧");
    link.type = "button";
    link.addEventListener("click", goHome);
    const separator = element("span", "", "/");
    separator.setAttribute("aria-hidden", "true");
    breadcrumb.append(link, separator);
  }
  const labels = { list: "作業一覧", check: "着手前チェック", edit: title };
  const crumb = element("span", "", labels[name]);
  crumb.setAttribute("aria-current", "page");
  breadcrumb.append(crumb);
  const header = element("header", "page-head");
  const copy = element("div");
  const heading = element("h1", "", title);
  heading.id = "page-title";
  heading.tabIndex = -1;
  copy.append(heading, element("p", "page-description", description));
  header.append(copy);
  screen.append(header);
  document.title = labels[name] + " | 着手前の要件メモ";
  if (focus) {
    window.scrollTo(0, 0);
    heading.focus({ preventScroll: true });
  }
  return header;
}

function goHome() {
  if (screenName === "edit" && !window.confirm("編集中の内容を破棄して、作業一覧に戻りますか？")) return;
  if (screenName !== "list") showList();
}

function metric(label, value, isPending) {
  const panel = element("div", "panel metric");
  const icon = element("span", isPending ? "metric-icon pending" : "metric-icon", isPending ? "!" : undefined);
  icon.setAttribute("aria-hidden", "true");
  if (!isPending) icon.append(element("span", "icon icon-list"));
  const text = element("div");
  const count = element("p", "metric-value", String(value));
  count.append(element("span", "", "件"));
  text.append(element("p", "metric-label", label), count);
  panel.append(icon, text);
  return panel;
}

function showList(focus = true) {
  editing = null;
  const header = beginScreen("list", "作業一覧", "作業の目的や成果物を整理し、着手前の確認事項を管理できます。", focus);
  header.append(button("新しい作業", "primary", () => showEditor(null, "list"), true));
  const overview = element("div", "overview");
  overview.append(
    metric("登録した作業", tasks.length, false),
    metric("要確認の項目", tasks.reduce((total, task) => total + pending(task).length, 0), true)
  );
  if (readError) {
    const alert = element("p", "error", readError);
    alert.setAttribute("role", "alert");
    screen.append(alert);
  }
  screen.append(overview);
  if (tasks.length === 0) {
    const empty = document.querySelector("#empty-tasks").content.cloneNode(true);
    empty.querySelector("button").addEventListener("click", () => showEditor(null, "list"));
    screen.append(empty);
    return;
  }
  const section = element("section");
  const label = element("h2", "section-heading", "登録した作業");
  label.id = "task-list-title";
  section.setAttribute("aria-labelledby", label.id);
  const list = element("div", "task-list");
  for (const task of tasks) {
    const row = element("article", "task-row panel");
    const details = element("div", "task-details");
    const count = pending(task).length;
    details.append(
      element("h3", "", task.name),
      element("span", count ? "badge" : "badge clear", "要確認 " + count + "件")
    );
    const actions = element("div", "actions");
    const edit = button("編集", "secondary", () => showEditor(task, "list"));
    const check = button("着手前チェック", "primary", () => showCheck(task));
    edit.setAttribute("aria-label", task.name + "を編集");
    check.setAttribute("aria-label", task.name + "の着手前チェック");
    actions.append(edit, check);
    row.append(details, actions);
    list.append(row);
  }
  section.append(label, list);
  screen.append(section);
}

function showCheck(task) {
  editing = null;
  const header = beginScreen("check", task.name, "着手前に確認が必要な項目を表示しています。");
  header.append(button("編集", "primary", () => showEditor(task, "check")));
  const items = pending(task);
  if (items.length === 0) {
    screen.append(element("p", "panel check-empty", "要確認の項目はありません"));
    return;
  }
  const list = element("section", "check-list");
  list.setAttribute("aria-label", "要確認の項目");
  for (const item of items) {
    const entry = element("article", "panel check-item");
    entry.append(
      element("span", "badge", "要確認"),
      element("h2", "", item.question),
      element("p", "field-label", "回答・補足"),
      element("p", "answer", item.answer.trim() ? item.answer : "未記入")
    );
    list.append(entry);
  }
  screen.append(list);
}

function field(id, labelText, type, value, required = false) {
  const wrapper = element("div", "field");
  const label = element("label", "", labelText);
  label.htmlFor = id;
  const control = document.createElement(type);
  control.id = id;
  if (required) {
    label.append(element("span", "required", "必須"));
    control.required = true;
  }
  if (type === "select") {
    const unresolved = new Option("要確認", "pending");
    const resolved = new Option("確認済み", "resolved");
    control.add(unresolved);
    control.add(resolved);
  }
  control.value = value;
  wrapper.append(label, control);
  if (required) {
    const error = element("span", "field-error");
    error.id = id + "-error";
    error.hidden = true;
    control.setAttribute("aria-describedby", error.id);
    control.addEventListener("input", () => {
      if (control.value.trim()) setFieldError(control, "");
    });
    wrapper.append(error);
  }
  return wrapper;
}

function setFieldError(control, message) {
  const error = document.getElementById(control.getAttribute("aria-describedby"));
  error.textContent = message;
  error.hidden = !message;
  if (message) control.setAttribute("aria-invalid", "true");
  else control.removeAttribute("aria-invalid");
}

function addItem(list, item, focus = false) {
  const id = "item-" + ++nextItemNumber;
  const group = element("fieldset", "item");
  const legend = element("legend");
  const fields = element("div", "fields");
  const question = field(id + "-question", "確認内容", "input", item.question, true);
  question.classList.add("wide");
  const answer = field(id + "-answer", "回答・補足", "textarea", item.answer);
  answer.classList.add("wide");
  fields.append(question, answer, field(id + "-state", "状態", "select", item.resolved ? "resolved" : "pending"));
  const remove = button("確認事項を削除", "danger", () => {
    const neighbor = group.nextElementSibling || group.previousElementSibling;
    group.remove();
    renumberItems(list);
    (neighbor?.querySelector("input") || list.nextElementSibling).focus();
  });
  group.append(legend, fields, remove);
  list.append(group);
  renumberItems(list);
  if (focus) question.querySelector("input").focus();
}

function renumberItems(list) {
  Array.from(list.children).forEach((group, index) => {
    group.querySelector("legend").textContent = "確認事項 " + (index + 1);
    group.querySelector("button").setAttribute("aria-label", "確認事項 " + (index + 1) + "を削除");
  });
}

function showEditor(task, origin) {
  editing = { task, origin };
  beginScreen("edit", task ? "作業を編集" : "新しい作業", "作業の基本情報と、着手前に確認したいことを記入します。");
  const form = element("form", "form");
  form.noValidate = true;
  const info = element("section", "panel form-panel");
  const fields = element("div", "fields");
  for (const [id, label] of [
    ["name", "作業名"], ["purpose", "目的"], ["deliverable", "成果物"], ["constraints", "制約"]
  ]) {
    const isName = id === "name";
    const input = field(id, label, isName ? "input" : "textarea", task?.[id] ?? "", isName);
    if (isName || id === "constraints") input.classList.add("wide");
    fields.append(input);
  }
  info.append(element("h2", "", "基本情報"), fields);
  const section = element("section", "panel form-panel");
  const list = element("div", "items");
  nextItemNumber = 0;
  for (const item of task?.items ?? []) addItem(list, item);
  const add = button("確認事項を追加", "secondary add-item", () => {
    addItem(list, { question: "", answer: "", resolved: false }, true);
  }, true);
  section.append(element("h2", "", "確認事項"), list, add);
  const footer = element("div");
  const alert = element("p", "error", readError);
  alert.setAttribute("role", "alert");
  alert.tabIndex = -1;
  const actions = element("div", "form-actions");
  const mainActions = element("div", "actions");
  const save = element("button", "button primary", "保存");
  save.type = "submit";
  mainActions.append(save, button("キャンセル", "secondary", () => returnFromEditor()));
  actions.append(mainActions);
  if (task) {
    actions.append(button("作業を削除", "danger", () => {
      if (window.confirm("「" + task.name + "」を削除しますか？")) {
        if (persist(tasks.filter(entry => entry.id !== task.id), alert, "削除")) showList();
      }
    }));
  }
  footer.append(alert, actions);
  form.append(info, section, footer);
  form.addEventListener("submit", event => {
    event.preventDefault();
    saveEditor(form, list, alert);
  });
  screen.append(form);
}

function returnFromEditor(replacement = editing.task) {
  if (editing.origin === "check") showCheck(replacement);
  else showList();
}

function persist(updated, alert, action) {
  try {
    if (readError) throw new Error("Storage unavailable");
    if (localStorage.getItem(storageKey) !== savedData) {
      alert.textContent = "別のタブでデータが更新されました。編集中の内容を控えてから、このページを再読み込みしてください。";
      alert.focus();
      return false;
    }
    const serialized = JSON.stringify(updated);
    localStorage.setItem(storageKey, serialized);
    savedData = serialized;
    tasks = updated;
    return true;
  } catch {
    alert.textContent = readError || "ブラウザに" + action + "できませんでした。ブラウザの設定や空き容量を確認して、もう一度お試しください。";
    alert.focus();
    return false;
  }
}

function saveEditor(form, list, alert) {
  const required = Array.from(form.querySelectorAll("[required]"));
  for (const control of required) {
    const name = control.id === "name" ? "作業名" : "確認内容";
    setFieldError(control, control.value.trim() ? "" : name + "を入力してください。");
  }
  const invalid = required.find(control => control.getAttribute("aria-invalid") === "true");
  if (invalid) {
    invalid.focus();
    return;
  }
  const original = editing.task;
  const replacement = {
    id: original?.id ?? (Date.now().toString(36) + "-" + Math.random().toString(36).slice(2)),
    name: form.querySelector("#name").value.trim(),
    purpose: form.querySelector("#purpose").value,
    deliverable: form.querySelector("#deliverable").value,
    constraints: form.querySelector("#constraints").value,
    items: Array.from(list.children, group => ({
      question: group.querySelector("input").value.trim(),
      answer: group.querySelector("textarea").value,
      resolved: group.querySelector("select").value === "resolved"
    }))
  };
  const updated = original
    ? tasks.map(task => task.id === original.id ? replacement : task)
    : [...tasks, replacement];
  if (persist(updated, alert, "保存")) returnFromEditor(replacement);
}

home.addEventListener("click", goHome);
showList(false);
