import { applyDayAction, buildOptions, getActualTrainChoices, getDayVisits } from '../day.js';
import { PLAN_STATUS, VISIT_STATUS } from '../model.js';
import { captureLocalDateTime, formatDateTime, formatGateDeadline } from '../time.js';
import { createField, element, formatDuration as duration, formatMargin, showFieldError, singleFlight } from '../ui.js';
import { actions, button, input, note, panel, select } from './catalog-ui.js';

const VISIT_LABELS = { pending: '未訪問', staying: '滞在中', completed: '完了', skipped: '見送り' };
const NO_TRAIN = 'none';
const trainName = (train) => `${train.stationName}駅 ／ ${train.directionName}方面 ${formatDateTime(train.departure)}発`;

function formatWithSeconds(value) {
  const seconds = String(new Date(value.epochMs + Math.round(value.utcOffsetMinutes * 60_000)).getUTCSeconds()).padStart(2, '0');
  return formatDateTime({ ...value, localTime: `${value.localTime}:${seconds}` });
}

function metric(label, value) {
  return element('div', {}, element('dt', { text: label }), value);
}

function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

export function mount(container, context) {
  let snapshot = context.store.getSnapshot();
  let plan = snapshot.data.plans.find(({ id, status }) =>
    status === PLAN_STATUS.active && (!context.params.planId || context.params.planId === id));
  if (!plan) {
    container.append(panel('進行中の計画はありません', note('計画を開始すると、当日の行程が表示されます。'),
      actions(button('計画を開く', () => context.navigate('plans'), ''))));
    return;
  }

  let disposed = false;
  let busy = false;
  let readEtaDraft;
  let finishDirty;
  let refreshTime;
  const heading = element('h2', { text: '利用予定便', attributes: { tabindex: '-1' } });
  const status = element('p', { className: 'catalog-status', attributes: { role: 'status' } });
  const error = element('p', { className: 'field-error day-error', attributes: { role: 'alert', tabindex: '-1' } });
  error.hidden = true;
  const content = element('div', { className: 'catalog-main' });
  container.append(status, error, content);
  context.setDirty(() => Boolean(readEtaDraft?.() || finishDirty?.()));

  function pointName(id) {
    if (id === plan.original.train.gateId) return '改札';
    const name = plan.original.places.find((point) => point.id === id).name;
    return name === '改札' ? '改札（訪問先）' : name;
  }

  const segmentName = ({ fromPointId, toPointId }) => `${pointName(fromPointId)} → ${pointName(toPointId)}`;

  function segmentButton(segment) {
    return button(`${segmentName(segment)}の区間時間を入力`, () =>
      context.navigate('places', { ...segment, returnScreen: 'day', planId: plan.id }));
  }

  async function record(action, message, fields = {}) {
    if (disposed || busy) return;
    busy = true;
    error.hidden = true;
    Object.values(fields).forEach((field) => field.setError());
    const etaDraft = action.type === 'etaChanged' ? null : readEtaDraft?.();
    try {
      snapshot = context.store.commit(snapshot.revision, (data) => {
        applyDayAction(data, plan.id, action, context.now());
      });
      plan = snapshot.data.plans.find(({ id }) => id === plan.id);
      if (plan.status === PLAN_STATUS.finished) {
        context.setDirty(false);
        await context.navigate('review', { planId: plan.id });
        return;
      }
      status.textContent = message;
      render(etaDraft);
      heading.focus();
    } catch (cause) {
      if (!showFieldError(cause, fields)) {
        error.textContent = cause.message;
        error.hidden = false;
        error.focus();
      }
      refreshTime?.();
    } finally {
      busy = false;
    }
  }

  function trigger(label, handler, style, accessibleLabel) {
    const control = button(label, null, style, accessibleLabel);
    control.addEventListener('click', singleFlight(control, handler));
    return control;
  }

  function etaEditor(draft) {
    const { eta } = plan.movement;
    const date = input('date', draft?.date ?? eta.localDate);
    const time = input('time', draft?.time ?? eta.localTime);
    const fields = {
      date: createField({ id: 'day-eta-date', label: '到着見込みの日付', control: date }),
      time: createField({ id: 'day-eta-time', label: '到着見込みの時刻', control: time }),
    };
    readEtaDraft = () => date.value !== eta.localDate || time.value !== eta.localTime
      ? { date: date.value, time: time.value } : null;
    const submit = element('button', { className: 'button button-secondary', text: '到着見込みを変更',
      attributes: { type: 'submit' } });
    const form = element('form', { attributes: { novalidate: '' } },
      element('div', { className: 'catalog-fields' }, fields.date.node, fields.time.node), actions(submit));
    form.addEventListener('submit', (event) => event.preventDefault());
    form.addEventListener('submit', singleFlight(submit, () =>
      record({ type: 'etaChanged', date: date.value, time: time.value }, '到着見込みを変更しました。', fields)));
    return form;
  }

  function finishEditor(pending, parent, opener) {
    const choice = select([], '');
    const field = createField({ id: 'day-actual-train', label: '実際に利用した便', control: choice });
    const submit = element('button', { className: 'button', text: '利用結果を確定して終了',
      attributes: { type: 'submit' } });
    const form = element('form', { attributes: { novalidate: '' } });
    const editor = element('div', { className: 'catalog-card' }, element('h3', { text: '終了の確認' }), form);
    editor.hidden = true;
    let previousChoices;

    function update(nowMs) {
      if (editor.hidden) return;
      const trains = getActualTrainChoices(snapshot.data, plan, nowMs);
      const key = JSON.stringify(trains.map((train) => [train.id, train.departure.epochMs > nowMs]));
      if (key === previousChoices) return;
      previousChoices = key;
      const selected = choice.value;
      choice.replaceChildren(element('option', { text: '選択してください', attributes: { value: '' } }),
        element('option', { text: '利用なし', attributes: { value: NO_TRAIN } }),
        ...trains.map((train) => {
          const future = train.departure.epochMs > nowMs;
          const option = element('option', {
            text: `${trainName(train)}${future ? '（発車前）' : ''}`, attributes: { value: train.id },
          });
          option.disabled = future;
          return option;
        }));
      choice.value = [...choice.options].some((option) => option.value === selected && !option.disabled) ? selected : '';
    }

    if (pending.length) {
      form.append(note('終了と同時に次の訪問先を見送ります。'),
        element('ul', {}, ...pending.map((visit) => element('li', { text: pointName(visit.placeId) }))));
    }
    form.append(note('発車時刻を過ぎた便を選べます。'), field.node,
      actions(submit, button('取消', () => {
        editor.hidden = true;
        opener.hidden = false;
        choice.value = '';
        field.setError();
        opener.focus();
      })));
    form.addEventListener('submit', (event) => event.preventDefault());
    form.addEventListener('submit', singleFlight(submit, () =>
      record({ type: 'planFinished', trainId: choice.value === NO_TRAIN ? null : choice.value }, '', { actualTrain: field })));
    opener.addEventListener('click', () => {
      editor.hidden = false;
      opener.hidden = true;
      update(context.now());
      choice.focus();
    });
    finishDirty = () => !editor.hidden && Boolean(choice.value);
    parent.append(editor);
    return update;
  }

  function skipText(option) {
    if (!option.missingSegments.length) return '';
    const names = option.missingSegments.map(segmentName).join('、');
    return `区間時間が未入力のため、見送り後の余裕は未確定になります。\n${names}`;
  }

  async function skipVisit(visit, compare) {
    const option = buildOptions(snapshot.data, plan.id, context.now()).skips.find(({ visit: row }) => row.id === visit.id);
    if (!option) return;
    const warning = skipText(option);
    const name = pointName(visit.placeId);
    if (await context.confirm({
      title: compare ? '見送り案を適用しますか' : `${name}を見送りますか`,
      message: [`${name}を見送ります。`, warning].filter(Boolean).join('\n'),
      acceptLabel: compare ? '適用' : '見送る',
    })) await record({ type: 'visitSkipped', pointId: visit.placeId }, `${name}を見送りました。`);
  }

  function summary(train) {
    const margin = element('dd');
    const total = element('dd');
    const metrics = element('dl', { className: 'plan-metrics' },
      metric('改札に戻る期限', element('dd', { text: formatGateDeadline(train) })),
      metric('残り所要時間', total), metric('余裕', margin));
    return {
      nodes: [element('p', { className: 'day-train', text: trainName(train) }),
        note(`乗車準備 ${train.preparationMinutes}分`), metrics],
      update(option) {
        setText(total, duration(option.durationSeconds));
        setText(margin, formatMargin(option.marginSeconds));
        margin.parentElement.className = option.marginSeconds < 0 ? 'plan-overrun' : 'plan-margin';
      },
    };
  }

  function optionCard(title, option, apply) {
    const details = summary(option.train);
    const stepLabels = option.steps.map((step) => element('li'));
    const node = element('li', { className: 'catalog-card' }, element('h3', { text: title }), ...details.nodes,
      element('h4', { text: '残り行程' }),
      stepLabels.length ? element('ol', { className: 'day-steps' }, ...stepLabels) : note('改札で待機'),
      ...option.missingSegments.map((segment) => element('div', {},
        note(`未入力区間 ${segmentName(segment)}`), actions(segmentButton(segment)))),
      ...(apply ? [actions(apply)] : []));
    return {
      node,
      update(next) {
        details.update(next);
        next.steps.forEach((step, index) => {
          const label = step.type === 'staying' ? `${pointName(step.pointId)}で滞在中`
            : step.type === 'stay' ? `${pointName(step.pointId)}で滞在`
              : `${segmentName(step)}${step.type === 'moving' ? '（移動中）' : ''}`;
          setText(stepLabels[index], `${label}　${duration(step.seconds)}`);
        });
      },
    };
  }

  function render(etaDraft) {
    readEtaDraft = undefined;
    finishDirty = undefined;
    const nowMs = context.now();
    const visits = getDayVisits(snapshot.data, plan.id);
    const pending = visits.filter(({ status }) => status === VISIT_STATUS.pending);
    const staying = visits.find(({ status }) => status === VISIT_STATUS.staying);
    const { lastArrival, movement, currentTrain } = plan;
    const atGate = lastArrival.pointId === plan.original.train.gateId;
    const options = buildOptions(snapshot.data, plan.id, nowMs);
    const top = summary(currentTrain);
    const clock = note('');
    const departureNotice = note('');
    const topPanel = element('section', { className: 'panel catalog-panel' },
      heading, clock, ...top.nodes, departureNotice);
    const nextOperation = panel('現在地と次の操作');
    let arrivalNotice;
    let updateFinish;

    if (movement) {
      arrivalNotice = note('');
      const skippedDestination = visits.some((visit) =>
        visit.placeId === movement.toPointId && visit.status === VISIT_STATUS.skipped);
      nextOperation.append(element('h3', { text: `${segmentName(movement)}（移動中）` }),
        note(`到着見込み ${formatWithSeconds(movement.eta)}`), arrivalNotice,
        ...(skippedDestination ? [note('移動先は見送り済みです。到着時刻を記録できます。')] : []),
        actions(trigger('到着', () => record({ type: 'arrived' }, '到着を記録しました。'), '')),
        etaEditor(etaDraft));
    } else {
      nextOperation.append(element('h3', { text: `${pointName(lastArrival.pointId)}${staying ? 'で滞在中' : 'にいます'}` }));
      if (staying) {
        nextOperation.append(actions(trigger('完了', () =>
          record({ type: 'visitCompleted' }, `${pointName(staying.placeId)}の滞在を完了しました。`), '')));
      } else {
        const destination = pending[0]?.placeId ?? plan.original.train.gateId;
        const missing = options.current.missingSegments.find(({ fromPointId, toPointId }) =>
          fromPointId === lastArrival.pointId && toPointId === destination);
        if (destination === lastArrival.pointId) nextOperation.append(note('改札で待機できます。'));
        else if (missing) nextOperation.append(note('移動を始めるには区間時間を入力してください。'), actions(segmentButton(missing)));
        else nextOperation.append(actions(trigger(`${pointName(destination)}へ移動開始`, () =>
          record({ type: 'moveStarted', toPointId: destination }, '移動開始を記録しました。'), '')));
      }
    }

    const secondary = actions();
    if (pending.length) {
      secondary.append(trigger('残りを見送って改札へ', async () => {
        if (await context.confirm({
          title: '残りの訪問先を見送りますか',
          message: `次の訪問先を見送ります。\n${pending.map((visit) => `・${pointName(visit.placeId)}`).join('\n')}`,
          acceptLabel: '見送る',
        })) await record({ type: 'skipRemaining' }, '残りの訪問先を見送りました。');
      }));
    }
    nextOperation.append(secondary);
    if (atGate && !movement) {
      const opener = button('終了');
      secondary.append(opener);
      updateFinish = finishEditor(pending, nextOperation, opener);
    }
    secondary.hidden = secondary.children.length === 0;

    const visitPanel = panel('訪問状況', visits.length ? element('ul', { className: 'catalog-list' },
      ...visits.map((visit) => element('li', { className: 'catalog-row' },
        element('span', { text: `${pointName(visit.placeId)}　${VISIT_LABELS[visit.status]}` }),
        ...(visit.status === VISIT_STATUS.pending
          ? [trigger('見送る', () => skipVisit(visit, false), 'secondary', `${pointName(visit.placeId)}を見送る`)] : []),
      ))) : note('この計画には訪問先がありません。'));

    const current = optionCard('現在の案', options.current);
    const skips = options.skips.map((option) => {
      const name = pointName(option.visit.placeId);
      return optionCard(`${name}を見送る案`, option,
        trigger('適用', () => skipVisit(option.visit, true), 'secondary', `${name}を見送る案を適用`));
    });
    const comparisons = element('ul', { className: 'catalog-list day-options' }, current.node, ...skips.map(({ node }) => node));
    if (!skips.length) comparisons.append(element('li', { className: 'catalog-card' }, note('未訪問先がないため、見送り案はありません。')));
    const nextSlot = element('li');
    comparisons.append(nextSlot);
    let displayedNextId;
    let nextCard;
    content.replaceChildren(topPanel, nextOperation, visitPanel, panel('案の比較', comparisons));

    refreshTime = (currentMs = context.now(), initialOptions) => {
      const live = initialOptions ?? buildOptions(snapshot.data, plan.id, currentMs);
      setText(clock, `現在時刻 ${formatWithSeconds(captureLocalDateTime(currentMs))}`);
      setText(departureNotice, currentMs >= currentTrain.departure.epochMs
        ? '利用予定便の発車時刻を過ぎました。' : currentMs >= live.current.deadlineMs ? '改札に戻る期限に達しました。' : '');
      if (arrivalNotice) setText(arrivalNotice, currentMs > movement.eta.epochMs ? '到着見込みを過ぎました。到着したら「到着」を押してください。' : '');
      top.update(live.current);
      current.update(live.current);
      skips.forEach((card, index) => card.update(live.skips[index]));
      const nextId = live.next?.train.id ?? null;
      if (displayedNextId !== nextId) {
        displayedNextId = nextId;
        nextSlot.remove();
        nextCard?.node.remove();
        nextCard = live.next ? optionCard('次の登録便に切り替える案', live.next,
          trigger('適用', () => record({ type: 'trainChanged', trainId: nextId }, '利用予定便を変更しました。'),
            'secondary', '次の登録便に切り替える案を適用')) : null;
        if (!nextCard) {
          nextSlot.className = 'catalog-card';
          nextSlot.replaceChildren(note('同じ駅・方面に、現在の便より後で発車前の登録便がありません。'));
        }
        comparisons.append(nextCard?.node ?? nextSlot);
      }
      nextCard?.update(live.next);
      updateFinish?.(currentMs);
    };
    refreshTime(nowMs, options);
  }

  render();
  const tick = () => refreshTime();
  const timer = window.setInterval(tick, 1000);
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('pageshow', tick);
  window.addEventListener('focus', tick);
  return () => {
    disposed = true;
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', tick);
    window.removeEventListener('pageshow', tick);
    window.removeEventListener('focus', tick);
  };
}
