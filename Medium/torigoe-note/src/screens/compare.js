import { pairKey } from '../core/model.js';
import { button, element, linkTo } from '../ui/elements.js';
import { createClipControls } from '../ui/timeline.js';
import { clipTitle } from './catalog.js';

const slots = ['A', 'B'];

function makeNoteEditor({ pair, store, router }) {
  const panel = element('section', 'panel note-panel');
  const form = element('form', 'note-form');
  const label = element('label', 'stack-field');
  const input = element('textarea', 'field-control');
  input.rows = 3;
  input.placeholder = '例）Aは一節のあとに長く間が空く';
  input.setAttribute('aria-describedby', 'comparison-note-count comparison-note-status');
  label.append(element('span', '', '聞き分けメモ（任意）'), input);
  const counter = element('span', 'count');
  counter.id = 'comparison-note-count';
  const status = element('p', 'feedback');
  status.id = 'comparison-note-status';
  status.setAttribute('role', 'status');

  const saveButton = element('button', 'button button-primary', 'メモを保存');
  saveButton.type = 'submit';
  const reloadButton = button('最新のメモを開き直す', () => {
    if (!store.refresh().writable) return;
    readNote();
    clearFeedback();
    input.focus();
  });
  const actions = element('div', 'control-row');
  actions.append(saveButton, reloadButton);
  form.append(label, counter, actions, status);
  panel.append(form);

  let baseline = null;
  let saving;
  let conflict = false;
  let disposed = false;
  const getNote = () => store.getSnapshot().data.comparisonNotes.find(record => record.pairKey === pair) ?? null;
  const isDirty = () => Boolean(pair && input.value !== (baseline?.text ?? ''));

  function sync() {
    counter.textContent = `${input.value.trim().length}／120文字`;
    input.disabled = !pair;
    input.readOnly = Boolean(saving);
    saveButton.disabled = !pair || Boolean(saving) || conflict || !store.getSnapshot().writable;
    saveButton.textContent = saving ? '保存中' : 'メモを保存';
    reloadButton.hidden = !conflict;
    reloadButton.disabled = Boolean(saving);
    router.syncBeforeUnload();
  }

  function readNote() {
    baseline = getNote();
    input.value = baseline?.text ?? '';
    sync();
  }

  function clearFeedback() {
    conflict = false;
    input.removeAttribute('aria-invalid');
    status.textContent = '';
    delete status.dataset.error;
    sync();
  }

  function fail(message, { invalid = false, conflicted = false } = {}) {
    conflict = conflicted;
    if (invalid) input.setAttribute('aria-invalid', 'true');
    status.dataset.error = 'true';
    status.textContent = message;
    if (invalid) input.focus();
    return { ok: false, message, handled: true };
  }

  async function writeNote(text) {
    const saved = await store.commit(data => {
      data.comparisonNotes = data.comparisonNotes.filter(record => record.pairKey !== pair);
      if (text) data.comparisonNotes.push({ pairKey: pair, text, updatedAt: new Date().toISOString() });
      return data;
    }, { expectedRecord: { collection: 'comparisonNotes', id: pair, value: baseline } });
    if (!saved.ok) {
      return fail(saved.message, { conflicted: saved.code === 'conflict' });
    }
    readNote();
    status.textContent = text ? 'メモを保存しました。' : 'メモを消去しました。';
    return saved;
  }

  function save() {
    if (saving) return saving;
    if (conflict) return { ok: false, message: status.textContent, handled: true };
    clearFeedback();
    if (!pair) return fail('異なる2つの音声を選んでください。');
    const text = input.value.trim();
    if (text.length > 120) return fail('メモは前後の空白を除いて120文字以内で入力してください。', { invalid: true });
    saving = Promise.resolve().then(() => writeNote(text))
      .catch(() => fail('メモを保存できませんでした。もう一度お試しください。'))
      .finally(() => {
        saving = undefined;
        if (!disposed) sync();
      });
    sync();
    return saving;
  }

  readNote();
  if (!pair) status.textContent = '異なる2つの音声を選ぶとメモを保存できます。';
  const unregister = router.registerLeaveGuard({
    isDirty, save,
    async discard() {
      if (saving) await saving;
      readNote();
      clearFeedback();
    },
  });
  const unsubscribe = store.subscribe(() => {
    if (!isDirty() && !saving && !conflict) readNote();
    else sync();
  });
  input.addEventListener('input', () => {
    if (conflict) sync();
    else clearFeedback();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!saveButton.disabled) void save();
  });

  return {
    panel,
    dispose() {
      disposed = true;
      unregister();
      unsubscribe();
    },
  };
}

