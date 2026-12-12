import { DataError } from '../data/db.js';
import { validateLetterBody, validateOpeningDate } from '../domain/validation.js';
import { createAutosave, SAVE_LABELS } from '../ui/autosave.js';
import { confirmAction } from '../ui/dialog.js';
import { element, plainText, showFieldErrors } from '../ui/dom.js';
import { button, collectionHeading, field, linkTo, missingDetail } from './collections.js';
import { fragmentContent, renderPicker as renderFragmentPicker } from './fragments.js';
import { renderPicker as renderQuestionPicker } from './questions.js';

const screen = 'compose';
const listRoute = { screen };
const detailRoute = id => ({ screen, id });
const questionsRoute = { screen: 'questions' };

function draftList(sidebar, drafts, questions, activeId) {
  const heading = element('h2', { text: '下書き一覧' });
  const create = linkTo(detailRoute('new'), '新しい便箋', 'action-link primary');
  const ordered = [...drafts.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)
    || a.id.localeCompare(b.id));
  if (!ordered.length) {
    sidebar.replaceChildren(heading, create, element('p', { text: '下書きはまだありません。' }));
    return;
  }

  const list = element('ul', { className: 'collection-list' });
  for (const draft of ordered) {
    const card = element('li', { className: 'panel collection-card' });
    const question = questions.get(draft.questionId);
    const text = question?.text ?? draft.body.trim();
    const title = Array.from(text.replace(/\s+/g, ' '));
    const label = title.slice(0, 45).join('') + (title.length > 45 ? '…' : '');
    const resume = linkTo(detailRoute(draft.id), label || '無題の下書き');
    if (draft.id === activeId) resume.setAttribute('aria-current', 'true');
    const updated = element('time', { text: new Date(draft.updatedAt).toLocaleString('ja-JP') });
    updated.dateTime = draft.updatedAt;
    card.append(resume, updated);
    list.append(card);
  }
  sidebar.replaceChildren(heading, create, list);
}

function draftChanges(original, edited) {
  const patch = {};
  for (const key of ['body', 'openingDate', 'questionId']) {
    if (original[key] !== edited[key]) patch[key] = edited[key];
  }
  if (original.fragmentIds.length !== edited.fragmentIds.length
      || original.fragmentIds.some((id, index) => id !== edited.fragmentIds[index])) {
    patch.fragmentIds = edited.fragmentIds;
  }
  return patch;
}

