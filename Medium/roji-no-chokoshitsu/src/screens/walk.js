import { computeAlignment } from '../domain/map.js';
import { cardLabels, displayName, observationFields, optionIds } from '../domain/plan.js';
import { applyWalkAction, readWalk, WalkError, walkProgress } from '../domain/walk.js';
import { validateValue } from '../data/schema.js';
import { element, field } from '../ui/forms.js';
import { companionResults, remainingText, targetText, valueText } from '../ui/itinerary.js';
import { mountMapView, pinLabels } from '../ui/map-view.js';
import { actions, button, issueList, link, select } from '../ui/planning.js';

const cardText = card => `${displayName(card?.heading)}（${cardLabels[card?.kind] ?? '種別未入力'}）`;

function measures(progress) {
  return element('ul', { className: 'walk-measures' },
    element('li', {}, `この区間の行動点 ${remainingText(progress.remainingPoints)}`),
    element('li', {}, `累計実績 ${valueText(progress.actualEvaluation.totalMinutes, '分')}`),
    element('li', {}, `残り予定 ${valueText(progress.remainingMinutes, '分')}`),
    element('li', {}, targetText(progress.evaluation)));
}

function conditions(progress) {
  return element('div', {},
    element('h3', {}, '実績の条件判定'),
    companionResults(progress.actualEvaluation, { noRestLabel: '休憩の実績なし' }),
    element('h3', {}, '今後の見込み（実績を含む）'),
    progress.future.some(entry => entry.card?.kind === 'rest') ? null : element('p', { className: 'muted' }, '今後の休憩予定なし'),
    companionResults(progress.evaluation, { showPhases: true }));
}

function recordedList(snapshot, operations) {
  const records = operations.filter(operation => operation.cardId);
  if (!records.length) return element('p', { className: 'muted' }, 'カードの記録はまだありません。');
  const cards = new Map(snapshot.cards.map(card => [card.id, card]));
  const sections = new Map(snapshot.sections.map(section => [section.id, section.name]));
  return element('ol', { className: 'planning-list' }, ...records.map(record => element('li', {},
    `${sections.get(record.sectionId)} ／ ${cardText(cards.get(record.cardId))} ／ ${record.kind === 'done' ? `実行済み ${record.actualMinutes} 分` : '見送り'}`,
    record.reason ? element('p', { className: 'walk-note' }, `理由：${record.reason}`) : null,
    record.note ? element('p', { className: 'walk-note' }, `メモ：${record.note}`) : null)));
}

function showEnding(outlet, walk, operations) {
  const progress = walkProgress(walk, operations);
  outlet.append(element('section', { className: 'editor-card planning-panel walk-panel' },
    element('h2', {}, walk.status === 'completed' ? '散歩が完了しました' : '散歩を途中終了しました'),
    element('p', {}, `累計実績 ${valueText(progress.actualEvaluation.totalMinutes, '分')}`),
    progress.future.length ? element('div', {}, element('h3', {}, '未実施の合図'),
      element('ol', { className: 'planning-list' }, ...progress.future.map(entry =>
        element('li', {}, `${entry.sectionName} ／ ${cardText(entry.card)} ／ 未実施`)))) : null));
}

