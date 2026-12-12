import { createRereadLayer, getReaderData, rememberPage, saveDisplaySettings, saveNote, setReviewStatus } from '../db.js';
import { loadPageImage } from '../images.js';
import { createId, reviewStatus, reviewStatusLabels } from '../model.js';
import { marginRatio } from '../geometry.js';
import { createPageSurface, paintNotePreview } from '../components/page-surface.js';
import { comparisonColors, createRereadControls, layerLabel, noteLabel, readLabel, renderNoteLinks } from './reread.js';

export function createNoteDraft(layerId, note, reply) {
  return {
    id: note?.id ?? createId(),
    layerId,
    expectedRevision: note?.revision,
    strokes: [...(note?.strokes ?? [])],
    connector: { ...(note?.connector ?? { marginStart: null, imageEnd: reply?.imageEnd ?? null }) },
    heading: note?.heading ?? '',
    tagText: note?.tags.join('、') ?? '',
    replyToNoteId: note?.replyToNoteId ?? reply?.replyToNoteId ?? null,
    dirty: !!reply,
  };
}

export function renderReader(root, { route, state, navigate, back }) {
  const { documentId } = route;
  const isReread = route.screen === 'reread';
  const screenLabel = isReread ? '読み返し' : '書き込み';
  state.view ??= { zoom: 1, left: 0, top: 0 };
  state.mode ??= 'move';
  let data;
  let surface;
  let imageUrl;
  let disposed = false;
  let saving;
  let reviewSaving = false;
  let replyReviewConflictId;
  let conflict;
  let changingLayers = false;
  const comparing = () => isReread && !!state.comparison;

  const section = document.createElement('section');
  section.className = 'reader';
  section.innerHTML = `
    <div class="reader-heading">
      <button type="button" class="button secondary" data-action="back">← 戻る</button>
      <div><p class="reader-label">${screenLabel}</p><h1>資料を読み込んでいます…</h1></div>
      <button type="button" class="button secondary" data-action="switch-screen" disabled>${isReread ? '書き込み' : '読み返し'}</button>
    </div>
    <p class="reader-load" role="status" hidden></p>
    <button type="button" class="button secondary" data-action="retry" hidden>再読み込み</button>
    <button type="button" class="button secondary" data-action="open-page" hidden>このページを開き直す</button>
    <div class="reader-tools" hidden>
      <div class="reader-page-controls" aria-label="ページ移動">
        <button type="button" class="button secondary" data-action="previous">← 前へ</button>
        <select aria-label="ページ選択"></select>
        <button type="button" class="button secondary" data-action="next">次へ →</button>
      </div>
      <div class="reader-tool-row">
        <div class="reader-zoom" aria-label="表示倍率">
          <button type="button" class="button secondary" data-action="smaller" aria-label="縮小">−</button>
          <span data-part="zoom">100%</span>
          <button type="button" class="button secondary" data-action="larger" aria-label="拡大">＋</button>
          <button type="button" class="button secondary" data-action="fit">幅合わせ</button>
        </div>
        <div class="reader-modes" aria-label="操作モード">
          <button type="button" class="button secondary" data-mode="move" aria-pressed="true">移動</button>
          <button type="button" class="button secondary" data-mode="draw" aria-pressed="false">描画</button>
          <button type="button" class="button secondary" data-mode="connect" aria-pressed="false">接続</button>
        </div>
        <button type="button" class="button primary" data-action="new">＋ 新規メモ</button>
      </div>
    </div>
    <div class="reader-workspace" hidden>
      <div class="reader-paper">
        <p class="reader-instruction" data-part="instruction"></p>
        <p class="reader-image-error field-error" role="status" hidden></p>
        <div class="page-viewport" tabindex="0" role="region" aria-label="ページ画像と右余白"></div>
      </div>
      <details class="reader-sidebar">
        <summary>読書の層とメモ <span data-part="summary-layer"></span></summary>
        <div class="reader-sidebar-content">
          <dl class="reader-layer-info">
            <div><dt>編集対象</dt><dd data-part="edit-layer"></dd></div>
            <div><dt>表示中</dt><dd data-part="visible-layers"></dd></div>
          </dl>
          <p class="field-error" data-part="feedback" role="status" hidden></p>
          <section data-part="reread-controls" hidden></section>
          <fieldset class="reader-reply-review" data-part="reply-review" hidden>
            <legend>元の問いの状態</legend>
            <div data-part="reply-parent"></div>
            <div class="reader-draft-actions">
              <button type="button" class="button secondary" data-action="reply-open">続けて考える</button>
              <button type="button" class="button secondary" data-action="reply-resolve">解決済み</button>
            </div>
          </fieldset>
          <section class="reader-draft" aria-labelledby="draft-title" hidden>
            <h2 id="draft-title">メモの下書き</h2>
            <label>見出し<input name="heading" type="text" placeholder="任意"></label>
            <label>タグ<input name="tags" type="text" placeholder="読書会、引用 など"></label>
            <p class="reader-hint">タグは「、」またはカンマで区切ります。</p>
            <div class="reader-draft-actions">
              <button type="button" class="button secondary" data-tag="疑問">＋ 疑問</button>
              <button type="button" class="button secondary" data-tag="発見">＋ 発見</button>
            </div>
            <p class="reader-hint" data-part="progress" aria-live="polite"></p>
            <div class="reader-draft-actions">
              <button type="button" class="button secondary" data-action="undo">直前の筆跡を取り消す</button>
              <button type="button" class="button secondary" data-action="clear">筆跡を消す</button>
            </div>
            <div class="reader-draft-actions">
              <button type="button" class="button primary" data-action="save">保存</button>
              <button type="button" class="button secondary" data-action="cancel">編集を閉じる</button>
            </div>
          </section>
          <section class="reader-conflict" aria-labelledby="conflict-title" hidden>
            <h2 id="conflict-title">別の画面で保存されたメモ</h2>
            <div data-part="latest"></div>
            <p class="reader-hint" data-part="conflict-colors">紙面の緑は保存済みの筆跡と接続線、赤は下書きです。</p>
            <button type="button" class="button secondary" data-action="accept-latest">最新の版を確認して編集を続ける</button>
          </section>
          <section class="reader-note-list" aria-labelledby="note-list-title">
            <h2 id="note-list-title">このページのメモ</h2>
            <div data-part="note-list"></div>
          </section>
          <section class="reader-note-detail" aria-labelledby="note-detail-title" hidden>
            <h2 id="note-detail-title">選択したメモ</h2>
            <div data-part="description"></div>
            <div class="reader-draft-actions">
              <button type="button" class="button secondary" data-action="locate">接続点を表示</button>
              <button type="button" class="button secondary" data-action="edit">メモを編集</button>
              <button type="button" class="button secondary" data-action="review"></button>
            </div>
            <div class="reread-note-links" data-part="note-links"></div>
          </section>
        </div>
      </details>
    </div>
    <dialog class="editor reader-leave" aria-labelledby="reader-leave-title">
      <form method="dialog">
        <div class="editor-header"><h2 id="reader-leave-title">メモの下書きがあります</h2></div>
        <div class="editor-body">下書きを保存するか、破棄するか選んでください。</div>
        <div class="editor-footer editor-actions">
          <button type="submit" class="button secondary" value="cancel" autofocus>取消</button>
          <button type="submit" class="button secondary" value="discard">下書きを破棄</button>
          <button type="submit" class="button primary" value="save">下書きを保存</button>
        </div>
      </form>
    </dialog>`;
  root.replaceChildren(section);
  const find = selector => section.querySelector(selector);
  const part = name => find(`[data-part="${name}"]`);
  const action = name => find(`[data-action="${name}"]`);
  const viewport = find('.page-viewport');
  const sidebar = find('.reader-sidebar');
  sidebar.open = state.panelOpen ?? !window.matchMedia('(max-width: 760px)').matches;
  sidebar.addEventListener('toggle', () => { state.panelOpen = sidebar.open; });
  const draftPanel = find('.reader-draft');
  const detailPanel = find('.reader-note-detail');
  const conflictPanel = find('.reader-conflict');
  const leaveDialog = find('.reader-leave');
  const pagePicker = find('select');
  const headingInput = find('[name="heading"]');
  const tagInput = find('[name="tags"]');
  const rereadControls = isReread && createRereadControls(part('reread-controls'), {
    create: () => {
      if (window.confirm('新しい再読層を作り、その層だけを表示しますか？')) changeLayers(addLayer);
    },
    edit: layerId => changeLayers(() => saveSettings(layerId, [
      ...data.settings.visibleLayerIds, layerId,
    ])),
    visibility(layerId, checked) {
      const current = visibleLayerIds();
      const ids = checked ? [...current, layerId] : current.filter(id => id !== layerId);
      if (!ids.length) {
        feedback('表示する読書回を一つ以上選んでください。');
        return;
      }
      changeLayers(() => saveSettings(data.settings.editLayerId, ids));
    },
    compare(ids) {
      if (data.layers.length < 2 || !ids[0] || !ids[1] || ids[0] === ids[1]) {
        feedback('比較するには異なる二つの読書回を選んでください。');
        return;
      }
      return changeLayers(() => {
        state.comparison = ids;
        state.beforeComparison = data.settings;
      });
    },
    end() {
      delete state.comparison;
      if (state.beforeComparison) data.settings = state.beforeComparison;
      delete state.beforeComparison;
      feedback();
      renderLayers();
      renderNotes();
      updateTools();
    },
  });

  function feedback(message = '', isError = true) {
    part('feedback').textContent = message;
    part('feedback').hidden = !message;
    part('feedback').className = isError ? 'field-error' : 'reader-hint';
    if (message) sidebar.open = true;
  }

  function showPageError(message) {
    find('.reader-image-error').textContent = message;
    find('.reader-image-error').hidden = !message;
  }

  function visibleLayerIds() {
    if (comparing()) return state.comparison;
    const ids = data.settings.visibleLayerIds;
    return state.focusLayerId && !ids.includes(state.focusLayerId) ? [...ids, state.focusLayerId] : ids;
  }

  function layerColor(layerId) {
    return comparing() ? comparisonColors[state.comparison.indexOf(layerId)] : undefined;
  }

  function visibleNotes() {
    const ids = visibleLayerIds();
    return data.notes.filter(note => ids.includes(note.layerId));
  }

  function renderLayers() {
    const label = readLabel(data.layers.find(layer => layer.id === data.settings.editLayerId));
    part('edit-layer').textContent = comparing() ? '比較中（閲覧）' : label;
    part('summary-layer').textContent = comparing() ? '二層比較' : `編集対象 · ${label}`;
    part('visible-layers').textContent = visibleLayerIds()
      .map(id => readLabel(data.layers.find(layer => layer.id === id))).join('・');
    if (rereadControls) {
      part('reread-controls').hidden = false;
      rereadControls.render(data.layers, { ...data.settings, visibleLayerIds: visibleLayerIds() }, comparing());
    }
  }

  function updateTools() {
    const draft = state.draft;
    const busy = !!saving || changingLayers || reviewSaving;
    const canDraw = !!surface && !busy && !comparing();
    const mode = canDraw ? state.mode : 'move';
    for (const button of section.querySelectorAll('[data-mode]')) {
      button.disabled = button.dataset.mode === 'move' ? !surface || busy : !canDraw || !draft;
      button.hidden = comparing() && button.dataset.mode !== 'move';
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    }
    for (const name of ['smaller', 'larger', 'fit']) action(name).disabled = !surface;
    action('new').disabled = !canDraw;
    action('new').hidden = comparing();
    rereadControls && rereadControls.setBusy(busy);
    for (const name of ['review', 'reply-open', 'reply-resolve']) action(name).disabled = busy;
    for (const control of draftPanel.querySelectorAll('input, button')) control.disabled = busy;
    action('undo').disabled = busy || !draft?.strokes.length;
    action('clear').disabled = action('undo').disabled;
    action('save').disabled = !canDraw || !!conflict;
    const instructions = {
      move: 'ドラッグまたはスクロールで移動できます。',
      draw: '右余白にメモを書いてください。',
      connect: draft?.replyToNoteId && draft.connector.imageEnd && !draft.connector.marginStart
        ? '余白の始点を選ぶと、元の問いの接続点につながります。'
        : '余白から画像へ線を引くか、始点と終点を順に選びます。',
    };
    part('instruction').textContent = surface ? instructions[mode] : '';
    if (draft) {
      const needs = [!draft.strokes.length && '筆跡', !draft.connector.marginStart && '余白の始点',
        !draft.connector.imageEnd && '画像の終点'].filter(Boolean);
      part('progress').textContent = needs.length ? `保存に必要な項目　${needs.join('・')}` : '保存できます';
    }
    if (surface) {
      let notes = visibleNotes().filter(note => note.id !== draft?.id);
      if (comparing()) notes = notes.map(note => ({ ...note, color: layerColor(note.layerId) }));
      if (conflict?.latest) notes.push({ ...conflict.latest, color: '#284f3d' });
      surface.update({ mode, notes, selectedId: state.selectedId, draft });
    }
  }

  function description(note) {
    const container = document.createDocumentFragment();
    const heading = document.createElement('p');
    heading.className = 'reader-note-name';
    heading.textContent = noteLabel(note);
    const layer = data.layers.find(item => item.id === note.layerId);
    const meta = document.createElement('p');
    meta.className = 'reader-hint';
    meta.textContent = `${layer ? readLabel(layer) : '読書回不明'} ／ ${reviewStatusLabels[note.reviewStatus] ?? reviewStatusLabels.none}`;
    const tags = document.createElement('p');
    tags.className = 'reader-tags';
    tags.textContent = note.tags.join('・');
    tags.hidden = !note.tags.length;
    const canvas = document.createElement('canvas');
    canvas.className = 'reader-note-preview';
    canvas.setAttribute('aria-label', 'メモの筆跡');
    canvas.setAttribute('role', 'img');
    const aspect = data.page.height / (data.page.width * marginRatio);
    canvas.width = Math.round(Math.min(280, 480 / aspect));
    canvas.height = Math.round(canvas.width * aspect);
    canvas.width = Math.max(1, canvas.width);
    canvas.height = Math.max(1, canvas.height);
    paintNotePreview(canvas, note, layerColor(note.layerId));
    container.append(heading, meta, tags, canvas);
    return container;
  }

  function renderNotes() {
    const notes = visibleNotes();
    const selected = notes.find(note => note.id === state.selectedId);
    const list = part('note-list');
    list.replaceChildren();
    function appendNotes(container, group) {
      if (!group.length) {
        const empty = document.createElement('p');
        empty.className = 'reader-hint';
        empty.textContent = 'このページにメモはありません。';
        container.append(empty);
      }
      for (const note of group) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'reader-note-button';
        button.textContent = noteLabel(note);
        button.setAttribute('aria-pressed', String(note.id === state.selectedId));
        button.addEventListener('click', () => selectNote(note.id, true));
        container.append(button);
      }
    }
    if (comparing()) {
      for (const id of state.comparison) {
        const group = document.createElement('div');
        group.className = 'reread-layer-group';
        group.style.setProperty('--layer-color', layerColor(id));
        const title = document.createElement('h3');
        title.textContent = layerLabel(data.layers.find(layer => layer.id === id));
        group.append(title);
        appendNotes(group, notes.filter(note => note.layerId === id));
        list.append(group);
      }
    } else {
      appendNotes(list, notes);
    }
    detailPanel.hidden = !selected;
    if (selected) {
      part('description').replaceChildren(description(selected));
      action('edit').hidden = comparing() || selected.layerId !== data.settings.editLayerId;
      action('edit').disabled = !surface;
      action('locate').disabled = !surface;
      action('review').textContent = selected.reviewStatus === reviewStatus.open ? '解決済みにする'
        : selected.reviewStatus === reviewStatus.resolved ? '続けて考えるに戻す' : '見直したい';
      renderNoteLinks(part('note-links'), {
        note: selected, notes: data.notes, layers: data.layers, canReply: !!surface && !comparing(),
        open: openLinkedNote, reply: startReply,
      });
    }
    const parent = data.notes.find(note => note.id === state.replyReviewNoteId);
    part('reply-review').hidden = !parent;
    if (parent) {
      const summary = part('reply-parent');
      if (parent.id === replyReviewConflictId) summary.replaceChildren(description(parent));
      else summary.textContent = `${noteLabel(parent)} ／ ${reviewStatusLabels[parent.reviewStatus] ?? reviewStatusLabels.none}`;
    }
  }

  function selectNote(id, focus = false) {
    state.selectedId = id;
    sidebar.open = true;
    renderNotes();
    updateTools();
    if (focus) {
      part('note-list').querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      const note = visibleNotes().find(note => note.id === id);
      if (note) surface?.focusNote(note);
    }
  }

  function clearDraft() {
    delete state.draft;
    state.mode = 'move';
    conflict = undefined;
    conflictPanel.hidden = true;
    draftPanel.hidden = true;
    feedback();
    updateTools();
  }

  function openDraft(note, reply) {
    const draft = state.draft ??= createNoteDraft(data.settings.editLayerId, note, reply);
    if (!visibleLayerIds().includes(draft.layerId)) state.focusLayerId = draft.layerId;
    find('#draft-title').textContent = draft.replyToNoteId ? '返答の下書き' : 'メモの下書き';
    sidebar.open = true;
    headingInput.value = draft.heading;
    tagInput.value = draft.tagText;
    draftPanel.hidden = false;
    renderLayers();
    updateTools();
  }

  function changeMode(mode) {
    state.mode = mode;
    if (mode === 'draw') surface.revealMargin();
    updateTools();
  }

  function draftChanged() {
    state.draft.dirty = true;
    feedback();
    updateTools();
  }

  async function commitDraft(draft) {
    try {
      const note = await saveNote({
        ...draft, pageId: data.page.id, tags: draft.tagText.split(/[、,，]/u),
      }, { expectedRevision: draft.expectedRevision });
      data.notes = data.notes.filter(item => item.id !== note.id).concat(note);
      state.selectedId = note.id;
      const newReply = draft.expectedRevision === undefined && note.replyToNoteId;
      if (newReply) {
        state.replyReviewNoteId = note.replyToNoteId;
        replyReviewConflictId = undefined;
        sidebar.open = true;
      }
      clearDraft();
      renderNotes();
      if (newReply) feedback('返答を保存しました。元の問いの状態を選べます。', false);
      return true;
    } catch (error) {
      if (error.code === 'note-conflict') {
        conflict = error;
        if (error.latest) {
          data.notes = data.notes.filter(note => note.id !== error.latest.id).concat(error.latest);
          part('latest').replaceChildren(description(error.latest));
        } else {
          part('latest').textContent = '保存済みのメモが見つかりません。';
        }
        part('conflict-colors').hidden = !error.latest;
        action('accept-latest').hidden = !error.latest;
        conflictPanel.hidden = false;
      }
      const messages = {
        'missing-ink': '右余白に長さのある筆跡を書いてください。',
        'missing-connector': '余白の始点と画像の終点を指定してください。',
        'note-conflict': 'メモが更新されています。最新の内容を確認してください。下書きは保持されています。',
        'invalid-note-reference': '対象のページ、読書の層、または参照先を確認できません。下書きを保持しました。',
        quota: '保存容量が不足しています。下書きを保持しました。',
      };
      feedback(messages[error.code] ?? 'メモを保存できませんでした。もう一度保存してください。');
      return false;
    }
  }

  function saveDraft() {
    if (saving) return saving;
    if (!state.draft || !surface || conflict || reviewSaving) return Promise.resolve(false);
    // Validation and saving share the same lock, including the leave dialog.
    saving = commitDraft(state.draft).finally(() => {
      saving = undefined;
      updateTools();
    });
    updateTools();
    return saving;
  }

  async function changeReview(note, status, fromReply = false) {
    if (!note || saving || changingLayers || reviewSaving) return;
    const trigger = document.activeElement;
    reviewSaving = true;
    feedback();
    updateTools();
    try {
      const updated = await setReviewStatus(note.id, status, note.revision);
      data.notes = data.notes.map(item => item.id === updated.id ? updated : item);
      if (state.draft?.id === note.id && state.draft.expectedRevision === note.revision && !conflict) {
        state.draft.expectedRevision = updated.revision;
      }
      if (state.replyReviewNoteId === note.id) delete state.replyReviewNoteId;
      replyReviewConflictId = undefined;
      feedback(`見直し状態を「${reviewStatusLabels[status]}」にしました。`, false);
    } catch (error) {
      if (error.code === 'note-conflict') {
        data.notes = data.notes.filter(item => item.id !== note.id);
        if (error.latest) {
          data.notes.push(error.latest);
          if (fromReply) replyReviewConflictId = note.id;
        }
        feedback(error.latest
          ? '別のタブでメモが更新されました。最新の内容を確認し、もう一度状態を選んでください。'
          : '対象のメモが見つかりません。');
      } else {
        feedback(error.code === 'quota'
          ? '保存容量が不足しています。もう一度お試しください。'
          : '見直し状態を保存できませんでした。もう一度お試しください。');
      }
    } finally {
      reviewSaving = false;
      renderNotes();
      updateTools();
      if (document.activeElement === document.body || document.activeElement === trigger) {
        if (trigger?.matches('[data-action="review"], [data-action="reply-open"], [data-action="reply-resolve"]')) {
          const target = fromReply && part('reply-review').hidden ? action('review') : trigger;
          if (!target.closest('[hidden]')) target.focus({ preventScroll: true });
        }
      }
    }
  }

  let leaveDecision;
  async function beforeLeave() {
    if (changingLayers || reviewSaving) return false;
    if (saving) return saving;
    if (leaveDecision) return leaveDecision;
    if (!state.draft?.dirty) {
      if (state.draft) clearDraft();
      return true;
    }
    leaveDialog.returnValue = 'cancel';
    leaveDialog.showModal();
    leaveDecision = new Promise(resolve => {
      leaveDialog.addEventListener('close', () => resolve(leaveDialog.returnValue), { once: true });
    }).then(choice => {
      if (choice === 'save') {
        if (conflict) feedback('最新の内容を確認してから保存してください。');
        return saveDraft();
      }
      if (choice !== 'discard') return false;
      clearDraft();
      return true;
    }).finally(() => { leaveDecision = undefined; });
    return leaveDecision;
  }

  function onUnload(event) {
    if (!state.draft?.dirty && !saving) return;
    event.preventDefault();
    event.returnValue = '';
  }
  window.addEventListener('beforeunload', onUnload);

  function viewState() {
    return { view: { ...state.view, ...surface?.snapshot() }, panelOpen: sidebar.open };
  }

  function pageRoute(pageId) {
    const next = comparing() ? {
      comparison: [...state.comparison], beforeComparison: state.beforeComparison,
      focusLayerId: state.focusLayerId, panelOpen: sidebar.open,
    } : undefined;
    return navigate({ screen: route.screen, documentId, pageId }, next);
  }

  function openLinkedNote(id) {
    const note = data.notes.find(item => item.id === id);
    return navigate({ screen: 'reread', documentId, pageId: data.page.id, layerId: note?.layerId, noteId: id },
      viewState());
  }

  async function changeLayers(work) {
    if (changingLayers) return false;
    const allowed = beforeLeave();
    changingLayers = true;
    updateTools();
    try {
      if (!await allowed || disposed) return false;
      await work();
      if (disposed) return false;
      feedback();
      renderLayers();
      renderNotes();
      return true;
    } catch (error) {
      const messages = {
        quota: '保存容量が不足しています。読書回の設定は維持されています。',
        'missing-layer': '読書回を確認できませんでした。資料を開き直してください。',
        'missing-document': '資料が見つかりません。資料棚から開き直してください。',
      };
      if (!disposed) feedback(messages[error.code] ?? '読書回の設定を保存できませんでした。もう一度お試しください。');
      return false;
    } finally {
      changingLayers = false;
      if (!disposed) updateTools();
    }
  }

  async function saveSettings(editLayerId, visibleLayerIds) {
    data.settings = await saveDisplaySettings({ documentId, editLayerId, visibleLayerIds });
    delete state.focusLayerId;
  }

  async function addLayer() {
    const { layer, settings } = await createRereadLayer(documentId);
    data.layers.push(layer);
    data.settings = settings;
    delete state.focusLayerId;
  }

  async function startReply(note, layerId) {
    if (comparing()) return;
    if (!await changeLayers(layerId ? () => saveSettings(layerId, [layerId]) : addLayer)) return;
    const target = data.settings.editLayerId;
    navigate({ screen: 'reader', documentId, pageId: data.page.id, layerId: target }, {
      ...viewState(),
      replyDraft: { replyToNoteId: note.id, imageEnd: { ...note.connector.imageEnd }, layerId: target },
    });
  }

  const actions = {
    back,
    'switch-screen': () => navigate({
      screen: isReread ? 'reader' : 'reread', documentId, pageId: data.page.id,
    }, viewState()),
    'open-page': () => pageRoute(data.page.id),
    retry: () => load(),
    previous: () => pageRoute(data.pageIds[data.pageIds.indexOf(data.page.id) - 1]),
    next: () => pageRoute(data.pageIds[data.pageIds.indexOf(data.page.id) + 1]),
    smaller: () => surface.zoomBy(.8),
    larger: () => surface.zoomBy(1.25),
    fit: () => surface.zoomBy(null),
    async new() {
      if (!await beforeLeave()) return;
      state.selectedId = undefined;
      openDraft();
      changeMode('draw');
      renderNotes();
    },
    async edit() {
      const note = data.notes.find(item => item.id === state.selectedId);
      if (!note || !await beforeLeave()) return;
      const current = data.notes.find(item => item.id === note.id);
      openDraft(current);
      state.selectedId = current.id;
      updateTools();
      renderNotes();
      headingInput.focus();
    },
    locate() {
      const note = data.notes.find(item => item.id === state.selectedId);
      if (note) surface.focusNote(note);
    },
    review() {
      const note = data.notes.find(item => item.id === state.selectedId);
      return changeReview(note, note?.reviewStatus === reviewStatus.open ? reviewStatus.resolved : reviewStatus.open);
    },
    'reply-open': () => changeReview(
      data.notes.find(note => note.id === state.replyReviewNoteId), reviewStatus.open, true),
    'reply-resolve': () => changeReview(
      data.notes.find(note => note.id === state.replyReviewNoteId), reviewStatus.resolved, true),
    undo() {
      state.draft.strokes.pop();
      draftChanged();
    },
    clear() {
      state.draft.strokes = [];
      draftChanged();
    },
    async save() {
      const draft = state.draft;
      if (await saveDraft() && draft?.expectedRevision === undefined && draft?.replyToNoteId) {
        action('reply-open').focus();
      }
    },
    cancel: beforeLeave,
    'accept-latest'() {
      state.draft.expectedRevision = conflict.latest.revision;
      conflict = undefined;
      conflictPanel.hidden = true;
      feedback('「保存」で最新の版にこの下書きの変更を反映します。');
      updateTools();
    },
  };
  for (const [name, handler] of Object.entries(actions)) action(name).addEventListener('click', handler);
  for (const button of section.querySelectorAll('[data-mode]')) {
    button.addEventListener('click', () => changeMode(button.dataset.mode));
  }
  for (const button of section.querySelectorAll('[data-tag]')) {
    button.addEventListener('click', () => {
      const tag = button.dataset.tag;
      if (tagInput.value.split(/[、,，]/u).some(value => value.trim() === tag)) return;
      tagInput.value = [tagInput.value.trim(), tag].filter(Boolean).join('、');
      state.draft.tagText = tagInput.value;
      draftChanged();
    });
  }
  headingInput.addEventListener('input', () => {
    state.draft.heading = headingInput.value;
    draftChanged();
  });
  tagInput.addEventListener('input', () => {
    state.draft.tagText = tagInput.value;
    draftChanged();
  });
  pagePicker.addEventListener('change', () => {
    const targetId = pagePicker.value;
    pagePicker.value = data.page.id;
    pageRoute(targetId);
  });

  async function decode(page) {
    try {
      return await loadPageImage(page.blob);
    } catch {
      return null;
    }
  }

  async function load() {
    action('retry').hidden = true;
    const loading = find('.reader-load');
    loading.hidden = false;
    loading.textContent = 'ページを読み込んでいます…';
    const requestedPageId = state.pageId ?? route.pageId;
    let decoded;
    try {
      data = await getReaderData(documentId, requestedPageId);
      if (disposed) return;
      decoded = await decode(data.page);
      if (!decoded && data.usedFallback) {
        for (const id of data.pageIds.slice(1)) {
          if (disposed) return;
          const candidate = await getReaderData(documentId, id);
          if (disposed) return;
          decoded = await decode(candidate.page);
          if (decoded) {
            data = candidate;
            break;
          }
        }
      }
    } catch (error) {
      if (disposed) return;
      find('h1').textContent = screenLabel;
      const messages = {
        'missing-document': '資料が見つかりません。資料棚から開き直してください。',
        'invalid-pages': 'この資料に参照できるページがありません。',
        'missing-layer': '初読の層を読み込めませんでした。',
      };
      loading.textContent = messages[error.code] ?? '資料を読み込めませんでした。もう一度お試しください。';
      action('retry').hidden = false;
      return;
    }
    if (disposed) {
      if (decoded) URL.revokeObjectURL(decoded.url);
      return;
    }

    state.pageId = data.page.id;
    find('h1').textContent = data.document.name;
    loading.hidden = true;
    const index = data.pageIds.indexOf(data.page.id);
    const fullCount = data.document.pageIds.length;
    pagePicker.replaceChildren(...data.pageIds.map(id => {
      const number = data.document.pageIds.indexOf(id) + 1;
      return new Option(`${number} / ${fullCount} ページ`, id);
    }));
    pagePicker.value = data.page.id;
    action('previous').disabled = index === 0;
    action('next').disabled = index === data.pageIds.length - 1;
    action('switch-screen').disabled = false;
    data.layers.sort((a, b) => a.readNumber - b.readNumber);
    const hasLayer = id => data.layers.some(layer => layer.id === id);
    if (state.comparison?.some(id => !hasLayer(id))) {
      delete state.comparison;
      delete state.beforeComparison;
    }
    if (state.beforeComparison && ![
      state.beforeComparison.editLayerId, ...state.beforeComparison.visibleLayerIds,
    ].every(hasLayer)) delete state.beforeComparison;
    if (!hasLayer(state.focusLayerId)) delete state.focusLayerId;
    const reply = state.replyDraft;
    const replyLayer = data.layers.find(layer => layer.id === reply?.layerId);
    const replySource = data.notes.find(note => note.id === reply?.replyToNoteId);
    const sourceLayer = data.layers.find(layer => layer.id === replySource?.layerId);
    const pageChanged = requestedPageId && requestedPageId !== data.page.id;
    const canOpenReply = replyLayer && sourceLayer && replyLayer.readNumber > sourceLayer.readNumber &&
      route.pageId === data.page.id;
    if (canOpenReply) {
      data.settings = { documentId, editLayerId: replyLayer.id, visibleLayerIds: [replyLayer.id] };
    }
    const linkedNote = route.noteId && (!route.pageId || route.pageId === data.page.id) &&
      data.notes.find(note => note.id === route.noteId && hasLayer(note.layerId) &&
        (!route.layerId || note.layerId === route.layerId));
    if ((route.noteId && !linkedNote) || (route.layerId && !hasLayer(route.layerId)) ||
        (reply && !canOpenReply)) {
      loading.hidden = false;
      loading.textContent = 'リンク先のページ、読書回、またはメモが見つかりません。';
      action('open-page').hidden = false;
    } else if (pageChanged) {
      loading.hidden = false;
      loading.textContent = '指定されたページが見つからないため、資料内の別のページを表示しています。';
    } else if (linkedNote && !state.initialFocusDone) {
      state.focusLayerId = linkedNote.layerId;
      state.selectedId = linkedNote.id;
      sidebar.open = true;
    }
    renderLayers();
    find('.reader-tools').hidden = false;
    find('.reader-workspace').hidden = false;
    viewport.hidden = !decoded;
    if (decoded) {
      imageUrl = decoded.url;
      decoded.image.alt = `${data.document.name}の${data.document.pageIds.indexOf(data.page.id) + 1}ページ目`;
      surface = createPageSurface(viewport, decoded, state.view, {
        onZoom: zoom => { part('zoom').textContent = `${Math.round(zoom * 100)}%`; },
        onSelect: selectNote,
        onStrokes(strokes) {
          if (!strokes.length) return;
          state.draft.strokes.push(...strokes);
          draftChanged();
        },
        onConnector(connector) {
          state.draft.connector = connector;
          draftChanged();
        },
        onInvalid: feedback,
      });
      part('zoom').textContent = `${Math.round(state.view.zoom * 100)}%`;
      if (!pageChanged && (state.draft || canOpenReply)) {
        openDraft(undefined, reply);
        delete state.replyDraft;
        if (reply) changeMode('draw');
      }
      if (linkedNote && !state.initialFocusDone) {
        surface.focusNote(linkedNote);
        state.initialFocusDone = true;
      }
      rememberPage(documentId, data.page.id).catch(() => {
        if (!disposed) {
          showPageError('最後に開いたページを保存できませんでした。');
          action('retry-remember').hidden = false;
        }
      });
    } else {
      showPageError(`${data.page.fileName}を表示できませんでした。別のページを開けます。`);
    }
    renderNotes();
    updateTools();
  }

  const rememberButton = document.createElement('button');
  rememberButton.type = 'button';
  rememberButton.className = 'button secondary';
  rememberButton.dataset.action = 'retry-remember';
  rememberButton.textContent = 'ページ位置の保存を再試行';
  rememberButton.hidden = true;
  find('.reader-image-error').after(rememberButton);
  rememberButton.addEventListener('click', async () => {
    rememberButton.disabled = true;
    try {
      await rememberPage(documentId, data.page.id);
      if (disposed) return;
      showPageError('');
      rememberButton.hidden = true;
    } catch {
      if (!disposed) showPageError('最後に開いたページを保存できませんでした。');
    } finally {
      rememberButton.disabled = false;
    }
  });
  load();

  return {
    beforeLeave,
    dispose() {
      disposed = true;
      if (surface) {
        Object.assign(state.view, surface.snapshot());
        surface.dispose();
      }
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      window.removeEventListener('beforeunload', onUnload);
    },
  };
}