function editor({ record, store, navigate, questions, fragments, onSaved }) {
  let current = record;
  let edited = { ...record };
  let busy;
  let conflict;
  let finished = false;
  let disposed = false;
  let pickerView;
  let releases = [];

  const form = element('form', { className: 'panel collection-editor compose-editor' });
  const group = element('fieldset');
  group.append(element('legend', { text: '手紙を書く' }));
  const questionControl = button('問いを選ぶ');
  const fragmentControl = button('かけらを添える');
  const questionValue = element('div');
  const attachmentList = element('ul', { className: 'collection-list' });
  const attachments = element('div');
  const addQuestion = linkTo(questionsRoute, '問い帳で追加する');
  const body = field('body', '手紙の本文', 'textarea');
  body.input.rows = 12;
  const date = field('openingDate', '開封日', 'input', 'date');
  function choiceField(key, label, input, ...contents) {
    const wrapper = element('section', { className: 'collection-field' });
    const errorNode = element('p');
    errorNode.setAttribute('role', 'alert');
    errorNode.hidden = true;
    wrapper.append(element('h3', { text: label }), ...contents, input, errorNode);
    return { key, wrapper, input, errorNode };
  }
  const question = choiceField('questionId', '問い', questionControl, questionValue, addQuestion);
  const fragment = choiceField('fragmentIds', '添付したかけら', fragmentControl, attachments);
  const fields = [question, body, date, fragment];
  const status = element('p', { text: SAVE_LABELS.saved });
  status.setAttribute('role', 'status');
  const alert = element('p', { className: 'field-error' });
  alert.setAttribute('role', 'alert');
  const recovery = element('div', { className: 'compose-recovery' });
  const retry = button('保存を再試行');
  const reload = button('現在の保存内容を読み直す');
  const leave = button('便箋の一覧へ戻る');
  const summary = element('div', { className: 'collection-citation' });
  recovery.append(retry, reload, leave, summary);
  for (const node of [retry, reload, leave, summary]) node.hidden = true;
  const seal = button('封をする', 'primary');
  const remove = button('下書きを削除', 'delete-action');
  const actions = element('div', { className: 'collection-actions' });
  actions.append(seal, remove, linkTo(listRoute, '下書き一覧へ'));
  group.append(...fields.map(control => control.wrapper), status, actions, alert, recovery);
  form.append(group);
  form.addEventListener('submit', event => event.preventDefault());

  const picker = element('section', { className: 'panel compose-picker' });
  picker.hidden = true;
  const layout = element('div');
  layout.append(form, picker);

  function showErrors(messages = {}, focus = false) {
    showFieldErrors(fields.map(control => ({ ...control, message: messages[control.key] })), { focus });
  }

  function report(error, focus = form.contains(document.activeElement)) {
    if (error.code === 'conflict') conflict = error;
    const isField = fields.some(control => control.key === error.field);
    showErrors(isField ? { [error.field]: error.message } : {}, focus);
    alert.textContent = isField ? '' : error instanceof DataError ? error.message : '操作を完了できませんでした。再試行してください。';
    reload.hidden = !conflict;
    retry.hidden = Boolean(conflict) || !autosave.hasPendingChanges();
  }

  function clearFeedback() {
    showErrors();
    alert.textContent = '';
    retry.hidden = true;
    summary.hidden = true;
  }

  function refreshQuestion() {
    const selected = questions.get(edited.questionId);
    questionValue.replaceChildren(selected ? plainText(selected.text) : element('p', {
      text: edited.questionId ? '選んだ問いが見つかりません。' : '問いはまだ選ばれていません。',
    }));
    addQuestion.hidden = questions.size > 0;
    questionControl.textContent = edited.questionId ? '問いを選び直す' : '問いを選ぶ';
  }

  function refreshAttachments() {
    for (const release of releases) release();
    releases = [];
    attachmentList.replaceChildren();
    for (const id of edited.fragmentIds) {
      const card = element('li', { className: 'panel collection-card' });
      const record = fragments.get(id);
      if (record) {
        const release = fragmentContent(card, record, 'photo-thumbnail');
        if (release) releases.push(release);
      } else {
        card.append(element('p', { text: 'かけらが見つかりません。' }));
      }
      const detach = button('添付から外す');
      detach.addEventListener('click', () => {
        if (busy || finished) return;
        return perform(async () => {
          edited.fragmentIds = edited.fragmentIds.filter(fragmentId => fragmentId !== id);
          refreshAttachments();
          await saveNow();
        }).then(() => {
          if (!alert.textContent && !fields.some(({ errorNode }) => !errorNode.hidden)) fragmentControl.focus();
        });
      });
      card.append(detach);
      attachmentList.append(card);
    }
    attachments.replaceChildren(edited.fragmentIds.length
      ? attachmentList : element('p', { text: '添付はありません。' }));
  }

  function populateFields() {
    body.input.value = edited.body;
    date.input.value = edited.openingDate ?? '';
    refreshQuestion();
    refreshAttachments();
  }

  const autosave = createAutosave({
    async save() {
      if (conflict) throw conflict;
      if (date.input.validity.badInput) {
        const error = new DataError('validation', { message: '開封日に実在する年月日を入力してください。' });
        error.field = 'openingDate';
        throw error;
      }
      const patch = draftChanges(current, edited);
      if (!Object.keys(patch).length) return;
      current = await store.saveDraft(current.id, patch, current.revision);
      onSaved(current);
    },
    onStatus(state, { label, error }) {
      status.textContent = label;
      if (state === 'error') report(error);
      if (state === 'saved') clearFeedback();
    },
  });

  function saveNow() {
    status.textContent = SAVE_LABELS.saving;
    return autosave.saveNow();
  }

  async function perform(action) {
    if (busy || finished || disposed) return;
    group.disabled = true;
    const operation = Promise.resolve().then(action);
    busy = operation.catch(() => {});
    try {
      return await operation;
    } catch (error) {
      group.disabled = false;
      report(error, true);
    } finally {
      group.disabled = finished;
      busy = null;
    }
  }

  function closePicker(trigger) {
    pickerView?.dispose();
    pickerView = null;
    picker.replaceChildren();
    picker.hidden = true;
    form.hidden = false;
    trigger.focus();
  }

  function openPicker({ key, input: trigger }, title, render, select) {
    return perform(async () => {
      try {
        await autosave.flush();
      } catch (error) {
        if (error.code !== 'validation' || error.field !== key) throw error;
      }
      const heading = element('h2', { text: title });
      heading.tabIndex = -1;
      const content = element('div');
      pickerView = await render(content, {
        store,
        onCancel: () => closePicker(trigger),
        onSelect: selected => {
          if (busy || finished) return;
          closePicker(trigger);
          return perform(async () => {
            if (select(selected)) await saveNow();
          }).then(() => {
            if (!alert.textContent && !fields.some(({ errorNode }) => !errorNode.hidden)) trigger.focus();
          });
        },
      });
      picker.replaceChildren(heading, content);
      form.hidden = true;
      picker.hidden = false;
      heading.focus();
    });
  }

  questionControl.addEventListener('click', () => openPicker(
    question, '使う問いを選ぶ', renderQuestionPicker, selected => {
      questions.set(selected.id, selected);
      edited.questionId = selected.id;
      if (body.input.value === '') edited.body = body.input.value = selected.text;
      refreshQuestion();
      return true;
    },
  ));
  fragmentControl.addEventListener('click', () => openPicker(
    fragment, '添えるかけらを選ぶ', renderFragmentPicker, selected => {
      fragments.set(selected.id, selected);
      const duplicate = edited.fragmentIds.includes(selected.id);
      if (!duplicate) edited.fragmentIds = [...edited.fragmentIds, selected.id];
      refreshAttachments();
      return !duplicate;
    },
  ));

  body.input.addEventListener('input', () => {
    edited.body = body.input.value;
    if (!conflict) status.textContent = SAVE_LABELS.saving;
    autosave.schedule();
  });
  date.input.addEventListener('input', () => {
    edited.openingDate = date.input.value || null;
    saveNow().catch(() => {});
  });
  retry.addEventListener('click', () => perform(() => autosave.retry()));

  reload.addEventListener('click', () => perform(async () => {
    await autosave.flush().catch(() => {});
    const [latest, freshQuestions, freshFragments] = await Promise.all([
      store.getLetter(current.id), store.listQuestions(), store.listFragments(),
    ]);
    if (latest?.status !== 'draft') {
      alert.textContent = 'この下書きは別のタブで削除されたか、すでに封がされています。';
      leave.hidden = false;
      return;
    }

    const patch = draftChanges(current, edited);
    if (patch.fragmentIds) {
      const removed = current.fragmentIds.filter(id => !edited.fragmentIds.includes(id));
      const added = edited.fragmentIds.filter(id => !current.fragmentIds.includes(id));
      patch.fragmentIds = [...new Set([...latest.fragmentIds.filter(id => !removed.includes(id)), ...added])];
    }
    current = latest;
    edited = { ...latest, ...patch };
    questions.clear();
    fragments.clear();
    for (const item of freshQuestions) questions.set(item.id, item);
    for (const item of freshFragments) fragments.set(item.id, item);
    populateFields();
    onSaved(latest);
    conflict = null;
    reload.hidden = true;
    retry.hidden = !autosave.hasPendingChanges();
    if (retry.hidden) status.textContent = SAVE_LABELS.saved;
    showErrors();
    alert.textContent = '保存内容を読み直しました。入力と見比べてから操作してください。';
    const savedQuestion = questions.get(latest.questionId);
    const savedDates = latest.fragmentIds.map(id => fragments.get(id)?.recordedDate ?? '参照先なし');
    summary.replaceChildren(element('h3', { text: '現在の保存内容' }),
      plainText(savedQuestion ? `問い　${savedQuestion.text}` : '問い　未選択'),
      plainText(latest.body || '本文は空です。'),
      plainText(`開封日　${latest.openingDate ?? '未指定'}`),
      plainText(`添付　${savedDates.length ? savedDates.join('、') : 'なし'}`));
    summary.hidden = false;
  }));

  leave.addEventListener('click', async () => {
    const confirmed = await perform(() => !autosave.hasPendingChanges() || confirmAction({
      title: '下書きの入力を破棄しますか？', message: '保存できなかった入力は破棄されます。',
      actionLabel: '入力を破棄する', trigger: leave,
    }));
    if (confirmed) {
      finished = true;
      group.disabled = true;
      autosave.dispose();
      navigate(listRoute);
    } else {
      leave.focus();
    }
  });

  seal.addEventListener('click', async () => {
    const result = await perform(async () => {
      await autosave.flush();
      const messages = {
        questionId: !edited.questionId ? '問いを選んでください。'
          : !questions.has(edited.questionId) && '問いが見つかりません。選び直してください。',
        body: validateLetterBody(edited.body, { required: true }),
        openingDate: date.input.validity.badInput ? '開封日に実在する年月日を入力してください。'
          : validateOpeningDate(edited.openingDate, { sealing: true }),
        fragmentIds: edited.fragmentIds.some(id => !fragments.has(id))
          && '見つからないかけらがあります。添付から外してください。',
      };
      if (Object.values(messages).some(Boolean)) {
        group.disabled = false;
        showErrors(messages, true);
        return;
      }
      showErrors();
      const confirmed = await confirmAction({
        title: 'この手紙に封をしますか？',
        message: `開封日　${current.openingDate}\n添付したかけら　${current.fragmentIds.length}件\n封をすると手紙を編集できなくなります。`,
        actionLabel: '封をする', trigger: seal,
      });
      if (!confirmed) return false;
      const sealed = await store.sealDraft(current.id, current.revision);
      finished = true;
      onSaved(sealed);
      return sealed;
    });
    if (result) navigate({ screen: 'mailbox', id: result.id });
    else if (result === false) seal.focus();
  });

  remove.addEventListener('click', async () => {
    const deleted = await perform(async () => {
      await autosave.flush();
      const confirmed = await confirmAction({
        title: '下書きを削除しますか？', message: 'この便箋の下書きを削除します。',
        actionLabel: '削除する', trigger: remove,
      });
      if (!confirmed) return false;
      await store.deleteDraft(current.id, current.revision);
      finished = true;
      onSaved({ id: current.id });
      return true;
    });
    if (deleted) navigate(listRoute);
    else if (deleted === false) remove.focus();
  });

  populateFields();
  return {
    layout,
    async flush() {
      await busy;
      await autosave.flush();
    },
    hasPendingChanges: () => autosave.hasPendingChanges() || Boolean(busy),
    dispose() {
      disposed = true;
      autosave.dispose();
      pickerView?.dispose();
      for (const release of releases) release();
    },
  };
}

