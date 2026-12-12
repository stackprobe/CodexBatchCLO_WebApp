import { getTrains } from '../catalog.js';
import { PLAN_STATUS } from '../model.js';
import { calculateDraft, defaultPlannedStart, resolvePlannedStart, saveDraft, startPlan } from '../planning.js';
import { formatDateTime, formatGateDeadline, formatUtcOffset, ValidationError } from '../time.js';
import { createField, element, formatDuration, formatMargin, showFieldError, singleFlight } from '../ui.js';
import { actions, button, input, note, panel, pointName, segmentName, select, setChoices } from './catalog-ui.js';

function trainLabel(data, train) {
  const station = data.stations.find(({ id }) => id === train.stationId);
  const direction = data.directions.find(({ id }) => id === train.directionId);
  return `${station.name}／${direction.name} ${formatDateTime(train.departure)}発`;
}

function draftInput(trainId = '', plannedStart = null, placeIds = []) {
  return { trainId, plannedStart, date: plannedStart?.localDate ?? '', time: plannedStart?.localTime ?? '',
    placeIds: [...placeIds] };
}

function metric(label, value, className) {
  return element('div', { className }, element('dt', { text: label }), element('dd', { text: value }));
}

export function mount(container, context) {
  let snapshot = context.store.getSnapshot();
  const data = () => snapshot.data;
  const { trainId, newDraft, resume } = context.params;
  const drafts = () => data().plans.filter(({ status }) => status === PLAN_STATUS.draft)
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  const requested = context.params.planId;
  const existing = requested ? drafts().find(({ id }) => id === requested)
    : !newDraft && !trainId && !resume ? drafts()[0] : undefined;
  const train = data().trains.find(({ id }) => id === trainId);
  let planId = existing?.id;
  let edit = resume ? resume.input : existing ? draftInput(existing.trainId, existing.plannedStart, existing.placeIds)
    : draftInput(train?.id, train ? defaultPlannedStart(train, context.now()) : null);
  let initial = resume?.initial ?? JSON.stringify(edit);
  let disposed = false;
  let leaving = false;
  const dirty = () => JSON.stringify(edit) !== initial;
  context.setDirty(dirty);

  function render(message = '') {
    const status = element('p', {
      className: 'catalog-status', text: message, attributes: { role: 'status', tabindex: '-1' },
    });
    const main = element('div', { className: 'catalog-main' }, status);
    container.replaceChildren(main);
    const active = data().plans.find(({ status }) => status === PLAN_STATUS.active);
    if (active) {
      main.append(panel('進行中の計画', note(`${active.currentTrain.stationName}／${active.currentTrain.directionName} ${formatDateTime(active.currentTrain.departure)}発`),
        actions(button('進行中の計画を開く', () => context.navigate('day', { planId: active.id }), ''))));
    }
    const trains = getTrains(data());
    if (!trains.length) {
      main.append(panel('利用する便を登録', note('計画を作成するには、発車時刻表で便を登録してください。'),
        actions(button('発車時刻表を開く', () => context.navigate('timetable'), ''))));
      return;
    }
    const savedDrafts = drafts();
    const chooser = select(savedDrafts.map((draft) => ({
      id: draft.id,
      name: `${trainLabel(data(), trains.find(({ id }) => id === draft.trainId))}（更新 ${new Date(draft.updatedAtMs).toLocaleString('ja-JP')}）`,
    })), planId, '下書きを選択');
    chooser.firstElementChild.disabled = true;
    chooser.disabled = !savedDrafts.length;
    chooser.addEventListener('change', async () => {
      if (!await context.navigate('plans', { planId: chooser.value })) chooser.value = planId ?? '';
    });
    const draftField = createField({ id: 'plan-draft', label: '保存済みの下書き', control: chooser });
    main.append(panel('下書き', savedDrafts.length ? draftField.node : note('保存済みの下書きはありません。'),
      actions(button('新しい下書き', () => context.navigate('plans', { newDraft: true })))));
    renderEditor(main, trains);
    if (message) status.focus();
  }

  function renderEditor(main, trains) {
    const trainControl = select(trains.map((train) => ({ id: train.id, name: trainLabel(data(), train) })),
      edit.trainId, '便を選択');
    const dateControl = input('text', edit.date, { placeholder: '2026-12-13' });
    const timeControl = input('text', edit.time, { placeholder: '15:10' });
    const addControl = select([], '', '訪問先を選択');
    const fields = {
      trainId: createField({ id: 'plan-train', label: '利用予定便', control: trainControl }),
      date: createField({ id: 'plan-date', label: '開始予定日（YYYY-MM-DD）', control: dateControl }),
      time: createField({ id: 'plan-time', label: '開始予定時刻（24時間制 HH:MM）', control: timeControl }),
      placeIds: createField({ id: 'plan-place', label: '追加する訪問先', control: addControl }),
    };
    const error = element('p', { className: 'field-error', attributes: { role: 'alert', tabindex: '-1' } });
    error.hidden = true;
    const offset = note('');
    const itinerary = element('div', { className: 'plan-stack' });
    const summary = element('div', { className: 'plan-stack', attributes: { 'aria-live': 'polite' } });
    const add = button('追加');

    function clearErrors() {
      error.hidden = true;
      Object.values(fields).forEach((field) => field.setError());
    }

    function showError(cause) {
      if (showFieldError(cause, fields)) return;
      error.hidden = false;
      error.textContent = cause.message;
      error.focus();
    }

    function selectedTrain() {
      return trains.find(({ id }) => id === edit.trainId);
    }

    function plannedStart() {
      return resolvePlannedStart(edit.date, edit.time, edit.plannedStart);
    }

    function refreshSummary() {
      const train = selectedTrain();
      let start = null;
      try {
        start = plannedStart();
      } catch (cause) {
        if (!(cause instanceof ValidationError)) throw cause;
      }
      offset.textContent = start ? formatUtcOffset(start.utcOffsetMinutes) : '';
      offset.hidden = !start;
      if (!train) {
        itinerary.replaceChildren(note('便を選ぶと、同じ駅の訪問先を追加できます。'));
        summary.replaceChildren(note('便と開始予定を設定すると、寄り道に使える時間を確認できます。'));
        return;
      }
      const calculation = calculateDraft(data(), { ...edit, plannedStart: start });
      renderRoute(train, calculation.legs);
      summary.replaceChildren(element('dl', { className: 'plan-metrics' },
        metric('発車日時', formatDateTime(train.departure)),
        metric('改札に戻る期限', formatGateDeadline(train)),
        metric('持ち時間', formatDuration(calculation.holdingSeconds)),
        metric('乗車準備', `${train.preparationMinutes}分`),
        metric('寄り道に使える時間', formatDuration(calculation.availableSeconds)),
        metric('移動の合計', formatDuration(calculation.travelSeconds)),
        metric('滞在の合計', formatDuration(calculation.staySeconds)),
        metric('全所要時間', formatDuration(calculation.durationSeconds)),
        metric('余裕', formatMargin(calculation.marginSeconds),
          calculation.marginSeconds < 0 ? 'plan-overrun' : 'plan-margin')));
      if (calculation.missingSegments.length) {
        summary.append(element('h3', { text: '未入力区間' }),
          element('ul', { className: 'catalog-list' }, ...calculation.missingSegments.map((leg) => {
            const label = segmentName(data(), leg);
            const open = () => context.navigate('places', {
              stationId: leg.stationId, fromPointId: leg.fromPointId, toPointId: leg.toPointId,
              returnScreen: 'plans', planId, returnParams: { planId, resume: { input: { ...edit }, initial } },
              returnHasPendingInput: dirty(),
            }, { preserveInput: true });
            return element('li', { className: 'catalog-row' }, element('span', { text: label }),
              button('区間時間を入力', open, 'secondary', `${label}の区間時間を入力`));
          })));
      }
    }

    function renderRoute(train, legs) {
      const start = element('li', { className: 'catalog-card', text: '改札から出発' });
      if (!edit.placeIds.length) {
        itinerary.replaceChildren(note('立ち寄りなしで改札に待機します。行程の所要時間は0分です。'));
        return;
      }
      const rows = legs.map((leg, index) => {
        const name = pointName(data(), train.stationId, leg.toPointId);
        const travel = note(`移動 ${leg.travelMinutes === null ? '未入力' : `${leg.travelMinutes}分`}`);
        if (index === edit.placeIds.length) {
          return element('li', { className: 'catalog-card' }, travel, element('h3', { text: '改札へ帰着' }));
        }
        const up = button('上へ', () => move(index, -1, '上へ'),
          'secondary', `${name}を上へ`);
        const down = button('下へ', () => move(index, 1, '下へ'),
          'secondary', `${name}を下へ`);
        up.disabled = index === 0;
        down.disabled = index === edit.placeIds.length - 1;
        const remove = button('外す', () => {
          edit.placeIds = edit.placeIds.filter((id) => id !== leg.toPointId);
          update();
          addControl.focus();
        }, 'secondary', `${name}を行程から外す`);
        return element('li', { className: 'catalog-card', attributes: { 'data-plan-point': leg.toPointId } },
          travel, element('h3', { text: name }), note(`滞在 ${leg.stayMinutes}分`), actions(up, down, remove));
      });
      itinerary.replaceChildren(element('ol', { className: 'catalog-list' }, start, ...rows));
    }

    function move(index, offset, label) {
      const placeId = edit.placeIds[index];
      const next = [...edit.placeIds];
      [next[index], next[index + offset]] = [next[index + offset], next[index]];
      edit.placeIds = next;
      update();
      const row = itinerary.querySelector(`[data-plan-point="${placeId}"]`);
      const buttons = [...row.querySelectorAll('button:not(:disabled)')];
      (buttons.find((control) => control.textContent === label) ?? buttons[0]).focus();
    }

    function update() {
      clearErrors();
      const train = selectedTrain();
      const candidates = data().places.filter(({ id, stationId }) =>
        stationId === train?.stationId && !edit.placeIds.includes(id));
      setChoices(addControl, candidates, '', candidates.length ? '訪問先を選択' : '追加できる訪問先はありません');
      addControl.disabled = !candidates.length;
      add.disabled = true;
      refreshSummary();
    }

    addControl.addEventListener('change', () => { add.disabled = !addControl.value; });
    add.addEventListener('click', () => {
      if (!addControl.value || edit.placeIds.includes(addControl.value)) return;
      edit.placeIds = [...edit.placeIds, addControl.value];
      update();
      if (addControl.disabled) itinerary.querySelector('button:not(:disabled)')?.focus();
      else addControl.focus();
    });
    trainControl.firstElementChild.disabled = true;
    trainControl.addEventListener('change', async () => {
      const previous = selectedTrain();
      const next = trains.find(({ id }) => id === trainControl.value);
      trainControl.value = edit.trainId;
      if (!next) return;
      const stationChanged = previous && previous.stationId !== next.stationId;
      if (stationChanged && !await context.confirm({
        title: '別の駅の便に変更しますか',
        message: '便を変更すると、現在の訪問先の選択がすべて解除されます。',
        acceptLabel: '便を変更する',
      })) return;
      if (disposed) return;
      if (!previous && !edit.date && !edit.time) {
        const start = defaultPlannedStart(next, context.now());
        edit = draftInput(next.id, start);
        dateControl.value = edit.date;
        timeControl.value = edit.time;
      }
      edit.trainId = next.id;
      if (stationChanged) edit.placeIds = [];
      trainControl.value = edit.trainId;
      update();
    });
    for (const [key, control] of [['date', dateControl], ['time', timeControl]]) {
      control.addEventListener('input', () => {
        edit[key] = control.value;
        clearErrors();
        refreshSummary();
      });
    }

    async function commit(start) {
      if (leaving || disposed) return;
      clearErrors();
      let nextId;
      try {
        const nowMs = context.now();
        const changes = { ...edit, plannedStart: plannedStart() };
        snapshot = context.store.commit(snapshot.revision, (next) => {
          nextId = saveDraft(next, changes, nowMs, planId).id;
          if (start) startPlan(next, nextId, nowMs);
        });
        planId = nextId;
        edit.plannedStart = changes.plannedStart;
        initial = JSON.stringify(edit);
      } catch (cause) {
        showError(cause);
        return;
      }
      if (start) {
        leaving = true;
        try {
          if (!await context.navigate('day', { planId }) && !disposed) render('計画を開始しました。');
        } finally {
          leaving = false;
        }
      } else {
        render('下書きを保存しました。');
      }
    }

    const save = button('下書きを保存');
    const start = button('開始', null, '');
    save.addEventListener('click', singleFlight(save, () => commit(false)));
    start.addEventListener('click', singleFlight(start, () => commit(true)));
    main.append(panel(planId ? '下書きを編集' : '計画を作成',
      fields.trainId.node, element('div', { className: 'catalog-fields' }, fields.date.node, fields.time.node), offset),
    element('div', { className: 'plan-layout' }, panel('行程', itinerary, fields.placeIds.node, actions(add)),
      panel('時間内訳', summary)),
    panel('計画の確定', error, actions(save, start)));
    update();
  }

  render(requested && !existing && !resume ? '指定された下書きが見つかりません。' : '');
  return () => { disposed = true; };
}
