import { createDocument, getDocumentForEdit, listDocuments, updateDocument } from '../db.js';
import { acceptedImages, inspectImage, loadPageImage } from '../images.js';
import { normalizeDocumentName, pageNumber } from '../model.js';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, className, action) {
  const node = element('button', className, text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function addButton(action, primary = true) {
  const node = button('資料を追加', primary ? 'button primary' : 'button secondary', action);
  const icon = element('span', 'plus', '+');
  icon.setAttribute('aria-hidden', 'true');
  node.prepend(icon);
  return node;
}

function showMessage(node, message = '') {
  node.textContent = message;
  node.hidden = !message;
}

function releasePreview(item) {
  if (item.url) URL.revokeObjectURL(item.url);
}

function saveError(error) {
  switch (error.code) {
    case 'quota': return '保存容量が不足しています。ブラウザの空き容量を確認して、もう一度お試しください。';
    case 'blocked': return '保存先を開けませんでした。このアプリを開いている別のタブを閉じて、もう一度お試しください。';
    case 'missing-document': return '資料が見つかりませんでした。';
    case 'invalid-pages': return '保存されているページと編集した順序が一致しません。資料を開き直してください。';
    default: return '保存できませんでした。時間をおいて、もう一度お試しください。';
  }
}

function openEditor(root, { original, pages = [], saved, opener }) {
  const editing = Boolean(original);
  const dialog = element('dialog', 'editor');
  dialog.setAttribute('aria-labelledby', 'editor-title');
  dialog.innerHTML = `
    <form class="editor-form" novalidate>
      <div class="editor-header">
        <h2 id="editor-title">${editing ? '資料を編集' : '資料を追加'}</h2>
        <button class="icon-button" type="button" data-close aria-label="閉じる">×</button>
      </div>
      <div class="editor-body">
        <label class="field-label" for="document-name">資料名</label>
        <input id="document-name" type="text" placeholder="例：読書会の配布資料" aria-describedby="name-error" required autofocus>
        <p class="field-error" id="name-error" role="alert" hidden></p>
        <div class="page-heading">
          <h3 id="page-list-label">ページ画像</h3>
          <label class="button secondary file-picker">${editing ? '' : '画像を選ぶ'}
            <input type="file" multiple aria-label="画像を選ぶ">
          </label>
        </div>
        <p class="field-hint">${editing ? '上下ボタンでページの順番を変更できます。' : 'JPEG・PNG・WebP を選び、上下ボタンで読む順番に並べられます。'}</p>
        <p class="field-error" id="pages-error" role="alert" hidden></p>
        <p class="validation-status" role="status" hidden></p>
        <ol class="page-list" aria-labelledby="page-list-label"></ol>
      </div>
      <div class="editor-footer">
        <p class="field-error save-error" role="alert" hidden></p>
        <div class="editor-actions">
          <button class="button secondary" type="button" data-close>キャンセル</button>
          <button class="button primary" type="submit">保存する</button>
        </div>
      </div>
    </form>`;

  const form = dialog.querySelector('form');
  const name = dialog.querySelector('#document-name');
  const nameError = dialog.querySelector('#name-error');
  const pagesError = dialog.querySelector('#pages-error');
  const status = dialog.querySelector('.validation-status');
  const saveMessage = dialog.querySelector('.save-error');
  const list = dialog.querySelector('.page-list');
  const picker = dialog.querySelector('.file-picker');
  const files = picker.querySelector('input');
  const submit = dialog.querySelector('[type="submit"]');
  const items = [];
  let busy = false;
  let disposed = false;

  name.value = original?.name ?? '';
  files.accept = acceptedImages;
  picker.hidden = editing;

  function setBusy(value, message = '') {
    busy = value;
    name.readOnly = value;
    for (const control of form.querySelectorAll('button, input[type="file"]')) {
      if (value) {
        if (!control.disabled) control.dataset.pending = '';
        control.disabled = true;
      } else if ('pending' in control.dataset) {
        control.disabled = false;
        delete control.dataset.pending;
      }
    }
    showMessage(status, message);
  }

  function clearPageError() {
    showMessage(pagesError);
    showMessage(saveMessage);
  }

  async function candidate(file) {
    try {
      return await inspectImage(file);
    } catch (error) {
      return { fileName: file.name, error: error.message };
    }
  }

  function populateList(focusIndex, focusAction) {
    list.replaceChildren();
    items.forEach((item, index) => {
      const row = element('li', 'page-row');
      const thumbnail = element('div', 'thumbnail');
      if (item.url) {
        const image = element('img', 'page-preview');
        image.alt = '';
        image.src = item.url;
        thumbnail.append(image);
      } else {
        thumbnail.textContent = '!';
        thumbnail.setAttribute('aria-hidden', 'true');
      }
      const info = element('div', 'page-info');
      info.append(element('span', 'page-name', item.fileName));
      info.append(item.error
        ? element('span', 'field-error', item.error)
        : element('span', 'page-meta', `${index + 1}ページ目  ·  ${item.width} × ${item.height}`));

      const controls = element('div', 'page-controls');
      for (const [delta, symbol, label] of [[-1, '↑', '上へ'], [1, '↓', '下へ']]) {
        const move = button(symbol, 'icon-button', () => {
          const target = index + delta;
          [items[index], items[target]] = [items[target], items[index]];
          clearPageError();
          populateList(target, delta === -1 ? 'up' : 'down');
        });
        move.dataset.action = delta === -1 ? 'up' : 'down';
        move.setAttribute('aria-label', `${item.fileName}を${label}移動`);
        move.disabled = !items[index + delta];
        controls.append(move);
      }

      if (!editing) {
        if (item.error) {
          const replacement = element('label', 'button secondary file-picker');
          replacement.textContent = '差し替え';
          const input = element('input');
          input.type = 'file';
          input.accept = acceptedImages;
          input.dataset.action = 'replace';
          input.setAttribute('aria-label', `${item.fileName}を差し替え`);
          input.addEventListener('change', async () => {
            const file = input.files[0];
            if (!file || busy) return;
            setBusy(true, '画像を確認しています…');
            const next = await candidate(file);
            setBusy(false);
            if (disposed) {
              releasePreview(next);
              return;
            }
            items[index] = next;
            clearPageError();
            populateList(index, next.error ? 'replace' : 'remove');
          });
          replacement.append(input);
          controls.append(replacement);
        }
        const remove = button('×', 'icon-button', () => {
          releasePreview(item);
          items.splice(index, 1);
          clearPageError();
          populateList(Math.min(index, items.length - 1), 'remove');
        });
        remove.dataset.action = 'remove';
        remove.setAttribute('aria-label', `${item.fileName}を取り除く`);
        controls.append(remove);
      }

      row.append(thumbnail, info, controls);
      list.append(row);
    });
    if (focusIndex !== undefined) {
      const row = list.children[focusIndex];
      const target = row?.querySelector(`[data-action="${focusAction}"]:not(:disabled)`) ??
        row?.querySelector('button:not(:disabled)');
      (target ?? files).focus();
    }
  }

  files.addEventListener('change', async () => {
    const selected = Array.from(files.files);
    files.value = '';
    if (!selected.length || busy) return;
    setBusy(true, '画像を確認しています…');
    const added = [];
    for (const file of selected) added.push(await candidate(file));
    setBusy(false);
    if (disposed) {
      added.forEach(releasePreview);
      return;
    }
    items.push(...added);
    clearPageError();
    populateList();
    files.focus();
  });

  name.addEventListener('input', () => {
    showMessage(nameError);
    name.removeAttribute('aria-invalid');
    showMessage(saveMessage);
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const trimmed = normalizeDocumentName(name.value);
    const invalidPages = !items.length
      ? '画像を1枚以上選んでください。'
      : !editing && items.some(item => item.error)
        ? '表示できない画像を取り除くか、差し替えてください。'
        : '';
    showMessage(nameError, trimmed ? '' : '資料名を入力してください。');
    if (trimmed) name.removeAttribute('aria-invalid');
    else name.setAttribute('aria-invalid', 'true');
    showMessage(pagesError, invalidPages);
    showMessage(saveMessage);
    if (!trimmed || invalidPages) {
      (trimmed ? list.querySelector('[data-action="replace"]') ?? files : name).focus();
      return;
    }

    setBusy(true, '保存しています…');
    try {
      const record = editing
        ? await updateDocument(original.id, { name: trimmed, pageIds: items.map(item => item.id) })
        : await createDocument(trimmed, items);
      setBusy(false);
      destroy();
      saved(record);
    } catch (error) {
      setBusy(false);
      showMessage(saveMessage, saveError(error));
      submit.focus();
    }
  });

  function destroy() {
    if (disposed) return;
    disposed = true;
    if (dialog.open) dialog.close();
    items.forEach(releasePreview);
    dialog.remove();
  }

  for (const control of dialog.querySelectorAll('[data-close]')) {
    control.addEventListener('click', () => { if (!busy) dialog.close(); });
  }
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (disposed) return;
    destroy();
    opener.focus();
  });

  root.append(dialog);
  dialog.showModal();

  if (editing) {
    setBusy(true, 'ページ画像を読み込んでいます…');
    Promise.all(pages.map(async page => {
      try {
        const { url } = await loadPageImage(page.blob);
        return { ...page, url };
      } catch {
        return { ...page, error: '保存済みの画像を表示できませんでした。' };
      }
    })).then(previews => {
      if (disposed) {
        previews.forEach(releasePreview);
        return;
      }
      items.push(...previews);
      setBusy(false);
      populateList();
    });
  }

  return { destroy, canLeave: () => !busy && !dialog.open };
}

