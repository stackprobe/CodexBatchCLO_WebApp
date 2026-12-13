import {
  ALL, FEATURE_OPTIONS, OBSERVATION_STATUSES, UNKNOWN, createObservation, formatLocalDateTime, toLocalDateTime,
} from '../core/model.js';
import { FEATURE_LABELS, matchObservationClips, validateObservation } from '../domain/observations.js';
import { button, element, linkTo } from '../ui/elements.js';
import { createClipControls } from '../ui/timeline.js';
import { clipTitle } from './catalog.js';

const listRoute = { screen: 'observations' };
const newRoute = { ...listRoute, observationId: 'new' };
const detailRoute = observationId => ({ ...listRoute, observationId });
const unknownOption = [UNKNOWN, '不明'];

function selectOptions(select, options, value) {
  select.replaceChildren(...options.map(([id, label]) => {
    const option = element('option', '', label);
    option.value = id;
    return option;
  }));
  select.value = value;
}

function field(label, input = element('select', 'field-control')) {
  const wrapper = element('div', 'observation-field');
  const name = element('label', 'stack-field');
  name.append(element('span', '', label), input);
  wrapper.append(name);
  return { wrapper, input };
}

function makeObservationList({ catalog, store, session }, currentId) {
  const panel = element('section', 'panel observation-list-panel');
  const filter = field('状態で絞り込む');
  const results = element('div', 'catalog-results');
  const filterState = session.state.observations;
  selectOptions(filter.input, [[ALL, 'すべて'], ...Object.entries(OBSERVATION_STATUSES)], filterState.statusFilter);
  panel.append(
    element('h2', '', '観察記録'),
    linkTo(newRoute, 'button button-primary', '新規記録'),
    filter.wrapper,
    results,
  );

  function renderList() {
    const records = store.getSnapshot().data.observations;
    const status = filter.input.value;
    const items = records.filter(record => status === ALL || record.status === status)
      .sort((a, b) => new Date(b.observedAt) - new Date(a.observedAt));
    const count = element('p', 'count', `${items.length}件`);
    count.setAttribute('role', 'status');
    results.replaceChildren(count);
    if (!items.length) {
      if (!records.length) {
        results.append(element('p', '', '観察記録はまだありません。新規記録から始められます。'));
      } else {
        results.append(element('p', '', 'この状態の観察記録はありません。'), button('絞り込みを解除', () => {
          filter.input.value = ALL;
          changeFilter();
          filter.input.focus();
        }));
      }
      return;
    }

    const list = element('ul', 'bird-list');
    for (const record of items) {
      const row = element('li');
      const link = linkTo(detailRoute(record.observationId), 'bird-link observation-link');
      if (record.observationId === currentId()) link.setAttribute('aria-current', 'page');
      const summary = element('span');
      const environment = catalog.getEnvironment(record.environmentId)?.name ?? '環境不明';
      summary.append(
        element('strong', '', formatLocalDateTime(record.observedAt)),
        element('small', '', `${environment}・候補 ${record.candidateClipIds.length}件`),
      );
      link.append(summary, element('span', 'count', OBSERVATION_STATUSES[record.status]));
      row.append(link);
      list.append(row);
    }
    results.append(list);
  }

  function changeFilter() {
    filterState.statusFilter = filter.input.value;
    renderList();
  }

  filter.input.addEventListener('change', changeFilter);
  renderList();
  return { panel, renderList };
}

