import { PlanEditError, savePlanEditor } from '../data/plan-edits.js';
import { displayName } from '../domain/plan.js';
import { routeHref } from '../router.js';
import { createDraft, element, field } from './forms.js';

export const actions = (...children) => element('div', { className: 'actions' }, ...children);
export const link = (label, route) => element('a', { className: 'button button-outline', href: routeHref(route) }, label);

export function button(label, click, { primary = false, disabled = false } = {}) {
  const node = element('button', { type: 'button', className: `button button-${primary ? 'primary' : 'outline'}` }, label);
  node.disabled = disabled;
  if (click) node.addEventListener('click', click);
  return node;
}

export function select(id, label, choices, value, change) {
  const control = element('select', { id });
  for (const [key, name] of choices) control.append(element('option', { value: key }, name));
  control.value = value ?? '';
  control.addEventListener('change', () => change(control.value));
  return { control, node: element('div', { className: 'field' }, element('label', { for: id }, label), control) };
}

export function editField({ id, label, value, required, numeric, write }) {
  const control = field({ id, label, value: value ?? '', required, inputMode: numeric ? 'numeric' : undefined });
  control.input.addEventListener('input', () => {
    control.setError(null);
    write(control.input.value);
  });
  return control;
}

export function issueText(graph, issue) {
  const section = graph.sections.find(item => item.id === issue.sectionId);
  const option = graph.options.find(item => item.id === issue.optionId);
  const card = graph.cards.find(item => item.id === issue.cardId);
  return [section && displayName(section.name), option && displayName(option.name),
    card && displayName(card.heading), issue.companionId && displayName(issue.companionName),
    issue.label].filter(Boolean).join(' ／ ') + ` — ${issue.reason}`;
}

export function issueList(graph, issues, open) {
  return element('ul', { className: 'planning-issues' }, ...issues.map(issue => element('li', {},
    open ? button(issueText(graph, issue), () => open(issue)) : issueText(graph, issue))));
}

export function confirmPlanning(title, content, label, signal) {
  return new Promise(resolve => {
    const dialog = element('dialog', { className: 'leave-dialog planning-confirm', 'aria-labelledby': 'planning-confirm-title' },
      element('h2', { id: 'planning-confirm-title' }, title), content,
      element('form', { method: 'dialog', className: 'actions dialog-actions' },
        element('button', { value: 'cancel', className: 'button button-outline', autofocus: '' }, '戻る'),
        element('button', { value: 'confirm', className: 'button button-primary' }, label)));
    const abort = () => dialog.close();
    signal?.addEventListener('abort', abort, { once: true });
    dialog.addEventListener('close', () => {
      signal?.removeEventListener('abort', abort);
      dialog.remove();
      resolve(dialog.returnValue === 'confirm');
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
}

export function mountPlanningEditor(context, loaded, { scope, pending, draw, openIssue }) {
  const { outlet, repository, route, router, signal, setEditor, setStorageStatus } = context;
  let base = pending?.base ?? loaded.graph;
  let conflict = Boolean(pending?.changed);
  let loadedRevision = loaded.revision;
  let observedRevision = loadedRevision;
  const refreshPins = graph => ({ ...graph, pins: loaded.graph.pins, discoveries: loaded.graph.discoveries });
  if (pending) base = refreshPins(base);
  const form = element('form', { novalidate: '', className: 'planning-form' });
  const fields = element('fieldset', { className: 'map-editor-fields planning-fields' });
  const reload = button('保存済みの内容を読み直す', () => void router.navigate(route, { reload: true }));
  const changed = element('div', { className: 'message update-notice', hidden: '' },
    element('p', { role: 'status' }, '保存データが更新されました。'), reload);
  const error = element('div', { className: 'message message-error', role: 'alert', hidden: '' });
  const message = element('p', { className: 'muted', role: 'status' });
  const save = element('button', { className: 'button button-primary', type: 'submit' }, '保存');
  let firstIssue;
  form.append(changed, fields, error, actions(save, message));
  outlet.append(form);
  const draft = createDraft(base, {
    restore(value) {
      error.hidden = true;
      draw(fields, value);
    },
    async save(input) {
      error.hidden = true;
      firstIssue = undefined;
      try {
        const result = await savePlanEditor(repository, base, input, scope);
        base = result.graph;
        loadedRevision = result.revision;
        setStorageStatus(true);
        message.textContent = '保存済み';
        return base;
      } catch (failure) {
        if (failure.conflict) conflict = true;
        const known = failure instanceof PlanEditError;
        error.replaceChildren(element('p', {}, known ? failure.message : '保存できませんでした。入力はこの画面に残っています。'));
        if (known && failure.issues.length) {
          error.append(issueList(input, failure.issues, openIssue));
          firstIssue = failure.issues[0];
        }
        error.hidden = false;
        return false;
      }
    },
  });
  if (pending) {
    // ピン選択の間に地図画面で追加したピンや発見を取り込む。
    draft.value = refreshPins(pending.input);
  }

  function update() {
    save.disabled = !draft.isDirty() || draft.isSaving();
    fields.disabled = draft.isSaving();
    changed.hidden = !conflict && observedRevision <= loadedRevision;
  }
  const editor = {
    isDirty: draft.isDirty, isSaving: draft.isSaving,
    discard() {
      draft.discard();
      message.textContent = '';
      update();
    },
    async save() {
      if (!draft.isDirty()) return true;
      const alreadySaving = draft.isSaving();
      const saving = draft.save();
      update();
      try { return await saving; } finally {
        update();
        if (!alreadySaving && firstIssue && !signal.aborted) openIssue(firstIssue);
      }
    },
    get value() { return draft.value; },
    capture() { return { base, input: draft.value, changed: !changed.hidden }; },
    refresh() {
      draw(fields, draft.value);
      update();
    },
    edited() {
      message.textContent = '';
      error.hidden = true;
      update();
    },
  };
  const unsubscribe = repository.subscribe(revision => {
    observedRevision = Math.max(observedRevision, revision);
    if (!draft.isSaving()) update();
  });
  signal.addEventListener('abort', unsubscribe, { once: true });
  setEditor(editor);
  form.addEventListener('submit', event => {
    event.preventDefault();
    void editor.save();
  });
  if (pending?.changed) changed.hidden = false;
  return editor;
}