export function renderShelf(root, { navigate }) {
  root.innerHTML = `
    <section class="intro" aria-labelledby="intro-title">
      <div class="intro-copy">
        <h1 id="intro-title">ページ画像でつくる<br>読書ノート</h1>
        <p>本や配布資料の画像をまとめて、読みながら余白にメモを残す。</p>
      </div>
      <div class="intro-art" aria-hidden="true">
        <span class="art-orbit"></span>
        <span class="art-spark art-spark-top">✦</span><span class="art-spark art-spark-bottom">✦</span>
        <div class="art-book">
          <div class="art-left"><i></i><i></i><i></i><i></i><i></i></div>
          <div class="art-right"><i></i><i></i><i></i><i></i><span class="art-ring"></span></div>
          <span class="art-tab"></span>
        </div>
        <span class="art-pencil"></span>
      </div>
    </section>
    <section class="shelf" aria-labelledby="shelf-title">
      <div class="section-header">
        <div><h2 id="shelf-title">資料棚</h2><p>取り込んだ資料を開いたり、ページ順を整理したりできます。</p></div>
      </div>
      <div class="shelf-content"></div>
      <p class="visually-hidden" role="status"></p>
    </section>`;

  const header = root.querySelector('.section-header');
  const content = root.querySelector('.shelf-content');
  const announcement = root.querySelector('.visually-hidden');
  let active = true;
  let editor;
  let editing = false;
  const add = event => {
    if (editing) return;
    editor = openEditor(root, { opener: event.currentTarget, saved: onSaved });
  };
  const primaryAdd = addButton(add);
  header.append(primaryAdd);

  function onSaved(record) {
    if (!active) return;
    primaryAdd.focus();
    announcement.textContent = `「${record.name}」を保存しました。`;
    load();
  }

  async function edit(documentId, opener) {
    if (editing) return;
    editing = true;
    primaryAdd.disabled = true;
    opener.disabled = true;
    const error = opener.closest('article').querySelector('.field-error');
    showMessage(error);
    try {
      const { document: original, pages } = await getDocumentForEdit(documentId);
      if (active) editor = openEditor(root, { original, pages, opener, saved: onSaved });
    } catch {
      if (active) showMessage(error, '資料を読み込めませんでした。もう一度「編集」をお試しください。');
    } finally {
      editing = false;
      primaryAdd.disabled = false;
      opener.disabled = false;
    }
  }

  function emptyShelf() {
    const panel = element('div', 'empty-shelf');
    const illustration = element('div', 'empty-illustration');
    illustration.setAttribute('aria-hidden', 'true');
    illustration.append(element('span', 'empty-sheet'), element('span', 'empty-sheet-front'));
    panel.append(
      illustration,
      element('h3', '', '資料はまだありません'),
      element('p', '', 'ページ画像を選んで、最初の資料を追加しましょう。'),
      addButton(add, false),
    );
    return panel;
  }

  function documentCard(record) {
    const card = element('article', 'document-card');
    const icon = element('div', 'card-icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.append(element('span', 'card-book'));
    const title = element('h3');
    const open = button(record.name, 'document-link', () => navigate({ screen: 'reader', documentId: record.id }));
    title.append(open);
    const editButton = button('編集', 'button secondary', () => edit(record.id, editButton));
    editButton.setAttribute('aria-label', `${record.name}の資料名とページ順を編集`);
    const details = element('dl', 'document-details');
    const lastPage = pageNumber(record, record.lastOpenedPageId);
    for (const [label, value] of [
      ['総ページ数', `${record.pageIds.length}ページ`],
      ['最後に開いたページ', lastPage ? `${lastPage}ページ目` : '—'],
      ['未解決件数', `${record.unresolvedCount}件`],
    ]) {
      const pair = element('div');
      pair.append(element('dt', '', label), element('dd', '', value));
      details.append(pair);
    }
    const actions = element('div', 'card-actions');
    actions.append(editButton);
    const error = element('p', 'field-error');
    error.hidden = true;
    error.setAttribute('role', 'alert');
    card.append(icon, title, details, actions, error);
    return card;
  }

  async function load() {
    const loading = element('p', 'loading', '資料棚を読み込んでいます…');
    loading.setAttribute('role', 'status');
    content.replaceChildren(loading);
    try {
      const records = await listDocuments();
      if (!active) return;
      if (!records.length) {
        content.replaceChildren(emptyShelf());
        return;
      }
      const grid = element('div', 'document-grid');
      grid.append(...records.map(documentCard));
      content.replaceChildren(grid);
    } catch (error) {
      if (!active) return;
      const panel = element('div', 'empty-shelf');
      const message = error.code === 'blocked'
        ? 'このアプリを開いている別のタブを閉じてから、もう一度お試しください。'
        : '資料棚を読み込めませんでした。ブラウザの保存設定を確認して、もう一度お試しください。';
      const reason = element('p', '', message);
      reason.setAttribute('role', 'alert');
      panel.append(reason, button('再読み込み', 'button secondary', load));
      content.replaceChildren(panel);
    }
  }

  load();
  return {
    beforeLeave: () => !editing && (editor?.canLeave() ?? true),
    dispose() {
      active = false;
      editor?.destroy();
    },
  };
}
