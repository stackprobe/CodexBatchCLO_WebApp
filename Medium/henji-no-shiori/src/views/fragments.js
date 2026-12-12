import { DataError } from '../data/db.js';
import { localDate } from '../domain/dates.js';
import { confirmAction } from '../ui/dialog.js';
import { element, plainText, showFieldErrors } from '../ui/dom.js';
import { renderPhoto, validatePhoto } from '../ui/images.js';
import {
  button, collectionHeading, createEditor, field, linkTo, missingDetail,
  readTags, renderList, tagList, tagsField,
} from './collections.js';

const screen = 'fragments';
const listRoute = { screen };
const filterState = { tag: '' };

export function fragmentContent(container, record, photoClass) {
  const date = element('time', { text: record.recordedDate });
  date.dateTime = record.recordedDate;
  container.append(date);
  if (record.note) container.append(plainText(record.note));
  if (record.tags.length) container.append(tagList(record.tags));
  if (record.image) {
    const photo = element('div', { className: photoClass });
    container.append(photo);
    return renderPhoto(photo, record.image);
  }
}

async function listOptions(store, onSelect) {
  const records = await store.listFragments();
  records.sort((a, b) => b.recordedDate.localeCompare(a.recordedDate)
    || b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  return {
    records,
    empty: 'かけらがまだありません。メモや写真を追加できます。',
    item(card, record) {
      const release = fragmentContent(card, record, 'photo-thumbnail');
      if (onSelect) {
        const select = button('このかけらを選ぶ', 'primary');
        select.addEventListener('click', () => onSelect(record));
        card.append(select);
      } else {
        card.append(linkTo({ screen, id: record.id }, '詳細・編集'));
      }
      return release;
    },
  };
}

function photoField(initialImage, markDirty) {
  const control = field('image', '写真（任意、JPEG・PNG・WebP、10 MiBまで）', 'input', 'file');
  const { input, wrapper } = control;
  input.accept = 'image/jpeg,image/png,image/webp';
  const preview = element('div', { className: 'photo-preview' });
  const fileName = element('p', { className: 'plain-text' });
  const status = element('p');
  status.setAttribute('role', 'status');
  const remove = button('写真を取り外す');
  const keep = button('写真の選択を取り消す');
  const actions = element('div', { className: 'collection-actions' });
  actions.append(remove, keep);
  wrapper.append(status, preview, fileName, actions);

  let image = initialImage ?? null;
  let release;
  let pending;
  let error = '';
  let edited = false;
  let disposed = false;

  function showPhoto() {
    release?.();
    release = renderPhoto(preview, image, { alt: '選択中の写真' });
    fileName.textContent = image?.fileName ?? '';
    remove.hidden = !image;
  }
  function showError(message, focus = false) {
    error = message;
    showFieldErrors([{ ...control, message }], { focus });
    keep.hidden = !message;
  }

  input.addEventListener('change', () => {
    const file = input.files[0];
    if (!file) return;
    input.value = '';
    markDirty();
    showError('');
    status.textContent = '写真を確認しています。';
    const reading = validatePhoto(file).then(result => {
      if (disposed || pending !== reading) return;
      pending = null;
      status.textContent = '';
      if (result.error) {
        showError(result.error, wrapper.contains(document.activeElement));
      } else {
        image = result.image;
        edited = true;
        showPhoto();
      }
    });
    pending = reading;
  });
  remove.addEventListener('click', () => {
    pending = null;
    image = null;
    edited = true;
    status.textContent = '';
    showError('');
    showPhoto();
    markDirty();
    input.focus();
  });
  keep.addEventListener('click', () => {
    showError('');
    input.focus();
  });

  showPhoto();
  showError('');
  return {
    control,
    async read() {
      await pending;
      if (error) {
        const invalid = new DataError('validation', { message: error });
        invalid.field = 'image';
        throw invalid;
      }
      return image;
    },
    updateSaved(savedImage) {
      if (!edited) {
        image = savedImage;
        showPhoto();
      }
    },
    dispose() {
      disposed = true;
      release?.();
    },
  };
}

async function confirmDeletion(store, record, trigger) {
  let changed = false;
  while (true) {
    const drafts = await store.listFragmentDrafts(record.id);
    const effect = drafts.length
      ? `このかけらを棚から削除すると、参照中の下書き${drafts.length}件からも外れます。`
      : 'このかけらを棚から削除します。';
    const confirmed = await confirmAction({
      title: 'かけらを削除しますか？', actionLabel: '削除する', trigger,
      message: changed ? `参照中の下書きに変更がありました。\n${effect}` : effect,
    });
    if (!confirmed) return false;
    try {
      await store.deleteFragment(record.id, record.revision, drafts);
      return true;
    } catch (error) {
      if (error.code !== 'references-changed') throw error;
      changed = true;
    }
  }
}

function fragmentEditor({ store, record, back }) {
  let current = record;
  const date = field('recordedDate', '記録日', 'input', 'date');
  date.input.required = true;
  date.input.value = record?.recordedDate ?? localDate();
  const note = field('note', 'メモ（写真とどちらか一方でも可）', 'textarea');
  note.input.rows = 5;
  note.input.value = record?.note ?? '';
  const tags = tagsField(record?.tags);
  const photo = photoField(record?.image, () => editor.markDirty());
  let releaseSummary;
  const editor = createEditor({
    title: current ? 'かけらの詳細・編集' : 'かけらを追加',
    fields: [date, note, tags, photo.control], onSaved: back, onCancel: back,
    async save() {
      const image = await photo.read();
      current = await store.saveFragment({
        id: current?.id, recordedDate: date.input.value,
        note: note.input.value, tags: readTags(tags.input), image,
      }, current?.revision);
      photo.updateSaved(current.image);
      return current;
    },
    async reload() {
      const latest = current && await store.getFragment(current.id);
      if (!latest) return null;
      current = latest;
      photo.updateSaved(latest.image);
      releaseSummary?.();
      const summary = element('div', { className: 'collection-citation' });
      releaseSummary = fragmentContent(summary, latest, 'photo-thumbnail');
      return summary;
    },
  });
  if (record) {
    const remove = button('かけらを削除', 'delete-action');
    remove.addEventListener('click', async () => {
      if (await editor.act(() => confirmDeletion(store, current, remove))) back();
    });
    editor.actions.append(remove);
  }
  return { ...editor, dispose() {
    photo.dispose();
    releaseSummary?.();
  } };
}

export async function renderPicker(container, { store, onSelect, onCancel }) {
  return renderList(container, { ...await listOptions(store, onSelect), onCancel });
}

export async function mount(container, { route, store, navigate }) {
  container.append(collectionHeading(screen, 'その頃の日常を、短いメモや写真で残す場所。'));
  const options = await listOptions(store);
  const record = options.records.find(fragment => fragment.id === route.id);
  const editing = route.id === 'new' || Boolean(record);
  if (route.id && !editing) {
    container.append(missingDetail(screen));
    return;
  }

  const layout = element('div', { className: editing ? 'collection-layout with-editor' : 'collection-layout' });
  const list = element('div', { className: 'collection-sidebar' });
  const listing = renderList(list, { ...options, filterState,
    action: linkTo({ screen, id: 'new' }, 'かけらを追加', 'action-link primary') });
  layout.append(list);
  container.append(layout);
  if (!editing) return listing;

  const editor = fragmentEditor({ store, record, back: () => navigate(listRoute) });
  layout.append(editor.form);
  return { ...editor, dispose() {
    editor.dispose();
    listing.dispose();
  } };
}
