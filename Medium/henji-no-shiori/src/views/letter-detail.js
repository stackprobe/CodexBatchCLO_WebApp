import { validateExcerpt } from '../domain/validation.js';
import { element, plainText, showFieldErrors } from '../ui/dom.js';
import { button, field, linkTo } from './collections.js';
import { fragmentContent } from './fragments.js';
import { renderQuoteForm } from './questions.js';

export function dateText(label, value) {
  const line = element('p', { text: `${label}　` });
  if (!value) {
    line.textContent += '日付不明';
    return line;
  }
  const date = element('time', { text: value });
  date.dateTime = value;
  line.append(date);
  return line;
}

export function mountQuote(container, { store, letterId, part, text, body }) {
  const partLabel = part === 'reply' ? '返事' : '手紙';
  const controls = element('div', { className: 'letter-quote' });
  controls.append(element('h3', { text: `${partLabel}の一節を問いにする` }));
  const excerpt = field('excerpt', `${partLabel}から引用する一節`, 'textarea');
  excerpt.input.rows = 3;
  const useSelection = button('選択した本文を使う');
  const start = button('引用から問いを書く');
  const actions = element('div', { className: 'collection-actions' });
  actions.append(useSelection, start);
  controls.append(excerpt.wrapper, actions);
  const formHost = element('div');
  const feedback = element('div');
  feedback.setAttribute('role', 'status');
  container.append(controls, formHost, feedback);

  let selectedText = '';
  let quoteForm;
  function rememberSelection() {
    const selection = document.getSelection();
    if (selection && !selection.isCollapsed
        && body.contains(selection.anchorNode) && body.contains(selection.focusNode)) {
      selectedText = selection.toString();
    }
  }
  function showError(message = '') {
    showFieldErrors([{ ...excerpt, message }]);
  }
  document.addEventListener('selectionchange', rememberSelection);
  useSelection.addEventListener('click', () => {
    rememberSelection();
    if (!selectedText.trim()) {
      showError('本文の一節を選択するか、引用する一節を入力してください。');
      return;
    }
    excerpt.input.value = selectedText;
    showError();
    excerpt.input.focus();
  });
  excerpt.input.addEventListener('input', () => showError());

  function closeForm() {
    quoteForm = null;
    formHost.replaceChildren();
    controls.hidden = false;
    start.focus();
  }
  start.addEventListener('click', () => {
    // A textarea normalizes line endings. Keep the original characters in the citation.
    const value = excerpt.input.value;
    const startIndex = text.replace(/\r\n?/g, '\n').indexOf(value);
    let original = value;
    if (!text.includes(value) && startIndex >= 0 && text.includes('\r')) {
      const lines = [...text.matchAll(/\r\n?|[^\r]/g)];
      original = lines.slice(startIndex, startIndex + value.length).map(match => match[0]).join('');
    }
    const message = validateExcerpt(original)
      || (!text.includes(original) && `指定した一節が${partLabel}の本文に見つかりません。`);
    showError(message);
    if (message) return;

    controls.hidden = true;
    feedback.replaceChildren();
    quoteForm = renderQuoteForm(formHost, {
      store, source: { letterId, part, excerpt: original },
      onCancel: closeForm,
      onSaved(question) {
        closeForm();
        feedback.append(element('p', { text: '問いを保存しました。' }),
          linkTo({ screen: 'questions', id: question.id }, '保存した問いを開く'));
      },
    });
    quoteForm.form.querySelector('textarea').focus();
  });

  return {
    flush: () => quoteForm?.flush(),
    hasPendingChanges: () => Boolean(quoteForm?.hasPendingChanges()),
    dispose() {
      document.removeEventListener('selectionchange', rememberSelection);
    },
  };
}

export function mountLetterDetail(container, { letter, store }) {
  if (!['opened', 'replied'].includes(letter.status)) return;
  const paper = element('article', { className: 'panel letter-paper' });
  paper.append(element('h2', { text: '元の手紙' }));
  if (letter.sealedDate) paper.append(dateText('封をした日', letter.sealedDate));
  if (letter.openedDate) paper.append(dateText('開いた日', letter.openedDate));
  paper.append(element('h3', { text: '元の問い' }),
    plainText(letter.questionSnapshot?.text ?? '問いの記録が見つかりません。'));
  const body = plainText(letter.body);
  paper.append(element('h3', { text: '手紙の本文' }), body);

  const attachments = element('section', { className: 'letter-attachments' });
  attachments.append(element('h3', { text: '同封したかけら' }));
  const releases = [];
  const snapshots = letter.fragmentSnapshots ?? [];
  if (snapshots.length) {
    const list = element('ul', { className: 'collection-list' });
    for (const fragment of snapshots) {
      const item = element('li', { className: 'collection-card' });
      const release = fragmentContent(item, fragment, 'photo-preview');
      if (release) releases.push(release);
      list.append(item);
    }
    attachments.append(list);
  } else {
    attachments.append(element('p', { text: '同封したかけらはありません。' }));
  }
  paper.append(attachments);
  container.append(paper);
  const quote = mountQuote(paper, { store, letterId: letter.id, part: 'letter', text: letter.body, body });
  return {
    flush: quote.flush,
    hasPendingChanges: quote.hasPendingChanges,
    dispose() {
      quote.dispose();
      releases.forEach(release => release());
    },
  };
}
