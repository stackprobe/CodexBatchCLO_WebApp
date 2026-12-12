'use strict';

const storageKey = 'genkan-last-memo-v1';
const nextTrip = '';
const addDestination = 'add';
const defaultDestinations = ['通勤', '買い物', '図書館'];

const form = document.querySelector('#memo-form');
const memoText = document.querySelector('#memo-text');
const memoTarget = document.querySelector('#memo-target');
const destinationField = document.querySelector('#destination-field');
const destinationName = document.querySelector('#destination-name');
const memoError = document.querySelector('#memo-error');
const destinationError = document.querySelector('#destination-error');
const formStatus = document.querySelector('#form-status');
const checkTarget = document.querySelector('#check-target');
const memoList = document.querySelector('#memo-list');
const emptyState = document.querySelector('#empty-state');
const checkStatus = document.querySelector('#check-status');
const storageNotice = document.querySelector('#storage-notice');

let state = { destinations: [], memos: [] };

try {
  const saved = localStorage.getItem(storageKey);
  if (saved !== null) {
    const data = JSON.parse(saved);
    if (!Array.isArray(data?.destinations) || !data.destinations.every(name => typeof name === 'string') ||
        !Array.isArray(data.memos) || !data.memos.every(memo => memo && typeof memo.text === 'string' &&
          typeof memo.target === 'string' && typeof memo.done === 'boolean')) {
      throw new Error('Invalid saved data');
    }
    state = data;
  }
} catch {
  storageNotice.textContent = '保存済みのメモや外出先を読み込めませんでした。';
  storageNotice.hidden = false;
}

function setStatus(element, message, isError = false) {
  element.classList.toggle('error', isError);
  element.textContent = message;
}

function setFieldError(input, element, message) {
  element.textContent = message;
  element.hidden = !message;
  if (message) {
    input.setAttribute('aria-invalid', 'true');
  } else {
    input.removeAttribute('aria-invalid');
  }
}

function save(nextState, status) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(nextState));
  } catch {
    setStatus(status, '保存できませんでした。ブラウザの保存設定を確認して、もう一度お試しください。', true);
    return false;
  }
  state = nextState;
  storageNotice.hidden = true;
  return true;
}

function destinationOption(name) {
  return `place:${name}`;
}

function renderTargets(memoValue = nextTrip, checkValue = nextTrip) {
  memoTarget.replaceChildren(new Option('次の外出', nextTrip));
  checkTarget.replaceChildren(new Option('次の外出のみ', nextTrip));
  for (const name of [...defaultDestinations, ...state.destinations]) {
    memoTarget.add(new Option(name, destinationOption(name)));
    checkTarget.add(new Option(name, destinationOption(name)));
  }
  memoTarget.add(new Option('外出先を追加', addDestination));
  memoTarget.value = memoValue;
  checkTarget.value = checkValue;
}

function updateDestinationField() {
  destinationField.hidden = memoTarget.value !== addDestination;
  if (destinationField.hidden) setFieldError(destinationName, destinationError, '');
}

function renderChecklist() {
  const target = checkTarget.value;
  const rows = [];
  state.memos.forEach((memo, index) => {
    if (memo.done || (memo.target !== nextTrip && destinationOption(memo.target) !== target)) return;

    const row = document.createElement('li');
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    const copy = document.createElement('span');
    copy.className = 'memo-copy';
    const text = document.createElement('span');
    text.className = 'memo-text';
    text.textContent = memo.text;
    const badge = document.createElement('span');
    badge.className = 'memo-target';
    badge.textContent = memo.target || '次の外出';

    checkbox.addEventListener('change', () => {
      const memos = state.memos.slice();
      memos[index] = { ...memo, done: true };
      if (!save({ ...state, memos }, checkStatus)) {
        checkbox.checked = false;
        return;
      }
      const focusTarget = row.nextElementSibling || row.previousElementSibling;
      const wasFocused = document.activeElement === checkbox;
      row.remove();
      updateChecklistVisibility();
      if (wasFocused) (focusTarget?.querySelector('input') || checkTarget).focus();
      setStatus(checkStatus, 'メモを完了しました。');
    });

    copy.append(text, badge);
    label.append(checkbox, copy);
    row.append(label);
    rows.push(row);
  });

  memoList.replaceChildren(...rows);
  updateChecklistVisibility();
}

function updateChecklistVisibility() {
  const isEmpty = memoList.childElementCount === 0;
  memoList.hidden = isEmpty;
  emptyState.hidden = !isEmpty;
}

memoTarget.addEventListener('change', () => {
  updateDestinationField();
  if (!destinationField.hidden) destinationName.focus();
});

memoText.addEventListener('input', () => setFieldError(memoText, memoError, ''));
destinationName.addEventListener('input', () => setFieldError(destinationName, destinationError, ''));

form.addEventListener('submit', event => {
  event.preventDefault();
  setStatus(formStatus, '');

  const text = memoText.value.trim();
  const isAddingDestination = memoTarget.value === addDestination;
  const target = isAddingDestination ? destinationName.value.trim() : memoTarget.value.slice('place:'.length);
  const needsName = isAddingDestination && !target;
  setFieldError(memoText, memoError, text ? '' : '持ち物や用事を入力してください。');
  setFieldError(destinationName, destinationError, needsName ? '外出先の名前を入力してください。' : '');
  if (!text || needsName) {
    (text ? destinationName : memoText).focus();
    return;
  }

  const isNewDestination = isAddingDestination && ![...defaultDestinations, ...state.destinations].includes(target);
  const destinations = isNewDestination ? [...state.destinations, target] : state.destinations;
  const memos = [...state.memos, { text, target, done: false }];
  if (!save({ destinations, memos }, formStatus)) return;

  memoText.value = '';
  if (isAddingDestination) {
    destinationName.value = '';
    renderTargets(destinationOption(target), checkTarget.value);
    updateDestinationField();
  }
  renderChecklist();
  setStatus(checkStatus, '');
  setStatus(formStatus, 'メモを追加しました。');
  memoText.focus();
});

checkTarget.addEventListener('change', () => {
  setStatus(checkStatus, '');
  renderChecklist();
});

renderTargets();
renderChecklist();
