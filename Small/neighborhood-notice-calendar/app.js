'use strict';

const storageKey = 'neighborhood-notices.v1';
const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
const categoryNames = { event: '行事', collection: '回収' };
const get = (id) => document.getElementById(id);
const form = get('schedule-form');
const fields = form.elements;
const requiredFields = ['name', 'category', 'date', 'time'];
const panels = { prep: get('prep-panel'), detail: get('detail-panel'), form: get('form-panel') };
const filterButtons = document.querySelectorAll('[data-filter]');

let schedules = [];
let view = 'week';
let weekOffset = 0;
let filter = 'all';
let selected = null;
let editingId = null;
let returnFocus = null;
let lastToday = '';

function localDate(year, month, day) {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setFullYear(year, month, day);
  return date;
}

function addDays(date, days) {
  return localDate(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function dateKey(date) {
  return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function parseDate(value) {
  if (!/^\d{4,}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = localDate(year, month - 1, day);
  return year > 0 && dateKey(date) === value ? date : null;
}

function dateLabel(date, includeYear = false) {
  const year = includeYear ? `${date.getFullYear()}年` : '';
  return `${year}${date.getMonth() + 1}月${date.getDate()}日（${weekdays[date.getDay()]}）`;
}

function ordinal(date) {
  return Math.ceil(date.getDate() / 7);
}

function repeatLabel(date) {
  return `毎月第${ordinal(date)}${weekdays[date.getDay()]}曜`;
}

function timeLabel(item) {
  return item.category === 'collection' ? `${item.time}まで` : item.time;
}

function matchesDate(item, date) {
  const first = parseDate(item.date);
  if (!first || date < first) return false;
  if (item.date === dateKey(date)) return true;
  const laterMonth = date.getFullYear() > first.getFullYear() || date.getMonth() > first.getMonth();
  return item.repeat === 'monthly' && laterMonth && date.getDay() === first.getDay() && ordinal(date) === ordinal(first);
}

function occurrences(start, days, category = 'all') {
  const entries = [];
  for (let i = 0; i < days; i += 1) {
    const date = addDays(start, i);
    const matches = schedules.filter((item) => (category === 'all' || item.category === category) && matchesDate(item, date));
    matches.sort((a, b) => a.time.localeCompare(b.time));
    for (const item of matches) entries.push({ item, date });
  }
  return entries;
}

function node(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}

function entryList(entries, prep = false) {
  const list = node('ul', 'entry-list');
  for (const entry of entries) {
    const { item, date } = entry;
    const row = node('li');
    const button = node('button', prep ? 'entry prep-entry' : 'entry');
    button.type = 'button';
    button.dataset.id = item.id;
    button.dataset.date = dateKey(date);
    button.addEventListener('click', () => {
      if (!panels.form.hidden) {
        get('form-title').focus();
        return;
      }
      returnFocus = { prep, id: item.id, date: dateKey(date) };
      openDetail(entry);
    });

    if (!prep) {
      const dateBox = node('span', 'entry-date', `${date.getMonth() + 1}/${date.getDate()}（${weekdays[date.getDay()]}）`);
      dateBox.append(node('span', 'entry-time', timeLabel(item)));
      button.append(dateBox);
    }
    const content = node('span', 'entry-body');
    content.append(node('span', `tag ${item.category}`, categoryNames[item.category]), node('strong', '', item.name));
    if (prep) content.append(node('span', 'entry-time', timeLabel(item)));
    if (prep && item.note) content.append(node('span', 'muted note', item.note));
    if (!prep) content.append(node('span', 'muted', item.place || '場所未登録'));
    const arrow = node('span', 'chevron');
    arrow.setAttribute('aria-hidden', 'true');
    button.append(content, arrow);
    row.append(button);
    list.append(row);
  }
  return list;
}

function render() {
  const today = addDays(new Date(), 0);
  lastToday = dateKey(today);
  const tomorrow = addDays(today, 1);
  const monday = addDays(today, -((today.getDay() + 6) % 7) + 7 * weekOffset);
  const sunday = addDays(monday, 6);
  const oneDay = view === 'tomorrow';
  const currentWeek = !oneDay && weekOffset === 0;
  get('today').textContent = `今日 ${dateLabel(today)}`;
  get('period-label').textContent = oneDay ? '明日' : currentWeek ? '今週' : '週の予定';
  get('range').textContent = oneDay ? dateLabel(tomorrow, true) : `${dateLabel(monday, true)} 〜 ${dateLabel(sunday, sunday.getFullYear() !== monday.getFullYear())}`;
  get('current').setAttribute('aria-pressed', String(currentWeek));
  get('tomorrow').setAttribute('aria-pressed', String(oneDay));
  for (const button of filterButtons) button.setAttribute('aria-pressed', String(button.dataset.filter === filter));

  const entries = occurrences(oneDay ? tomorrow : monday, oneDay ? 1 : 7, filter);
  if (entries.length) {
    get('schedule-list').replaceChildren(entryList(entries));
  } else {
    const empty = node('div', 'empty');
    const icon = node('span', 'calendar-icon');
    icon.setAttribute('aria-hidden', 'true');
    empty.append(icon, node('p', '', '該当する予定はありません'));
    get('schedule-list').replaceChildren(empty);
  }

  get('prep-date').textContent = dateLabel(tomorrow);
  const prep = occurrences(tomorrow, 1);
  const prepContent = prep.length ? entryList(prep, true) : node('p', 'muted prep-empty', '明日の予定はありません。');
  get('prep-list').replaceChildren(prepContent);
  markSelected();
}

function markSelected() {
  for (const button of document.querySelectorAll('.entry[data-id]')) {
    if (selected && button.dataset.id === selected.item.id && button.dataset.date === dateKey(selected.date)) {
      button.setAttribute('aria-current', 'true');
    } else {
      button.removeAttribute('aria-current');
    }
  }
}

function showPanel(name, focusId) {
  for (const [key, panel] of Object.entries(panels)) panel.hidden = key !== name;
  if (focusId) get(focusId).focus();
}

function message(id, value = '') {
  const element = get(id);
  element.textContent = value;
  element.hidden = !value;
}

function openDetail(entry) {
  selected = entry;
  const { item, date } = entry;
  get('detail-category').className = `tag ${item.category}`;
  get('detail-category').textContent = categoryNames[item.category];
  get('detail-title').textContent = item.name;
  get('detail-date').textContent = `${dateLabel(date, true)} ${timeLabel(item)}`;
  get('detail-place').textContent = item.place || '—';
  get('detail-note').textContent = item.note || '—';
  get('detail-repeat').textContent = item.repeat === 'monthly' ? repeatLabel(parseDate(item.date)) : 'なし';
  message('delete-error');
  markSelected();
  showPanel('detail', 'detail-title');
}

function closeDetail() {
  selected = null;
  markSelected();
  showPanel('prep');
  const list = get(returnFocus?.prep ? 'prep-list' : 'schedule-list');
  const trigger = Array.from(list.querySelectorAll('.entry')).find((button) => button.dataset.id === returnFocus?.id && button.dataset.date === returnFocus?.date);
  (trigger || get('schedule-heading')).focus();
  returnFocus = null;
}

function fieldError(name, value = '') {
  const errorId = `${name}-error`;
  message(errorId, value);
  if (value) {
    fields[name].setAttribute('aria-invalid', 'true');
    fields[name].setAttribute('aria-describedby', errorId);
  } else {
    fields[name].removeAttribute('aria-invalid');
    fields[name].removeAttribute('aria-describedby');
  }
}

function updateForm() {
  get('time-label').textContent = fields.category.value === 'collection' ? '締切時刻' : '開始時刻';
  const date = parseDate(fields.date.value);
  const preview = date ? repeatLabel(date) : '日付を選ぶと繰り返し条件を表示します。';
  message('repeat-preview', fields.repeat.value === 'monthly' ? preview : '');
}

function openForm(item) {
  editingId = item?.id ?? null;
  form.reset();
  if (item) {
    for (const name of ['name', 'category', 'date', 'time', 'place', 'note', 'repeat']) fields[name].value = item[name];
  } else {
    fields.date.value = dateKey(addDays(new Date(), view === 'tomorrow' ? 1 : 7 * weekOffset));
  }
  for (const name of requiredFields) fieldError(name);
  message('save-error');
  get('form-title').textContent = item ? '予定を編集' : '予定を追加';
  updateForm();
  showPanel('form', 'form-title');
}

function persist(next) {
  localStorage.setItem(storageKey, JSON.stringify(next));
  schedules = next;
  message('storage-message');
}

function finishChange() {
  selected = null;
  editingId = null;
  returnFocus = null;
  render();
  showPanel('prep', 'schedule-heading');
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const values = new FormData(form);
  const item = {
    id: editingId ?? (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`),
    name: values.get('name').trim(),
    category: values.get('category'),
    date: values.get('date'),
    time: values.get('time'),
    place: values.get('place').trim(),
    note: values.get('note').trim(),
    repeat: values.get('repeat')
  };
  const errors = {
    name: item.name ? '' : '名称を入力してください。',
    category: Object.hasOwn(categoryNames, item.category) ? '' : '行事または回収を選んでください。',
    date: parseDate(item.date) ? '' : '有効な日付を入力してください。',
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(item.time) ? '' : '有効な時刻を入力してください。'
  };
  message('save-error');
  for (const name of requiredFields) fieldError(name, errors[name]);
  const firstError = requiredFields.find((name) => errors[name]);
  if (firstError) {
    fields[firstError].focus();
    return;
  }
  const next = editingId ? schedules.map((old) => old.id === editingId ? item : old) : [...schedules, item];
  try {
    persist(next);
  } catch {
    message('save-error', '予定を保存できませんでした。入力内容は保持されています。');
    return;
  }
  finishChange();
});

form.addEventListener('input', (event) => {
  if (requiredFields.includes(event.target.name)) fieldError(event.target.name);
  updateForm();
});
form.addEventListener('change', updateForm);

get('add').addEventListener('click', () => {
  if (!panels.form.hidden) {
    get('form-title').focus();
    return;
  }
  selected = null;
  markSelected();
  openForm();
});
get('edit').addEventListener('click', () => openForm(selected.item));
get('cancel').addEventListener('click', () => {
  form.reset();
  editingId = null;
  if (selected) {
    openDetail(selected);
  } else {
    showPanel('prep', 'add');
  }
});
get('close-detail').addEventListener('click', closeDetail);
get('delete').addEventListener('click', () => {
  const { item } = selected;
  const prompt = item.repeat === 'monthly' ? '繰り返し予定を登録ごと削除しますか？' : 'この予定を削除しますか？';
  if (!window.confirm(prompt)) return;
  try {
    persist(schedules.filter((schedule) => schedule.id !== item.id));
  } catch {
    message('delete-error', '予定を削除できませんでした。');
    return;
  }
  finishChange();
});

function changeWeek(amount) {
  if (view === 'tomorrow') {
    weekOffset = new Date().getDay() === 0 ? 1 : 0;
  }
  view = 'week';
  weekOffset += amount;
  render();
}

get('previous').addEventListener('click', () => changeWeek(-1));
get('next').addEventListener('click', () => changeWeek(1));
get('current').addEventListener('click', () => {
  view = 'week';
  weekOffset = 0;
  render();
});
get('tomorrow').addEventListener('click', () => {
  view = 'tomorrow';
  render();
});
for (const button of filterButtons) {
  button.addEventListener('click', () => {
    filter = button.dataset.filter;
    render();
  });
}

function isSavedSchedule(item) {
  return item && typeof item === 'object'
    && ['id', 'name', 'category', 'date', 'time', 'place', 'note', 'repeat'].every((key) => typeof item[key] === 'string')
    && Object.hasOwn(categoryNames, item.category)
    && parseDate(item.date)
    && /^([01]\d|2[0-3]):[0-5]\d$/.test(item.time)
    && ['none', 'monthly'].includes(item.repeat);
}

try {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
  if (!Array.isArray(saved)) throw new Error('Invalid saved data');
  schedules = saved.filter(isSavedSchedule);
  if (schedules.length !== saved.length) {
    message('storage-message', '保存済みの予定の一部を読み込めませんでした。');
  }
} catch {
  message('storage-message', '保存済みの予定を読み込めませんでした。');
}

function refreshDate() {
  if (dateKey(new Date()) !== lastToday) render();
}

render();
window.addEventListener('focus', refreshDate);
window.setInterval(refreshDate, 30_000);
