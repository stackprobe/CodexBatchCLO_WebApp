import { listQuestionNotes } from '../db.js';
import { reviewStatus, reviewStatusLabels } from '../model.js';
import { noteLabel } from './reread.js';

const defaults = { status: reviewStatus.open, documentId: '', tag: '', heading: '' };

export function renderQuestions(root, { state, navigate, back }) {
  const filters = state.filters ??= { ...defaults };
  const section = document.createElement('section');
  section.className = 'route-panel questions';
  section.setAttribute('aria-labelledby', 'questions-title');
  section.innerHTML = `
    <header class="questions-header">
      <h1 id="questions-title">問いの一覧</h1>
      <button type="button" class="button secondary" data-back>← 戻る</button>
    </header>
    <form class="question-filters" aria-label="問いを絞り込む" hidden>
      <label>資料<select name="documentId"></select></label>
      <label>タグ<select name="tag"></select></label>
      <label>状態<select name="status">
        <option value="open">未解決</option>
        <option value="resolved">解決済み</option>
        <option value="">すべての状態</option>
      </select></label>
      <label>見出しを検索<input type="search" name="heading"></label>
      <button type="button" class="button secondary" data-clear hidden>絞り込みを解除</button>
    </form>
    <p class="questions-status" role="status"></p>
    <button type="button" class="button secondary" data-retry hidden>再読み込み</button>
    <ol class="question-results" aria-label="問いの検索結果" hidden></ol>`;
  root.replaceChildren(section);
  const form = section.querySelector('form');
  const results = section.querySelector('ol');
  const status = section.querySelector('.questions-status');
  const retry = section.querySelector('[data-retry]');
  const clear = form.querySelector('[data-clear]');
  let questions = [];
  let disposed = false;

  function renderResults() {
    const heading = filters.heading;
    const matches = questions.filter(note =>
      (!filters.documentId || note.documentId === filters.documentId) &&
      (!filters.tag || note.tags.includes(filters.tag)) &&
      (!filters.status || note.reviewStatus === filters.status) &&
      (!heading || (note.heading || '').includes(heading)));
    results.replaceChildren(...matches.map(questionRow));
    results.hidden = !matches.length;
    clear.hidden = !filters.documentId && !filters.tag && !filters.heading && !filters.status;
    if (!questions.length) {
      status.textContent = '問いはまだありません。書き込みや読み返しでメモを選び、「見直したい」を押してください。';
    } else if (!matches.length) {
      status.textContent = '条件に一致する問いはありません。「絞り込みを解除」で、すべての問いを表示できます。';
    } else {
      status.textContent = `${matches.length}件`;
    }
  }

  function questionRow(note) {
    const row = document.createElement('li');
    const open = document.createElement('button');
    open.className = 'question-result';
    open.type = 'button';
    open.disabled = !note.documentId;
    open.addEventListener('click', () => navigate({
      screen: 'reread', documentId: note.documentId, pageId: note.pageId, layerId: note.layerId, noteId: note.id,
    }));
    const title = document.createElement('strong');
    title.textContent = noteLabel(note);
    const location = document.createElement('span');
    location.textContent = note.documentId
      ? `${note.documentName} · ${note.pageNumber}ページ目`
      : '参照先の資料またはページが見つかりません。';
    const meta = document.createElement('span');
    meta.textContent = `${reviewStatusLabels[note.reviewStatus]} · 返答 ${note.replyCount}件`;
    open.append(title, location, meta);
    row.append(open);
    return row;
  }

  function applyFilters() {
    for (const [field, value] of Object.entries(filters)) form.elements.namedItem(field).value = value;
    renderResults();
  }

  async function load() {
    retry.hidden = true;
    status.textContent = '問いを読み込んでいます…';
    try {
      const data = await listQuestionNotes();
      if (disposed) return;
      questions = data.questions;
      form.elements.documentId.replaceChildren(new Option('すべての資料', ''),
        ...data.documents.map(({ name, id }) => new Option(name, id)));
      const tags = [...new Set(questions.flatMap(note => note.tags))].sort((a, b) => a.localeCompare(b, 'ja'));
      form.elements.tag.replaceChildren(new Option('すべてのタグ', ''), ...tags.map(tag => new Option(tag, tag)));
      for (const field of ['documentId', 'tag']) {
        const select = form.elements.namedItem(field);
        if (![...select.options].some(option => option.value === filters[field])) {
          select.append(new Option(filters[field], filters[field]));
        }
      }
      applyFilters();
      form.hidden = !questions.length;
    } catch {
      if (disposed) return;
      status.textContent = '問いを読み込めませんでした。もう一度お試しください。';
      retry.hidden = false;
    }
  }

  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('input', ({ target }) => {
    filters[target.name] = target.value;
    renderResults();
  });
  clear.addEventListener('click', () => {
    Object.assign(filters, { ...defaults, status: '' });
    applyFilters();
    form.elements.status.focus();
  });
  retry.addEventListener('click', load);
  section.querySelector('[data-back]').addEventListener('click', back);
  load();
  return { dispose() { disposed = true; } };
}
