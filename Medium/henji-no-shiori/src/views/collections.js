import { SCREENS, routeHash } from '../router.js';
import { element, showFieldErrors } from '../ui/dom.js';
import { confirmAction } from '../ui/dialog.js';

export function linkTo(route, text, className) {
  const link = element('a', { text, className });
  link.href = routeHash(route);
  return link;
}

export function button(text, className) {
  const control = element('button', { text, className });
  control.type = 'button';
  return control;
}

export function collectionHeading(screen, description) {
  const header = element('header', { className: 'screen-heading collection-heading' });
  const title = element('h1', { text: SCREENS[screen] });
  title.tabIndex = -1;
  header.append(title, element('p', { text: description }));
  return header;
}

export function missingDetail(screen) {
  const section = element('section', { className: 'panel' });
  section.append(element('h2', { text: '詳細が見つかりません' }),
    element('p', { text: '指定された詳細を表示できませんでした。' }),
    linkTo({ screen }, '一覧へ戻る'));
  return section;
}

export function tagList(tags) {
  const list = element('ul', { className: 'tag-list' });
  for (const tag of tags) list.append(element('li', { text: tag }));
  return list;
}

export function renderList(container, { records, item, empty, action, onCancel, filterState = { tag: '' } }) {
  const toolbar = element('div', { className: 'collection-actions' });
  const label = element('label', { className: 'tag-filter', text: 'タグで絞り込む' });
  const filter = element('select');
  const all = element('option', { text: 'すべてのタグ' });
  all.value = '';
  filter.append(all);
  const tags = [...new Set(records.flatMap(record => record.tags))];
  if (filterState.tag && !tags.includes(filterState.tag)) tags.push(filterState.tag);
  tags.sort((a, b) => a.localeCompare(b, 'ja'));
  for (const tag of tags) {
    const option = element('option', { text: tag });
    option.value = tag;
    filter.append(option);
  }
  filter.value = filterState.tag;
  label.append(filter);
  if (tags.length) toolbar.append(label);
  if (action) toolbar.append(action);
  if (onCancel) {
    const cancel = button('キャンセル');
    cancel.addEventListener('click', onCancel);
    toolbar.append(cancel);
  }

  const results = element('div');
  const count = element('p', { className: 'visually-hidden' });
  count.setAttribute('role', 'status');
  let releases = [];
  function dispose() {
    for (const release of releases) release();
    releases = [];
  }
  function showResults() {
    dispose();
    filterState.tag = filter.value;
    const visible = filter.value ? records.filter(record => record.tags.includes(filter.value)) : records;
    count.textContent = `${visible.length}件を表示しています。`;
    if (!visible.length) {
      const panel = element('div', { className: 'panel' });
      panel.append(element('p', { text: filter.value ? 'このタグに該当する記録はありません。' : empty }));
      if (filter.value) {
        const reset = button('絞り込みを解除');
        reset.addEventListener('click', () => {
          if (!records.some(record => record.tags.includes(filter.value))) filter.selectedOptions[0].remove();
          filter.value = '';
          showResults();
          filter.focus();
        });
        panel.append(reset);
      }
      results.replaceChildren(panel);
      return;
    }

    const list = element('ul', { className: 'collection-list' });
    for (const record of visible) {
      const card = element('li', { className: 'panel collection-card' });
      const release = item(card, record);
      if (release) releases.push(release);
      list.append(card);
    }
    results.replaceChildren(list);
  }
  filter.addEventListener('change', showResults);
  container.replaceChildren(toolbar, count, results);
  showResults();
  return { dispose };
}

let fieldNumber = 0;

export function field(key, label, tag = 'input', type = 'text') {
  const wrapper = element('div', { className: 'collection-field' });
  const caption = element('label', { text: label });
  const input = element(tag);
  if (tag === 'input') input.type = type;
  input.id = `collection-field-${++fieldNumber}`;
  caption.htmlFor = input.id;
  const errorNode = element('p');
  errorNode.setAttribute('role', 'alert');
  errorNode.hidden = true;
  wrapper.append(caption, input, errorNode);
  return { key, wrapper, input, errorNode };
}

export function tagsField(tags = []) {
  const control = field('tags', 'タグ（任意、1行に1件）', 'textarea');
  control.input.rows = 2;
  control.input.value = tags.join('\n');
  return control;
}

export function readTags(input) {
  return input.value.split('\n');
}

export function createEditor({ title, fields, save, reload, onSaved, onCancel }) {
  const form = element('form', { className: 'panel collection-editor' });
  form.noValidate = true;
  const group = element('fieldset');
  group.append(element('legend', { text: title }), ...fields.map(control => control.wrapper));
  const actions = element('div', { className: 'collection-actions' });
  const submit = button('保存する', 'primary');
  submit.type = 'submit';
  actions.append(submit);
  if (onCancel) {
    const cancel = button('キャンセル');
    cancel.addEventListener('click', async () => {
      if (busy) return;
      const discard = await act(() => !dirty || confirmAction({
        title: '編集を取り消しますか？', message: '入力中の変更は破棄されます。',
        actionLabel: '編集を取り消す', trigger: cancel,
      }));
      if (discard) onCancel();
    });
    actions.append(cancel);
  }
  const alert = element('p', { className: 'field-error' });
  alert.setAttribute('role', 'alert');
  const recovery = element('div');
  form.append(group, actions, alert, recovery);

  let dirty = false;
  let busy;
  function markDirty() {
    dirty = true;
  }
  form.addEventListener('input', markDirty);

  async function run(work) {
    group.disabled = true;
    submit.disabled = true;
    busy = Promise.resolve().then(work);
    try {
      return await busy;
    } finally {
      busy = null;
      group.disabled = false;
      submit.disabled = false;
    }
  }

  function report(error) {
    const fieldError = fields.find(control => control.key === error.field);
    showFieldErrors(fields.map(control => ({
      ...control, message: control === fieldError ? error.message : '',
    })));
    alert.textContent = fieldError ? '' : error.message;
    recovery.replaceChildren();
    if (error.code !== 'conflict' || !reload) return;

    const read = button('現在の保存内容を読み直す');
    read.addEventListener('click', async () => {
      if (busy) return;
      try {
        const summary = await run(reload);
        recovery.replaceChildren();
        alert.textContent = summary
          ? '現在の保存内容を読み直しました。入力内容と見比べてから操作してください。'
          : 'この記録は別のタブで削除されました。';
        if (summary) recovery.append(summary);
      } catch {
        alert.textContent = '保存内容を読み込めませんでした。再試行してください。';
        read.focus();
      }
    });
    recovery.append(read);
  }

  async function persist() {
    try {
      const saved = await run(async () => {
        const record = await save();
        dirty = false;
        return record;
      });
      showFieldErrors(fields);
      alert.textContent = '';
      recovery.replaceChildren();
      return saved;
    } catch (error) {
      report(error);
      throw error;
    }
  }

  async function act(action) {
    if (busy) return false;
    try {
      return await run(async () => {
        const done = await action();
        if (done) dirty = false;
        return done;
      });
    } catch (error) {
      report(error);
      return false;
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    let saved;
    try {
      saved = await persist();
    } catch {
      return;
    }
    onSaved(saved);
  });

  return {
    form, actions, markDirty, act,
    async flush() {
      if (busy) await busy;
      if (dirty) await persist();
    },
    hasPendingChanges: () => dirty || Boolean(busy),
  };
}
