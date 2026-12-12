import { DataError } from '../data/db.js';
import { localDate } from '../domain/dates.js';
import { canOpenLetter } from '../domain/model.js';
import { validateReplyBody } from '../domain/validation.js';
import { letterRoute } from '../router.js';
import { createAutosave, SAVE_LABELS } from '../ui/autosave.js';
import { confirmAction } from '../ui/dialog.js';
import { element, plainText, showFieldErrors } from '../ui/dom.js';
import { button, field, linkTo, missingDetail } from './collections.js';
import { dateText, mountLetterDetail } from './letter-detail.js';

const listRoute = { screen: 'mailbox' };
const groups = [
  ['waiting', '開封待ち', '開封日を待っている手紙はありません。'],
  ['ready', '開封できます', '開封できる手紙はありません。'],
  ['opened', '返事待ち', '返事を待っている手紙はありません。'],
];

function mailboxGroup(letter, today) {
  if (letter.status === 'opened') return 'opened';
  if (letter.status === 'sealed') return canOpenLetter(letter, today) ? 'ready' : 'waiting';
  return null;
}

function envelope() {
  const node = element('span', { className: 'envelope' });
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function showGroups(container, letters, today, activeId) {
  const sorted = letters.filter(letter => mailboxGroup(letter, today))
    .sort((a, b) => (a.openingDate ?? '').localeCompare(b.openingDate ?? '')
      || (a.sealedAt ?? '').localeCompare(b.sealedAt ?? '') || a.id.localeCompare(b.id));
  container.replaceChildren(...groups.map(([key, title, empty]) => {
    const panel = element('section', { className: 'panel mailbox-group' });
    panel.append(element('h2', { text: title }));
    const records = sorted.filter(letter => mailboxGroup(letter, today) === key);
    if (!records.length) {
      panel.append(element('p', { text: empty }));
      return panel;
    }
    const list = element('ul', { className: 'collection-list' });
    for (const letter of records) {
      const item = element('li');
      const date = letter.openingDate ?? '日付不明';
      const link = linkTo(letterRoute(letter), `開封日　${date}`, 'action-link mailbox-letter');
      if (key !== 'opened') link.prepend(envelope());
      if (letter.id === activeId) link.setAttribute('aria-current', 'page');
      item.append(link);
      list.append(item);
    }
    panel.append(list);
    return panel;
  }));
}

function readLetterAndReply(store, id) {
  return store.transaction(['letters', 'replies'], 'readonly', access =>
    Promise.all([access.get('letters', id), access.get('replies', id)]));
}

function mountReply(container, { store, letter, reply, navigate }) {
  const form = element('form', { className: 'panel collection-editor reply-editor' });
  form.noValidate = true;
  const body = field('body', '返事の本文', 'textarea');
  body.input.rows = 12;
  body.input.required = true;
  body.input.value = reply?.body ?? '';
  const submit = button('返事を保存', 'primary');
  submit.type = 'submit';
  const retry = button('書きかけの保存を再試行');
  const reload = button('現在の保存内容を読み直す');
  const discard = button('入力を破棄して往復書簡へ');
  const status = element('p', { text: reply ? SAVE_LABELS.saved : '' });
  status.setAttribute('role', 'status');
  const alert = element('p', { className: 'field-error' });
  alert.setAttribute('role', 'alert');
  const summary = element('div');
  const actions = element('div', { className: 'collection-actions' });
  actions.append(submit, retry, reload, discard);
  form.append(element('h2', { text: '返事を書く' }), body.wrapper, status, actions, alert, summary);
  container.append(form);

  let busy;
  let conflict;
  let finished = false;
  retry.hidden = reload.hidden = discard.hidden = true;

  function bodyError(message = '', focus = false) {
    return showFieldErrors([{ ...body, message }], { focus });
  }

  function report(error, focus = false) {
    if (error.code === 'conflict') conflict = error;
    bodyError(error.field === 'body' ? error.message : '', focus);
    alert.textContent = error.field === 'body' ? '' : (error.message || SAVE_LABELS.error);
    reload.hidden = !conflict || finished;
    retry.hidden = Boolean(conflict) || finished || !autosave.hasPendingChanges();
  }

  const autosave = createAutosave({
    async save(value) {
      if (conflict) throw conflict;
      reply = await store.saveReplyDraft(letter.id, value, reply?.revision ?? null);
    },
    onStatus(state, { label, error }) {
      status.textContent = label;
      if (error) report(error);
      if (state === 'saved') {
        bodyError();
        alert.textContent = '';
        retry.hidden = true;
      }
    },
  });

  function updateControls() {
    body.input.readOnly = Boolean(busy) || finished;
    submit.disabled = Boolean(busy) || finished;
    retry.disabled = reload.disabled = discard.disabled = Boolean(busy);
  }

  async function perform(operation) {
    if (busy) return;
    busy = Promise.resolve().then(operation);
    updateControls();
    try {
      return await busy;
    } catch (error) {
      report(error, true);
    } finally {
      busy = null;
      updateControls();
    }
  }

  body.input.addEventListener('input', () => {
    bodyError();
    if (!conflict) {
      alert.textContent = '';
      status.textContent = SAVE_LABELS.saving;
    }
    autosave.schedule(body.input.value);
  });
  retry.addEventListener('click', () => perform(() => autosave.retry()));
  reload.addEventListener('click', () => perform(async () => {
    // Stop any queued retry against the old revision before reading the latest copy.
    await autosave.flush().catch(() => {});
    const [latest, latestReply] = await readLetterAndReply(store, letter.id);
    if (!latest || !['opened', 'replied'].includes(latest.status)) {
      alert.textContent = '手紙の保存内容を確認できません。返事の入力はこの画面に残っています。';
      return;
    }
    letter = latest;
    reply = latestReply;
    conflict = null;
    reload.hidden = true;
    summary.className = 'collection-citation';
    summary.replaceChildren(element('p', { text: '現在の保存内容' }),
      reply ? plainText(reply.body) : element('p', { text: '保存された返事はありません。' }));
    if (letter.status === 'replied') {
      finished = true;
      alert.textContent = '別のタブで返事が確定されました。入力した本文はこの画面で選択できます。';
      if (autosave.hasPendingChanges()) discard.hidden = false;
      else summary.append(linkTo(letterRoute(letter), '往復書簡で読む'));
    } else {
      alert.textContent = '現在の保存内容を読み直しました。入力と見比べてから保存できます。';
      retry.hidden = !autosave.hasPendingChanges();
    }
  }));
  discard.addEventListener('click', async () => {
    const confirmed = await perform(() => confirmAction({
      title: '入力した返事を破棄しますか？',
      message: 'この画面の未保存の入力を破棄し、確定済みの返事を開きます。',
      actionLabel: '入力を破棄する', trigger: discard,
    }));
    if (!confirmed) return;
    autosave.dispose();
    discard.hidden = true;
    summary.append(linkTo(letterRoute(letter), '往復書簡で読む'));
    navigate(letterRoute(letter));
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (finished || busy) return;
    const saved = await perform(async () => {
      await autosave.flush();
      const value = body.input.value;
      if (!bodyError(validateReplyBody(value, { required: true }), true)) return;
      if (conflict) throw conflict;
      letter = await store.finalizeReply(letter.id, value, letter.revision, reply?.revision ?? null);
      finished = true;
      status.textContent = '返事を保存しました。';
      alert.textContent = '';
      summary.replaceChildren(linkTo(letterRoute(letter), '往復書簡で読む'));
      return letter;
    });
    if (saved && form.isConnected) navigate(letterRoute(saved));
  });

  return {
    async flush() {
      await busy;
      if (finished && autosave.hasPendingChanges()) {
        throw new DataError('conflict', { message: '別のタブで返事が確定されました。入力を確認してください。' });
      }
      await autosave.flush();
    },
    hasPendingChanges: () => Boolean(busy) || autosave.hasPendingChanges(),
    dispose: autosave.dispose,
  };
}

export async function mount(container, { route, store, navigate }) {
  const letters = await store.listLetters();
  let letter = letters.find(record => record.id === route.id);
  let reply;
  if (letter?.status === 'opened') [letter, reply] = await readLetterAndReply(store, letter.id);

  const heading = element('header', { className: 'screen-heading' });
  const copy = element('div');
  const title = element('h1', { text: '郵便箱' });
  title.tabIndex = -1;
  copy.append(title, element('p', { text: '手紙を受け取り、今の自分から返事を書く場所。' }));
  heading.append(copy, envelope());
  const content = element('div', { className: 'mailbox-content' });
  container.append(heading, content);

  let views = [];
  let opening;
  let sealedControls;
  let displayedDate;

  function renderGroups(today) {
    if (!sealedControls && route.id) return;
    const groupList = sealedControls?.groupList ?? content;
    showGroups(groupList, letters, today, letter?.id);
    if (sealedControls) {
      sealedControls.open.hidden = !canOpenLetter(letter, today);
      sealedControls.open.disabled = Boolean(opening) || !sealedControls.reload.hidden;
    }
    displayedDate = today;
  }

  function refreshDate() {
    const today = localDate();
    if (today !== displayedDate) renderGroups(today);
  }

  function showDetail({ focus = false } = {}) {
    sealedControls = null;
    content.replaceChildren();
    if (!route.id) {
      content.className = 'mailbox-groups';
      renderGroups(localDate());
      return;
    }
    content.className = 'mailbox-content';
    if (!letter || letter.status === 'draft') {
      content.append(missingDetail('mailbox'));
      return;
    }

    const back = linkTo(listRoute, '郵便箱の一覧へ戻る');
    content.append(back);
    if (letter.status === 'replied') {
      const panel = element('section', { className: 'panel' });
      panel.append(element('h2', { text: '返事済みの手紙' }),
        linkTo(letterRoute(letter), '往復書簡で読む'));
      content.append(panel);
      return;
    }
    if (letter.status === 'opened') {
      const columns = element('div', { className: 'letter-columns' });
      views = [mountLetterDetail(columns, { letter, store }), mountReply(columns, { store, letter, reply, navigate })];
      content.append(columns);
      if (focus) {
        const detailTitle = columns.querySelector('h2');
        detailTitle.tabIndex = -1;
        detailTitle.focus();
      }
      return;
    }

    const layout = element('div', { className: 'mailbox-sealed-layout' });
    const groupList = element('aside', { className: 'mailbox-groups' });
    const panel = element('section', { className: 'panel sealed-letter' });
    const open = button('開封する', 'primary');
    const reload = button('現在の保存内容を読み直す');
    const alert = element('p', { className: 'field-error' });
    alert.setAttribute('role', 'alert');
    reload.hidden = true;
    panel.append(element('h2', { text: '封筒' }), envelope(),
      dateText('開封日', letter.openingDate), open, alert, reload);
    layout.append(groupList, panel);
    content.append(layout);
    sealedControls = { groupList, open, reload };
    renderGroups(localDate());
    if (focus) {
      const detailTitle = panel.querySelector('h2');
      detailTitle.tabIndex = -1;
      detailTitle.focus();
    }

    async function perform(operation) {
      if (opening) return;
      open.disabled = reload.disabled = true;
      opening = Promise.resolve().then(operation);
      try {
        await opening;
        const index = letters.findIndex(record => record.id === route.id);
        if (letter) letters[index] = letter;
        else letters.splice(index, 1);
        showDetail({ focus: true });
      } catch (error) {
        alert.textContent = error.message;
        if (error.code === 'conflict') reload.hidden = false;
      } finally {
        opening = null;
        reload.disabled = false;
        if (sealedControls?.open === open) {
          refreshDate();
          open.disabled = !reload.hidden;
        }
      }
    }

    open.addEventListener('click', () => {
      const today = localDate();
      if (today !== displayedDate) renderGroups(today);
      if (!canOpenLetter(letter, today)) {
        alert.textContent = '開封日を迎えると開封できます。';
        return;
      }
      perform(async () => { letter = await store.openLetter(letter.id, letter.revision); });
    });
    reload.addEventListener('click', () => perform(async () => {
      [letter, reply] = await readLetterAndReply(store, route.id);
    }));
  }

  function onVisibility() {
    if (document.visibilityState === 'visible') refreshDate();
  }
  showDetail();
  document.addEventListener('visibilitychange', onVisibility);
  return {
    async flush() {
      try {
        await opening;
      } catch {
        // The envelope shows the error and can be left without saving.
      }
      for (const view of views) await view.flush();
    },
    hasPendingChanges: () => Boolean(opening) || views.some(view => view.hasPendingChanges()),
    dispose() {
      document.removeEventListener('visibilitychange', onVisibility);
      views.forEach(view => view.dispose());
    },
  };
}
