import { element, createField, showFieldError, singleFlight } from '../ui.js';
import { getDeletionImpact, deleteMaster } from '../catalog.js';
import { formatDateTime } from '../time.js';

export function button(text, action, style = 'secondary', label) {
  const node = element('button', {
    text, className: `button${style ? ` button-${style}` : ''}`, attributes: { type: 'button' },
  });
  if (label) node.setAttribute('aria-label', label);
  if (action) node.addEventListener('click', action);
  return node;
}

export function actions(...buttons) {
  return element('div', { className: 'button-row' }, ...buttons);
}

export function panel(title, ...children) {
  return element('section', { className: 'panel catalog-panel' }, element('h2', { text: title }), ...children);
}

export function note(text) {
  return element('p', { className: 'catalog-note', text });
}

export function input(type, value, attributes) {
  const node = element('input', { attributes: { type, ...attributes } });
  node.value = String(value ?? '');
  return node;
}

export function setChoices(control, choices, value, placeholder) {
  control.replaceChildren(
    element('option', { text: placeholder, attributes: { value: '' } }),
    ...choices.map(({ id, name }) => element('option', { text: name, attributes: { value: id } })),
  );
  control.value = choices.some(({ id }) => id === value) ? value : '';
}

export function select(choices, value, placeholder = '選択してください') {
  const control = element('select');
  setChoices(control, choices, value, placeholder);
  return control;
}

export const minutesInput = (value) => input('text', value, { inputmode: 'numeric' });

export function pointName(data, stationId, pointId) {
  const station = data.stations.find(({ id }) => id === stationId);
  if (pointId === station?.gateId) return '改札';
  const name = data.places.find(({ id, stationId: placeStationId }) =>
    id === pointId && placeStationId === stationId)?.name;
  return name === '改札' ? '改札（訪問先）' : name ?? '不明な地点';
}

export function segmentName(data, { stationId, fromPointId, toPointId }) {
  return `${pointName(data, stationId, fromPointId)} → ${pointName(data, stationId, toPointId)}`;
}