function makeObservationEditor({ route, catalog, store, session, router, player }, refreshList) {
  const findRecord = id => store.getSnapshot().data.observations.find(record => record.observationId === id) ?? null;
  let baseline = findRecord(route.observationId);
  let seed = baseline ?? createObservation();
  let cleanDraft;
  let candidateIds;
  let saving;
  let opening = false;
  let conflicted = false;
  let disposed = false;
  let candidatePlayers = [];
  const observationState = session.state.observations;
  const returned = observationState.comparisonReturn;
  if (returned?.observationId === route.observationId) observationState.comparisonReturn = null;

  const panel = element('section', 'panel observation-editor');
  const heading = element('h2');
  const form = element('form', 'observation-form');
  form.noValidate = true;
  const editable = element('fieldset', 'observation-form');
  editable.setAttribute('aria-label', '観察の入力');

  const localTime = field('観察日時', element('input', 'field-control'));
  localTime.input.type = 'datetime-local';
  localTime.input.required = true;
  const environment = field('環境');
  selectOptions(environment.input,
    [unknownOption, ...catalog.environments.map(entry => [entry.environmentId, entry.name])], UNKNOWN);
  const features = element('fieldset', 'observation-features');
  features.append(element('legend', '', '聞いた特徴（1項目以上）'));
  const featureFields = Object.fromEntries(Object.entries(FEATURE_OPTIONS).map(([key, options]) => {
    const control = field(FEATURE_LABELS[key]);
    selectOptions(control.input, [unknownOption, ...Object.entries(options)], UNKNOWN);
    features.append(control.wrapper);
    return [key, control];
  }));
  const note = field('自由メモ（任意）', element('textarea', 'field-control'));
  note.input.rows = 3;
  const noteCount = element('p', 'count');
  noteCount.id = 'observation-note-count';
  note.input.setAttribute('aria-describedby', noteCount.id);
  note.wrapper.append(noteCount);
  const basics = element('div', 'observation-fields');
  basics.append(localTime.wrapper, environment.wrapper);

  const suggestions = element('section', 'observation-section');
  const matchRows = element('ul', 'observation-matches');
  const matchStatus = element('p', 'feedback');
  matchStatus.setAttribute('role', 'status');
  const manual = field('図鑑の全音声から手動で追加');
  selectOptions(manual.input, [['', '音声例を選ぶ'], ...catalog.clips.map(clip => [clip.clipId, clipTitle(catalog, clip)])], '');
  const manualAdd = button('候補に追加', () => {
    addCandidate(manual.input.value);
    manual.input.value = '';
    syncCandidateActions();
    manual.input.focus();
  });
  const manualRow = element('div', 'observation-action-field');
  manualRow.append(manual.wrapper, manualAdd);
  suggestions.append(element('h3', '', '特徴に一致する音声例'), matchStatus, matchRows, manualRow);

  const candidateSection = element('section', 'observation-section');
  const candidateRows = element('div', 'observation-candidates');
  const compareFields = element('div', 'observation-fields');
  const comparison = [field('聞き比べの音声 A'), field('聞き比べの音声 B')].map(control => {
    compareFields.append(control.wrapper);
    control.input.addEventListener('change', syncCandidateActions);
    return control.input;
  });
  const compareHelp = element('p', 'feedback');
  compareHelp.setAttribute('role', 'status');
  const compareButton = button('選んだ2例を聞き比べる', () => void openComparison());
  candidateSection.append(element('h3', '', '追加した候補'), candidateRows, compareFields, compareButton, compareHelp);

  const status = field('状態');
  selectOptions(status.input, Object.entries(OBSERVATION_STATUSES), 'pending');
  const decision = field('決定する音声例');
  const decisionNotice = element('p', 'feedback');
  decisionNotice.setAttribute('role', 'status');
  const stateFields = element('div', 'observation-fields');
  stateFields.append(status.wrapper, decision.wrapper);
  editable.append(basics, features, note.wrapper, suggestions, candidateSection, stateFields, decisionNotice);
  const saveButton = element('button', 'button button-primary', '観察を保存');
  saveButton.type = 'submit';
  const feedback = element('p', 'feedback');
  feedback.setAttribute('role', 'status');
  const reloadButton = button('最新の観察を開き直す', () => {
    const snapshot = store.refresh();
    if (!snapshot.writable) {
      fail(snapshot.error);
      return;
    }
    const record = findRecord(seed.observationId);
    if (!record) {
      loadDraft(null, seed);
      void router.navigate(listRoute);
      return;
    }
    loadDraft(record);
    localTime.input.focus();
  });
  const actions = element('div', 'control-row');
  actions.append(saveButton, reloadButton);
  form.append(editable, actions, feedback);
  panel.append(heading, form);

  const fields = { localTime, ...featureFields, note, decidedClipId: decision };
  const errors = Object.fromEntries(Object.entries(fields).map(([key, control]) => {
    const message = element('p', 'feedback');
    message.id = `observation-error-${key}`;
    message.dataset.error = 'true';
    const description = control.input.getAttribute('aria-describedby');
    control.input.setAttribute('aria-describedby', [description, message.id].filter(Boolean).join(' '));
    control.wrapper.append(message);
    return [key, message];
  }));

  const clipName = id => {
    const clip = catalog.getClip(id);
    return clip ? clipTitle(catalog, clip) : '音声例なし';
  };
  const readFeatures = () => Object.fromEntries(Object.entries(featureFields).map(([key, control]) =>
    [key, control.input.value]));
  const readDraft = () => ({
    ...seed,
    localTime: localTime.input.validity.badInput ? '' : localTime.input.value,
    environmentId: environment.input.value,
    features: readFeatures(),
    note: note.input.value,
    candidateClipIds: [...candidateIds],
    status: status.input.value,
    decidedClipId: status.input.value === 'decided' ? decision.input.value || null : null,
  });
  const isDirty = () => JSON.stringify(readDraft()) !== cleanDraft || localTime.input.validity.badInput;
  const selectedPair = () => comparison.map(input => input.value);
  const canCompare = () => {
    const [a, b] = selectedPair();
    return a !== b && [a, b].every(id => candidateIds.includes(id) && catalog.getClip(id));
  };

  function showFeedback(message = '', error = false) {
    if (error) feedback.dataset.error = 'true';
    else delete feedback.dataset.error;
    feedback.textContent = message;
  }

  function fail(message) {
    showFeedback(message, true);
    return { ok: false, handled: true, message };
  }

  function showErrors(messages = {}) {
    for (const [key, node] of Object.entries(errors)) {
      node.textContent = messages[key] ?? '';
      if (messages[key]) fields[key].input.setAttribute('aria-invalid', 'true');
      else fields[key].input.removeAttribute('aria-invalid');
    }
  }

  function syncCandidateActions() {
    manualAdd.disabled = !manual.input.value || candidateIds.includes(manual.input.value);
    for (const add of matchRows.querySelectorAll('button')) {
      add.disabled = candidateIds.includes(add.value);
      add.textContent = add.disabled ? '追加済み' : '候補に追加';
    }
    const needsSave = !baseline || isDirty();
    compareButton.disabled = opening || conflicted || !canCompare() || (needsSave && !store.getSnapshot().writable);
    const message = canCompare() ? (needsSave ? '観察を保存してから聞き比べを開きます。' : '') :
      '再生できる異なる候補をAとBに選ぶと、聞き比べを開けます。';
    if (compareHelp.textContent !== message) compareHelp.textContent = message;
  }

  function sync() {
    heading.textContent = baseline ? '観察の詳細・編集' : '新規の観察';
    const writable = store.getSnapshot().writable;
    editable.disabled = Boolean(saving);
    decision.wrapper.hidden = status.input.value !== 'decided';
    saveButton.disabled = Boolean(saving) || opening || conflicted || !writable;
    saveButton.textContent = saving ? '保存中' : '観察を保存';
    reloadButton.hidden = !conflicted;
    reloadButton.disabled = Boolean(saving) || opening;
    noteCount.textContent = `${note.input.value.trim().length}／500文字`;
    syncCandidateActions();
    router.syncBeforeUnload();
  }

  function renderMatches() {
    const matches = matchObservationClips(catalog, environment.input.value, readFeatures());
    matchStatus.textContent = matches.length ? `${matches.length}件` :
      '一致する音声例がありません。図鑑の全音声から手動で追加するか、特徴を1項目以上入力して保留で保存できます。';
    matchRows.replaceChildren(...matches.map(({ clip, matches: keys }) => {
      const row = element('li');
      const title = clipName(clip.clipId);
      const summary = element('div');
      const matched = keys.map(key => `${FEATURE_LABELS[key]}（${FEATURE_OPTIONS[key][clip.features[key]]}）`);
      const add = button('候補に追加', () => {
        addCandidate(clip.clipId);
        candidateRows.focus();
      });
      add.value = clip.clipId;
      add.setAttribute('aria-label', `${title}を候補に追加`);
      summary.append(element('strong', '', title), element('p', 'feedback', `一致 ${keys.length}項目 · ${matched.join('、')}`));
      row.append(summary, add);
      return row;
    }));
  }

  function renderCandidates(pair = selectedPair(), decidedId = decision.input.value) {
    for (const ui of candidatePlayers) ui.dispose();
    candidatePlayers = [];
    candidateRows.tabIndex = -1;
    candidateRows.setAttribute('aria-label', '追加した候補');
    candidateRows.replaceChildren();
    if (!candidateIds.length) candidateRows.append(element('p', 'feedback', '追加した候補はありません。'));
    for (const id of candidateIds) {
      const clip = catalog.getClip(id);
      const title = clipName(id);
      const row = element('div', 'clip-card observation-candidate');
      const remove = button('候補から外す', () => {
        if (player.getState().target === id) player.stop();
        candidateIds = candidateIds.filter(candidate => candidate !== id);
        if (decision.input.value === id || (status.input.value === 'decided' && baseline?.decidedClipId === id)) {
          status.input.value = 'pending';
          decision.input.value = '';
          decisionNotice.textContent = '決定した音声例を外したため、保存すると決定が解除され、保留になります。';
        }
        renderCandidates();
        onInput();
        candidateRows.focus();
      });
      remove.setAttribute('aria-label', `${title}を候補から外す`);
      const top = element('div', 'observation-action-field');
      top.append(element('h4', '', title), remove);
      row.append(top);
      if (clip) {
        const ui = createClipControls({ player, clip, title });
        candidatePlayers.push(ui);
        row.append(ui.controls);
      } else {
        const play = button('再生', () => {});
        play.disabled = true;
        row.append(play);
      }
      candidateRows.append(row);
    }
    const options = candidateIds.map(id => [id, clipName(id)]);
    selectOptions(decision.input, [['', '候補から選ぶ'], ...options], candidateIds.includes(decidedId) ? decidedId : '');
    const playable = options.filter(([id]) => catalog.getClip(id));
    comparison.forEach((input, index) => {
      const value = playable.some(([id]) => id === pair[index]) ? pair[index] : '';
      selectOptions(input, [['', '候補から選ぶ'], ...playable], value);
      input.disabled = !playable.length;
    });
  }

  function loadDraft(record, initial = record ?? createObservation(), pair) {
    baseline = record;
    seed = initial;
    localTime.input.value = toLocalDateTime(seed.observedAt);
    environment.input.value = seed.environmentId;
    for (const [key, control] of Object.entries(featureFields)) control.input.value = seed.features[key];
    note.input.value = seed.note;
    candidateIds = [...seed.candidateClipIds];
    status.input.value = seed.status;
    manual.input.value = '';
    decisionNotice.textContent = '';
    conflicted = false;
    showErrors();
    showFeedback();
    if (player.getState().target) player.stop();
    renderMatches();
    renderCandidates(pair, seed.decidedClipId);
    cleanDraft = JSON.stringify(readDraft());
    sync();
  }

  function onInput() {
    showErrors();
    if (!feedback.dataset.error) showFeedback();
    sync();
  }

  function addCandidate(id) {
    if (!catalog.getClip(id) || candidateIds.includes(id)) return;
    candidateIds.push(id);
    renderCandidates();
    onInput();
  }

  async function writeRecord(record) {
    const id = record.observationId;
    const result = await store.commit(data => {
      const index = data.observations.findIndex(entry => entry.observationId === id);
      if (index === -1) data.observations.push(record);
      else data.observations[index] = record;
      return data;
    }, { expectedRecord: { collection: 'observations', id, value: baseline } });
    if (!result.ok) {
      conflicted = result.code === 'conflict';
      return fail(result.message);
    }
    if (disposed) return result;
    const created = !baseline;
    baseline = result.data.observations.find(entry => entry.observationId === id);
    seed = baseline;
    note.input.value = baseline.note;
    cleanDraft = JSON.stringify(readDraft());
    decisionNotice.textContent = '';
    if (created) {
      router.replaceObservationCreation(id);
      refreshList();
    }
    showFeedback('観察を保存しました。');
    return result;
  }

  function save() {
    if (saving) return saving;
    if (conflicted) return { ok: false, handled: true };
    showFeedback();
    const { errors: invalid, record } = validateObservation(readDraft(), baseline);
    showErrors(invalid);
    const firstError = Object.keys(invalid)[0];
    if (firstError) {
      fields[firstError].input.focus();
      return fail('入力内容を確認してください。');
    }
    saving = Promise.resolve().then(() => writeRecord(record))
      .catch(() => fail('観察を保存できませんでした。もう一度お試しください。'))
      .finally(() => {
        saving = undefined;
        if (!disposed) sync();
      });
    sync();
    return saving;
  }

  async function openComparison() {
    if (opening || saving || conflicted || !canCompare()) return;
    const clipIds = selectedPair();
    opening = true;
    sync();
    try {
      if ((!baseline || isDirty()) && !(await save()).ok) return;
      if (disposed) return;
      const result = await session.openComparison({
        clipIds,
        origin: { route: detailRoute(baseline.observationId), label: '観察に戻る', candidateClipIds: clipIds },
      });
      if (!result.ok && !disposed) fail(result.message ?? '聞き比べを開けませんでした。もう一度お試しください。');
    } catch {
      if (!disposed) fail('聞き比べを開けませんでした。もう一度お試しください。');
    } finally {
      opening = false;
      if (!disposed) sync();
    }
  }

  loadDraft(baseline, seed, returned?.observationId === route.observationId ? returned.candidateClipIds : undefined);
  const unregister = router.registerLeaveGuard({
    isDirty, save,
    async discard() {
      if (saving) await saving;
      cleanDraft = JSON.stringify(readDraft());
    },
  });
  for (const control of [environment, ...Object.values(featureFields)]) {
    control.input.addEventListener('input', () => {
      renderMatches();
      onInput();
    });
  }
  for (const control of [localTime, note, decision]) control.input.addEventListener('input', onInput);
  status.input.addEventListener('input', () => {
    if (status.input.value === 'pending') decision.input.value = '';
    decisionNotice.textContent = '';
    onInput();
  });
  manual.input.addEventListener('change', syncCandidateActions);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!saveButton.disabled) void save();
  });

  return {
    panel,
    update() {
      const record = findRecord(seed.observationId);
      if (baseline && !record && !saving && store.getSnapshot().writable && !isDirty() && !conflicted) {
        void router.navigate(listRoute);
      } else if (baseline && record && !isDirty() && !saving && !conflicted &&
          JSON.stringify(record) !== JSON.stringify(baseline)) {
        loadDraft(record, record, selectedPair());
      } else {
        sync();
      }
    },
    dispose() {
      disposed = true;
      unregister();
      for (const ui of candidatePlayers) ui.dispose();
    },
  };
}

export function showObservations(context) {
  const { main, route, router, store } = context;
  const heading = element('div', 'page-heading');
  heading.append(element('h1', '', '観察ノート'));
  const layout = element('div', 'overview observation-overview');
  const list = makeObservationList(context, () => router.getCurrent().route.observationId);
  const editor = route.observationId ? makeObservationEditor(context, list.renderList) : null;
  if (editor) layout.append(editor.panel);
  layout.append(list.panel);
  main.append(heading, layout);
  const unsubscribe = store.subscribe(() => {
    list.renderList();
    editor?.update();
  });
  return () => {
    unsubscribe();
    editor?.dispose();
  };
}
