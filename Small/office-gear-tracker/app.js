"use strict";

const equipment = [
  { id: "hdmi", name: "HDMIアダプター", icon: "adapter" },
  { id: "projector", name: "プロジェクター", icon: "screen" },
  { id: "extension", name: "延長コード", icon: "cord" },
  { id: "webcam", name: "Webカメラ", icon: "camera" },
  { id: "battery", name: "モバイルバッテリー", icon: "battery" },
  { id: "mouse", name: "ワイヤレスマウス", icon: "mouse" },
];

const storageKey = "bihin-doko.loans.v1";
const timePattern = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
const list = document.querySelector("#equipment-list");
const cardTemplate = document.querySelector("#equipment-card");
const dialog = document.querySelector("#loan-dialog");
const form = document.querySelector("#loan-form");
const nameInput = document.querySelector("#borrower-name");
const timeInput = document.querySelector("#return-time");
const nameError = document.querySelector("#name-error");
const timeError = document.querySelector("#time-error");
const formError = document.querySelector("#form-error");
const listError = document.querySelector("#list-error");
const announcement = document.querySelector("#announcement");

let loans = {};
let selectedItem = null;

function readLoans() {
  const saved = localStorage.getItem(storageKey);
  if (saved === null) return {};

  const records = JSON.parse(saved);
  if (!records || typeof records !== "object" || Array.isArray(records)) {
    throw new Error("貸出記録の形式が正しくありません。");
  }
  for (const { id } of equipment) {
    if (!Object.hasOwn(records, id)) continue;
    const record = records[id];
    if (!record || typeof record.name !== "string" || !record.name.trim() ||
        typeof record.dueTime !== "string" || !timePattern.test(record.dueTime)) {
      throw new Error("貸出記録の形式が正しくありません。");
    }
  }
  return records;
}

function showError(element, message = "") {
  element.textContent = message;
  element.hidden = !message;
}

function showFieldError(input, element, message = "") {
  showError(element, message);
  if (message) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
}

function renderList(focusId = document.activeElement?.dataset?.equipmentId) {
  const cards = document.createDocumentFragment();
  let loanedCount = 0;
  let nextFocus;

  for (const item of equipment) {
    const loan = loans[item.id];
    const card = cardTemplate.content.firstElementChild.cloneNode(true);
    const button = card.querySelector("button");
    button.dataset.equipmentId = item.id;
    card.querySelector("h3").textContent = item.name;
    card.querySelector(".item-icon").classList.add(item.icon);
    card.querySelector(".badge-text").textContent = loan ? "貸出中" : "貸出可";
    button.textContent = loan ? "返却" : "借りる";
    button.setAttribute("aria-label", `${item.name}を${button.textContent}`);
    button.addEventListener("click", () => {
      if (loan) changeLoan(item, null, listError);
      else openLoanForm(item);
    });
    if (loan) {
      loanedCount += 1;
      card.classList.add("loaned");
      card.querySelector(".loan-details").hidden = false;
      card.querySelector(".borrower").textContent = loan.name;
      const due = card.querySelector("time");
      due.dateTime = loan.dueTime;
      due.textContent = loan.dueTime;
    }
    if (item.id === focusId) nextFocus = button;
    cards.append(card);
  }

  list.replaceChildren(cards);
  document.querySelector("#item-count").textContent = `全${equipment.length}件`;
  document.querySelector("#available-count").textContent = equipment.length - loanedCount;
  document.querySelector("#loaned-count").textContent = loanedCount;
  nextFocus?.focus();
}

function changeLoan(item, record, errorElement) {
  let updated;
  try {
    updated = readLoans();
    const current = updated[item.id];
    if (record && current) {
      showError(errorElement, "この備品はすでに貸出中です。キャンセルして一覧をご確認ください。");
      loans = updated;
      renderList();
      return;
    }
    if (!record && (current?.name !== loans[item.id]?.name || current?.dueTime !== loans[item.id]?.dueTime)) {
      loans = updated;
      renderList(item.id);
      showError(errorElement, "貸出状況が変わりました。備品一覧をご確認ください。");
      return;
    }
    if (record) updated[item.id] = record;
    else delete updated[item.id];
    localStorage.setItem(storageKey, JSON.stringify(updated));
  } catch {
    showError(errorElement, "貸出記録を保存できませんでした。ブラウザの保存設定をご確認ください。");
    return;
  }

  loans = updated;
  showError(listError);
  if (record) dialog.close();
  renderList(item.id);
  announcement.textContent = record ? `${item.name}の貸出を登録しました。` : `${item.name}を返却しました。`;
}

function clearForm() {
  form.reset();
  showFieldError(nameInput, nameError);
  showFieldError(timeInput, timeError);
  showError(formError);
}

function openLoanForm(item) {
  selectedItem = item;
  clearForm();
  document.querySelector("#selected-item").textContent = item.name;
  dialog.showModal();
}

document.querySelector("#cancel-loan").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () => {
  if (dialog.open) return;
  const itemId = selectedItem?.id;
  selectedItem = null;
  clearForm();
  if (itemId && document.activeElement === document.body) {
    list.querySelector(`button[data-equipment-id="${itemId}"]`)?.focus();
  }
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = nameInput.value.trim();
  const dueTime = timeInput.value;
  const nameMessage = name ? "" : "名前を入力してください。";
  const timeMessage = !dueTime ? "返却予定時刻を入力してください。" :
    timePattern.test(dueTime) ? "" : "返却予定時刻は24時間制で入力してください（例：15:00）。";

  showError(formError);
  showFieldError(nameInput, nameError, nameMessage);
  showFieldError(timeInput, timeError, timeMessage);
  if (nameMessage || timeMessage) {
    (nameMessage ? nameInput : timeInput).focus();
    return;
  }
  if (selectedItem) changeLoan(selectedItem, { name, dueTime }, formError);
});

function refreshList() {
  try {
    loans = readLoans();
    showError(listError);
    renderList();
  } catch {
    showError(listError, "貸出記録を読み込めませんでした。ブラウザの保存設定をご確認ください。");
    if (!list.children.length) renderList();
  }
}

window.addEventListener("storage", (event) => {
  if (event.key === storageKey || event.key === null) refreshList();
});
refreshList();