export function createCatalogPage(container, context, render, hasPendingInput = () => false) {
  let editor;
  let snapshot;
  let errorMessage;
  let disposed = false;
  const status = element('p', { className: 'catalog-status', attributes: { role: 'status' } });
  const main = element('div', { className: 'catalog-main' });
  const sidebar = element('div', { className: 'catalog-sidebar' });
  const layout = element('div', { className: 'catalog-layout' }, main, sidebar);
  container.append(status, layout);
  context.setDirty(() => Boolean(editor?.dirty()) || hasPendingInput());

  function refresh(message = '', focus = false) {
    if (disposed) return;
    editor = null;
    sidebar.replaceChildren();
    layout.classList.remove('has-editor');
    snapshot = context.store.getSnapshot();
    status.textContent = message;
    errorMessage = element('p', { className: 'field-error', attributes: { role: 'alert', tabindex: '-1' } });
    errorMessage.hidden = true;
    main.replaceChildren(errorMessage);
    render(main, snapshot.data);
    if (focus) (main.querySelector('button:not(:disabled)') ?? main.querySelector('select'))?.focus();
  }

  async function discard() {
    return !editor?.dirty() || context.confirm({
      title: '編集中の内容を破棄しますか',
      message: '保存していない入力が消えます。',
      acceptLabel: '破棄する', cancelLabel: '編集を続ける',
    });
  }

  function showError(message) {
    errorMessage.textContent = message;
    errorMessage.hidden = false;
    errorMessage.focus();
  }

  async function edit(build, { focus = true } = {}) {
    if (editor?.busy || !await discard() || disposed) return false;
    editor = build();
    sidebar.replaceChildren(editor.node);
    layout.classList.add('has-editor');
    status.textContent = '';
    errorMessage.hidden = true;
    if (focus) editor.focus();
    return true;
  }

  async function change(action, restore, focusId) {
    if (editor?.busy || !await discard() || disposed) {
      restore?.();
      return;
    }
    action();
    refresh();
    if (focusId) main.querySelector(`#${focusId}`)?.focus();
  }

  function form({ title, fields, extra, save, onSaved, onCancel, focusField }) {
    const entries = Object.entries(fields);
    const values = () => Object.fromEntries(entries.map(([key, { control }]) => [key, control.value]));
    const initial = JSON.stringify(values());
    const errors = Object.fromEntries(entries.map(([key, { label, control }]) =>
      [key, createField({ id: `catalog-${key}`, label, control })]));
    const error = element('p', { className: 'field-error', attributes: { role: 'alert', tabindex: '-1' } });
    error.hidden = true;
    const submit = element('button', { className: 'button', text: '保存', attributes: { type: 'submit' } });
    const cancel = button('取消');
    const state = {
      busy: false,
      saved: false,
      dirty: () => !state.saved && JSON.stringify(values()) !== initial,
      focus: () => (errors[focusField] ?? errors[entries[0][0]]).focus(),
    };
    cancel.addEventListener('click', singleFlight(cancel, async () => {
      if (state.busy || !await discard() || disposed || editor !== state) return;
      state.saved = true;
      if (!onCancel || !await onCancel()) refresh('', true);
    }));
    const node = element('form', { attributes: { novalidate: '' } },
      ...Object.values(errors).map(({ node }) => node), ...(extra ? [extra] : []), error, actions(submit, cancel));
    node.addEventListener('submit', singleFlight(submit, async () => {
      if (state.busy || disposed || editor !== state) return;
      state.busy = true;
      Object.values(errors).forEach((field) => field.setError());
      error.hidden = true;
      try {
        const submitted = values();
        commit((data) => { save(data, submitted); });
        state.saved = true;
        if (!onSaved || !await onSaved(submitted)) refresh('保存しました。', true);
      } catch (cause) {
        if (!showFieldError(cause, errors)) {
          error.textContent = cause.message;
          error.hidden = false;
          error.focus();
        }
      } finally {
        state.busy = false;
      }
    }));
    // Always suppress native submission, including while the save button is disabled.
    node.addEventListener('submit', (event) => event.preventDefault());
    state.node = panel(title, node);
    return state;
  }

  function commit(update) {
    return context.store.commit(snapshot.revision, update);
  }

  function remove(label, update, describe) {
    const trigger = button('削除', null, 'secondary', `${label}を削除`);
    trigger.addEventListener('click', singleFlight(trigger, async () => {
      if (editor?.busy || !await discard() || disposed) return;
      try {
        const details = describe?.(snapshot.data);
        if (details?.blocked) {
          showError(`${label}を削除できません。\n${details.message}`);
          return;
        }
        if (!await context.confirm({
          title: '削除しますか',
          message: `${label}を削除します。${details ? `\n${details.message}` : ''}`,
          acceptLabel: '削除する',
        }) || disposed) return;
        commit(update);
        refresh('削除しました。', true);
      } catch (error) {
        showError(error.message);
      }
    }));
    return trigger;
  }

  function removeMaster(collection, id, label) {
    return remove(label, (data) => deleteMaster(data, collection, id), (data) => {
      const { restrictions, drafts, segments } = getDeletionImpact(data, collection, id);
      if (restrictions.length || drafts.length) {
        const names = drafts.map(({ id, trainId, updatedAtMs }) => {
          const train = data.trains.find((item) => item.id === trainId);
          const station = data.stations.find((item) => item.id === train.stationId);
          const direction = data.directions.find((item) => item.id === train.directionId);
          const updated = new Date(updatedAtMs).toLocaleString('ja-JP');
          return `・${station.name}／${direction.name} ${formatDateTime(train.departure)}発（更新 ${updated}、ID ${id}）`;
        });
        const reference = drafts.length ? ['参照している下書き', ...names] : [];
        return { blocked: true, message: [...restrictions, ...reference].join('\n') };
      }
      if (segments.length) {
        return { message: ['一緒に削除される区間', ...segments.map((row) =>
          `・${segmentName(data, row)}（${row.travelMinutes}分）`)].join('\n') };
      }
      return null;
    });
  }

  return {
    refresh, edit, form, change, remove, removeMaster,
    dispose() { disposed = true; },
  };
}