export const walkScreen = {
  async mount({ outlet, repository, route, router, signal, setTitle, setStorageStatus }) {
    const saved = await readWalk(repository, route.id);
    if (signal.aborted) return;
    if (!saved) {
      setTitle('散歩が見つかりません');
      return;
    }
    let { walk, operations } = saved;
    const { current, historic } = saved;
    const { mapSet, pins } = walk.snapshot;
    setTitle(walk.snapshot.planName);
    if (walk.status !== 'active') {
      showEnding(outlet, walk, operations);
      outlet.append(link('振り返りを開く', { screen: 'review', id: walk.id }));
      return;
    }

    const status = element('p', { role: 'status', className: 'muted' });
    const error = element('p', { role: 'alert', className: 'message message-error', hidden: '' });
    const reload = button('保存済みの内容を読み直す', () => void router.navigate(route, { reload: true }));
    reload.hidden = true;
    const mapHost = element('div');
    const pinInfo = element('div', { 'aria-live': 'polite' });
    const position = element('h2', { tabindex: '-1' });
    const totals = element('div');
    const controls = element('fieldset', { className: 'walk-controls', 'aria-label': '散歩の進行操作' });
    const alternatives = element('fieldset', { className: 'walk-controls', 'aria-label': '案の切り替えと途中終了' });
    const lower = element('div', { className: 'walk-layout' });
    const alignment = computeAlignment(mapSet.controlPointPairs, { current, historic });
    const mapOptions = { current, historic, alignment, pins, opacityPercent: mapSet.opacityPercent };
    let view;
    let busy = false;
    let stale = false;

    outlet.append(element('div', { className: 'walk-screen' },
      element('div', { className: 'editor-card planning-panel walk-panel' }, position, totals, status, error, reload),
      element('div', { className: 'walk-layout' },
        controls,
        element('section', { className: 'editor-card planning-panel walk-panel' },
          element('h2', {}, '散歩の地図'), element('p', { className: 'muted' }, mapSet.name), mapHost, pinInfo,
          pins.length ? element('details', {}, element('summary', {}, '地図のピン'),
            actions(...pins.map(pin => button(pin.name, () => showPin(pin.id))))) : null)),
      alternatives, lower));

    function showPin(id) {
      const pin = pins.find(item => item.id === id);
      view?.update({ ...mapOptions, selectedPinId: id, onPin: showPin });
      pinInfo.replaceChildren(pin ? element('div', {},
        element('p', {}, `${pin.name} ／ ${pinLabels[pin.kind]}`),
        pin.note ? element('p', { className: 'walk-note' }, pin.note) : null) : '');
    }

    if (current || historic) {
      view = mountMapView(mapHost, { ...mapOptions, onPin: showPin });
      signal.addEventListener('abort', () => view.destroy(), { once: true });
      if (alignment.ok) mapHost.append(element('p', { className: 'muted' }, `古地図の不透明度 ${mapSet.opacityPercent}%`));
    } else {
      mapHost.append(element('p', { className: 'muted' }, '開始時の地図画像はありません。'));
    }

    async function save(action) {
      if (busy || stale || signal.aborted) return;
      busy = controls.disabled = alternatives.disabled = true;
      error.hidden = true;
      status.textContent = '';
      try {
        ({ walk, operations } = await applyWalkAction(repository, walk, action));
      } catch (failure) {
        if (signal.aborted) return;
        stale = failure instanceof WalkError && failure.conflict;
        error.textContent = failure instanceof WalkError ? failure.message : '保存できませんでした。入力を保持しています。もう一度お試しください。';
        error.hidden = false;
        reload.hidden = !stale;
      } finally {
        busy = false;
        controls.disabled = alternatives.disabled = stale;
      }
      if (signal.aborted || !error.hidden) return;
      setStorageStatus(true);
      status.textContent = '保存済み';
      if (walk.status !== 'active') {
        controls.disabled = alternatives.disabled = true;
        await router.navigate({ screen: 'review', id: walk.id });
        return;
      }
      render();
      position.focus();
    }

    function cueForm(card) {
      const pin = pins.find(item => item.id === card.pinId);
      const time = field({ id: 'walk-time', label: '実績時間（分）', value: card.plannedMinutes, inputMode: 'numeric', required: true });
      const note = field({ id: 'walk-note', label: 'メモ（任意）' });
      const reason = field({ id: 'walk-skip-reason', label: '見送りの理由（任意）' });
      time.input.addEventListener('input', () => time.setError(null));
      function done() {
        const result = validateValue('actualMinutes', time.input.value);
        if (!result.ok) {
          time.setError(result.reason);
          time.input.focus();
          return;
        }
        void save({ kind: 'done', cardId: card.id, actualMinutes: result.value, note: note.input.value });
      }
      return element('section', { className: 'editor-card planning-panel walk-panel' },
        element('h2', {}, '次の合図'), element('h3', {}, cardText(card)),
        element('p', {}, `予定 ${card.plannedMinutes} 分 ／ ${card.points} 点`),
        pin ? element('p', {}, `場所：${pin.name}`, pin.note ? element('span', { className: 'walk-note' }, ` ／ ${pin.note}`) : null) : null,
        ...Object.entries(observationFields).filter(([key]) => card[key]).map(([key, label]) =>
          element('p', { className: 'walk-note' }, `${label}：${card[key]}`)),
        time.node, note.node, reason.node,
        element('div', { className: 'walk-record-actions' }, button('実行済み', done, { primary: true }),
          button('見送り', () => void save({ kind: 'skipped', cardId: card.id, note: note.input.value, reason: reason.input.value }))));
    }

    function switchPanel(progress) {
      const options = optionIds(progress.section).filter(id => id !== progress.activeOption.id)
        .map(id => walkProgress(walk, operations, id)).filter(candidate => candidate.option);
      if (!options.length) return null;
      const preview = element('div', { className: 'walk-switch-preview' });
      const reason = field({ id: 'walk-switch-reason', label: '切り替えの理由（任意）' });
      const picker = select('walk-option', '切り替え先', [['', '案を選択'], ...options.map(candidate =>
        [candidate.option.id, `${candidate.option.name}${candidate.issues.length ? '（切り替え不可）' : ''}`])], '', id => {
        const candidate = options.find(item => item.option.id === id);
        preview.replaceChildren();
        if (!candidate) return;
        preview.append(measures(candidate),
          candidate.remaining.length ? element('ol', { className: 'planning-list' }, ...candidate.remaining.map(entry =>
            element('li', {}, `${cardText(entry.card)} ／ ${valueText(entry.card?.plannedMinutes, '分')}${entry.pinName ? ` ／ ${entry.pinName}` : ''}`))) :
            element('p', {}, candidate.issues.length ? '表示できる残りの合図はありません。' : 'この区間の残りの合図なし'),
          ...(candidate.issues.length ? [issueList(walk.snapshot, candidate.issues)] : []),
          conditions(candidate), reason.node,
          button('確認して切り替える', () => void save({ kind: 'switch', optionId: id, reason: reason.input.value }),
            { primary: true, disabled: Boolean(candidate.issues.length) }));
      });
      return element('section', { className: 'editor-card planning-panel walk-panel' },
        element('h2', {}, '案の切り替え'), picker.node, preview);
    }

    function render() {
      const progress = walkProgress(walk, operations);
      const card = progress.remaining[0]?.card;
      position.textContent = `区間 ${progress.sectionIndex + 1} / ${walk.snapshot.sections.length}　${progress.section.name}`;
      totals.replaceChildren(element('p', {}, `採用中の案：${progress.activeOption.name}`), measures(progress));
      const complete = !card && !progress.nextSection;
      const endActions = element('div', { className: 'actions' });
      if (!complete) {
        const cancel = button('終了を取り消す', () => { endActions.replaceChildren(end); end.focus(); });
        const end = button('途中終了する', () => {
          endActions.replaceChildren(
            element('p', {}, '残りの合図を未実施として終了しますか？'),
            cancel, button('確認して途中終了', () => void save({ kind: 'endEarly' }), { primary: true }));
          cancel.focus();
        });
        endActions.append(end);
      }
      controls.replaceChildren(
        card ? cueForm(card) : element('section', { className: 'editor-card planning-panel walk-panel' },
          element('h2', {}, 'この区間の残りの合図なし'),
          button(complete ? '散歩を完了する' : '次の区間へ',
            () => void save({ kind: complete ? 'complete' : 'advance' }), { primary: true })));
      alternatives.replaceChildren(...[switchPanel(progress), endActions].filter(Boolean));
      lower.replaceChildren(
        element('section', { className: 'editor-card planning-panel walk-panel' }, element('h2', {}, '同行者の条件'), conditions(progress)),
        element('section', { className: 'editor-card planning-panel walk-panel' }, element('h2', {}, '処理済みの合図'), recordedList(walk.snapshot, operations)));
      showPin(card?.pinId);
    }

    render();
  },
};
