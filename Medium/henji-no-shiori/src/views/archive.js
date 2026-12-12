import { letterRoute } from '../router.js';
import { element, plainText } from '../ui/dom.js';
import { button, collectionHeading, field, linkTo, missingDetail } from './collections.js';
import { dateText, mountLetterDetail, mountQuote } from './letter-detail.js';

const screen = 'archive';
let searchText = '';

function showList(container, records, activeId) {
  const search = field('query', '問い・手紙・返事を検索', 'input', 'search');
  search.input.value = searchText;
  const reset = button('検索を解除');
  const tools = element('div', { className: 'panel archive-search' });
  tools.append(search.wrapper, reset);
  const results = element('div');
  const count = element('p', { className: 'visually-hidden' });
  count.setAttribute('role', 'status');
  container.append(tools, count, results);

  function refresh() {
    searchText = search.input.value;
    const query = searchText.trim();
    reset.hidden = !searchText;
    const visible = query ? records.filter(({ letter, reply }) =>
      [letter.questionSnapshot?.text, letter.body, reply?.body].some(text => text?.includes(query))) : records;
    count.textContent = `${visible.length}件を表示しています。`;
    if (!visible.length) {
      const message = records.length
        ? '検索語に一致する書簡はありません。検索を解除すると全件を表示できます。'
        : '往復書簡はまだありません。郵便箱で返事を保存すると、ここに表示されます。';
      const panel = element('div', { className: 'panel' });
      panel.append(element('p', { text: message }));
      results.replaceChildren(panel);
      return;
    }

    const list = element('ul', { className: 'collection-list' });
    for (const { letter, reply } of visible) {
      const card = element('li', { className: 'panel collection-card archive-card' });
      const link = linkTo(letterRoute(letter), letter.questionSnapshot?.text ?? '書簡を読む');
      if (letter.id === activeId) link.setAttribute('aria-current', 'page');
      card.append(link, dateText('返事を書いた日', reply?.savedDate));
      list.append(card);
    }
    results.replaceChildren(list);
  }

  search.input.addEventListener('input', refresh);
  reset.addEventListener('click', () => {
    search.input.value = '';
    refresh();
    search.input.focus();
  });
  refresh();
}

function relatedLink(letter) {
  const state = { sealed: '封筒', opened: '返事待ち', replied: '往復書簡' }[letter.status];
  const date = letter.status === 'sealed' ? letter.openingDate : letter.sealedDate;
  const prefix = letter.status === 'sealed' ? '開封日' : '封をした日';
  return linkTo(letterRoute(letter), `${state}を開く（${prefix} ${date ?? '不明'}）`, 'action-link');
}

function showRelations(container, letter, letters, replies) {
  const related = element('section', { className: 'panel archive-relations' });
  related.append(element('h2', { text: '前後の手紙' }));
  const sent = letters.filter(record => ['sealed', 'opened', 'replied'].includes(record.status));
  const previous = element('div', { className: 'archive-relation' });
  previous.append(element('h3', { text: '前の手紙' }));
  const source = letter.questionSnapshot?.source;
  if (source) {
    const parent = sent.find(record => record.id === source.letterId);
    const citation = element('div', { className: 'collection-citation' });
    const label = source.part === 'reply' ? '返事からの引用' : '手紙からの引用';
    citation.append(element('p', { text: label }), plainText(source.excerpt));
    previous.append(citation);
    if (parent) previous.append(relatedLink(parent));
    if (!parent || (source.part === 'reply' && !replies.has(parent.id))) {
      previous.append(element('p', { text: '引用元が見つかりません。' }));
    }
  } else {
    previous.append(element('p', { text: '前の手紙はありません。' }));
  }

  const next = element('div', { className: 'archive-relation' });
  next.append(element('h3', { text: '次の手紙' }));
  const children = sent.filter(record => record.questionSnapshot?.source?.letterId === letter.id)
    .sort((a, b) => (a.sealedAt ?? '').localeCompare(b.sealedAt ?? '') || a.id.localeCompare(b.id));
  if (children.length) {
    const list = element('ul', { className: 'collection-list' });
    for (const child of children) {
      const item = element('li');
      item.append(relatedLink(child));
      list.append(item);
    }
    next.append(list);
  } else {
    next.append(element('p', { text: '次の手紙はありません。' }));
  }
  related.append(previous, next);
  container.append(related);
}

export async function mount(container, { route, store }) {
  const [letters, savedReplies] = await store.transaction(['letters', 'replies'], 'readonly', access =>
    Promise.all([access.list('letters'), access.list('replies')]));
  const replies = new Map(savedReplies.filter(reply => reply.savedAt).map(reply => [reply.letterId, reply]));
  const records = letters.filter(letter => letter.status === 'replied')
    .map(letter => ({ letter, reply: replies.get(letter.id) }))
    .sort((a, b) => (b.reply?.savedAt ?? b.letter.repliedAt ?? '').localeCompare(
      a.reply?.savedAt ?? a.letter.repliedAt ?? '') || a.letter.id.localeCompare(b.letter.id));

  container.append(collectionHeading(screen, '手紙と返事を読み返し、次の問いを見つける場所。'));
  const selected = records.find(({ letter }) => letter.id === route.id);
  if (route.id && !selected) {
    container.append(missingDetail(screen));
    return;
  }

  const layout = element('div', { className: selected ? 'archive-layout with-editor' : 'archive-layout' });
  const list = element('section', { className: 'collection-sidebar archive-list' });
  list.setAttribute('aria-label', '書簡一覧');
  showList(list, records, route.id);
  layout.append(list);
  container.append(layout);
  if (!selected) return;

  const { letter, reply } = selected;
  const detail = element('div', { className: 'archive-detail' });
  detail.append(linkTo({ screen }, '往復書簡の一覧へ戻る', 'action-link'));
  const columns = element('div', { className: 'letter-columns' });
  const views = [mountLetterDetail(columns, { letter, store })];
  const response = element('article', { className: 'panel letter-paper' });
  response.append(element('h2', { text: '返事' }), dateText('返事を書いた日', reply?.savedDate));
  if (reply) {
    const body = plainText(reply.body);
    response.append(body);
    views.push(mountQuote(response, { store, letterId: letter.id, part: 'reply', text: reply.body, body }));
  } else {
    response.append(element('p', { text: '確定した返事の記録が見つかりません。' }));
  }
  columns.append(response);
  detail.append(columns);
  showRelations(detail, letter, letters, replies);
  layout.append(detail);

  return {
    async flush() {
      for (const view of views) await view.flush();
    },
    hasPendingChanges: () => views.some(view => view.hasPendingChanges()),
    dispose() {
      views.forEach(view => view.dispose());
    },
  };
}