export function showCompare({ main, catalog, session, router, store, player }) {
  const { clipIds, origin } = session.state.comparison;
  const clips = clipIds.map(clipId => catalog.getClip(clipId));
  const durationSec = Math.max(0, ...clips.map(clip => clip?.durationSec ?? 0));
  const pair = clips.every(Boolean) ? pairKey(...clipIds) : null;
  const section = element('section', 'panel compare-panel');
  const heading = element('div', 'page-heading');
  if (origin) {
    heading.append(button(origin.label, () => void session.returnFromComparison()));
  }
  heading.append(element('h1', '', '聞き比べ'));
  section.append(heading);

  const selections = element('div', 'compare-selections');
  let changing = false;
  for (const [index, slot] of slots.entries()) {
    const label = element('label', 'stack-field');
    const select = element('select', 'field-control');
    select.id = `comparison-slot-${slot}`;
    const empty = element('option', '', '音声を選んでください');
    empty.value = '';
    select.append(empty);
    for (const clip of catalog.clips) {
      const option = element('option', '', clipTitle(catalog, clip));
      option.value = clip.clipId;
      select.append(option);
    }
    select.value = clipIds[index] ?? '';
    select.addEventListener('change', async () => {
      const selected = select.value || null;
      select.value = clipIds[index] ?? '';
      if (changing) return;
      changing = true;
      try {
        const accepted = await session.selectComparisonClip(index, selected);
        if (accepted) main.querySelector(`#${select.id}`)?.focus();
      } finally {
        changing = false;
      }
    });
    label.append(element('span', '', `音声 ${slot}`), select);
    selections.append(label);
  }
  section.append(selections);

  const playback = element('div', 'control-row compare-transport');
  let activeSlot = null;
  const players = [];
  const switchButton = button('A/Bを切り替えて再生', () => {
    players[activeSlot === 0 ? 1 : 0].playFromStart();
  });
  switchButton.disabled = !pair;
  playback.append(switchButton);
  if (!pair) {
    playback.append(element('p', 'feedback', clipIds[0] && clipIds[0] === clipIds[1] ?
      '切り替え再生には異なる2つの音声を選んでください。' : '切り替え再生にはAとBの音声を選んでください。'));
  }
  section.append(playback);

  for (const [index, slot] of slots.entries()) {
    const clip = clips[index];
    const row = element('section', 'compare-track');
    const title = clip ? clipTitle(catalog, clip) : '未選択';
    row.append(element('h2', '', `${slot}　${title}`));
    if (clip) {
      players[index] = createClipControls({
        player, clip, title, durationSec,
        onPlay() {
          activeSlot = index;
          switchButton.textContent = `${slots[1 - index]}に切り替えて再生`;
        },
        isTarget: () => activeSlot === index,
      });
      row.append(players[index].controls);
    } else {
      row.append(linkTo({ screen: 'catalog' }, 'back-link', '図鑑から音声を選ぶ'));
    }
    section.append(row);
  }

  const note = makeNoteEditor({ pair, store, router });
  main.append(section, note.panel);
  return () => {
    players.forEach(ui => ui.dispose());
    note.dispose();
  };
}
