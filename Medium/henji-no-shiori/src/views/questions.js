import { letterRoute } from '../router.js';
import { element, plainText } from '../ui/dom.js';
import {
  button, collectionHeading, createEditor, field, linkTo, missingDetail,
  readTags, renderList, tagList, tagsField,
} from './collections.js';

const screen = 'questions';
const listRoute = { screen };
const filterState = { tag: '' };

function citationView(source, letter) {
  const citation = element('div', { className: 'collection-citation' });
  const label = source.part === 'reply' ? '返事からの引用' : '手紙からの引用';
  citation.append(element('p', { text: label }), plainText(source.excerpt));
  citation.append(letter ? linkTo(letterRoute(letter), '引用元を開く')
    : element('p', { text: '引用元が見つかりません。' }));
  return citation;
}

async function listOptions(store, onSelect) {
  const records = await store.listQuestions();
  records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  const citations = new Map();
  await Promise.all(records.filter(record => record.source).map(async record => {
    citations.set(record.id, await store.getQuestionSource(record.source));
  }));
  return {
    records, citations,
    empty: '問いがまだありません。手紙に使いたい問いを追加できます。',
    item(card, record) {
      const text = plainText(record.text);
      text.classList.add('question-text');
      card.append(text);
      if (record.tags.length) card.append(tagList(record.tags));
      if (record.source) card.append(citationView(record.source, citations.get(record.id)));
      const actions = element('div', { className: 'collection-actions' });
      if (onSelect) {
        const select = button('この問いを選ぶ', 'primary');
        select.addEventListener('click', () => onSelect(record));
        actions.append(select);
      } else {
        actions.append(linkTo({ screen: 'compose', questionId: record.id }, 'この問いで書く', 'action-link'),
          linkTo({ screen, id: record.id }, '編集'));
      }
      card.append(actions);
    },
  };
}

function questionEditor({ store, record, source, sourceLetter, onSaved, onCancel }) {
  let current = record;
  const question = field('text', '問い', 'textarea');
  question.input.rows = 4;
  question.input.required = true;
  question.input.value = record?.text ?? source?.excerpt ?? '';
  const tags = tagsField(record?.tags);
  const fields = [question, tags];
  if (source) {
    const excerpt = field('source', '引用原文', 'textarea');
    excerpt.input.rows = 3;
    excerpt.input.readOnly = true;
    excerpt.input.value = source.excerpt ?? '';
    fields.push(excerpt);
  }

  const editor = createEditor({
    title: current ? '問いを編集' : source ? '引用から問いを追加' : '問いを追加',
    fields, onSaved, onCancel,
    save() {
      return store.saveQuestion({
        id: current?.id, text: question.input.value, tags: readTags(tags.input), source,
      }, current?.revision).then(saved => {
        current = saved;
        return saved;
      });
    },
    async reload() {
      const latest = current && await store.getQuestion(current.id);
      if (!latest) return null;
      current = latest;
      const summary = element('div', { className: 'collection-citation' });
      summary.append(plainText(latest.text), tagList(latest.tags));
      return summary;
    },
  });
  if (record?.source) editor.form.prepend(citationView(record.source, sourceLetter));
  return editor;
}

export async function renderPicker(container, { store, onSelect, onCancel }) {
  const options = await listOptions(store, onSelect);
  return renderList(container, { ...options, onCancel,
    action: options.records.length ? null : linkTo({ screen, id: 'new' }, '問いを追加') });
}

export function renderQuoteForm(container, { store, source, onSaved, onCancel }) {
  const editor = questionEditor({ store, source: { ...source }, onSaved, onCancel });
  container.replaceChildren(editor.form);
  return editor;
}

export async function mount(container, { route, store, navigate }) {
  container.append(collectionHeading(screen, '未来の自分にたずねたいことを残す場所。'));
  const options = await listOptions(store);
  const record = options.records.find(question => question.id === route.id);
  const editing = route.id === 'new' || Boolean(record);
  if (route.id && !editing) {
    container.append(missingDetail(screen));
    return;
  }

  const layout = element('div', { className: editing ? 'collection-layout with-editor' : 'collection-layout' });
  const list = element('div', { className: 'collection-sidebar' });
  const listing = renderList(list, { ...options, filterState,
    action: linkTo({ screen, id: 'new' }, '問いを追加', 'action-link primary') });
  layout.append(list);
  container.append(layout);
  if (!editing) return listing;

  const back = () => navigate(listRoute);
  const editor = questionEditor({ store, record, sourceLetter: options.citations.get(record?.id),
    onSaved: back, onCancel: back });
  layout.append(editor.form);
  return { ...editor, dispose: listing.dispose };
}