export async function mount(container, { route, store, navigate }) {
  container.append(collectionHeading(screen, '未来の自分へ手紙を書く場所。'));
  const creating = route.id === 'new' || Boolean(route.questionId);
  const readingDetail = creating || Boolean(route.id);
  const [letters, questionRecords, fragmentRecords] = await Promise.all([
    store.listLetters(), store.listQuestions(), readingDetail ? store.listFragments() : [],
  ]);
  const drafts = new Map(letters.filter(letter => letter.status === 'draft').map(draft => [draft.id, draft]));
  let record = drafts.get(route.id);
  if (creating) {
    try {
      record = await store.createDraft({ questionId: route.questionId });
      drafts.set(record.id, record);
    } catch (error) {
      if (error.code !== 'validation' || error.field !== 'questionId') throw error;
      const notice = element('section', { className: 'panel' });
      notice.append(element('h2', { text: '問いが見つかりません' }),
        element('p', { text: error.message }), linkTo(questionsRoute, '問い帳へ戻る'));
      container.append(notice);
      return;
    }
  } else if (route.id && !record) {
    container.append(missingDetail(screen));
    return;
  }

  const questions = new Map(questionRecords.map(question => [question.id, question]));
  const layout = element('div', { className: record ? 'collection-layout with-editor' : 'collection-layout' });
  const sidebar = element('aside', { className: 'collection-sidebar compose-sidebar' });
  draftList(sidebar, drafts, questions, record?.id);
  layout.append(sidebar);
  container.append(layout);
  if (!record) return;

  const view = editor({
    record, store, navigate, questions,
    fragments: new Map(fragmentRecords.map(fragment => [fragment.id, fragment])),
    onSaved(updated) {
      if (updated.status === 'draft') drafts.set(updated.id, updated);
      else drafts.delete(updated.id);
      draftList(sidebar, drafts, questions, record.id);
    },
  });
  layout.append(view.layout);
  return { ...view, route: creating ? detailRoute(record.id) : undefined };
}
