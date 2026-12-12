import { VISIT_STATUS } from '../model.js';
import { applyMeasuredStay, getReview, listFinishedPlans } from '../review.js';
import { formatDateTime, formatGateDeadline, getElapsedSeconds } from '../time.js';
import { element, formatDuration, formatMargin, singleFlight } from '../ui.js';
import { actions, button, note, panel } from './catalog-ui.js';

const recordedTime = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'short', timeStyle: 'medium' });
const trainLabel = (train) => `${train.stationName} ／ ${train.directionName}　${formatDateTime(train.departure)}発`;

function metrics(rows) {
  return element('dl', { className: 'plan-metrics' }, ...rows.map(([label, value]) =>
    element('div', {}, element('dt', { text: label }), element('dd', { text: value }))));
}

function originalPlan({ plan, legs }) {
  const { train, plannedStart, places, calculation } = plan.original;
  const names = new Map(places.map(({ id, name }) => [id, name === '改札' ? '改札（訪問先）' : name]));
  const name = (id) => names.get(id) ?? '改札';
  const itinerary = plan.placeIds.length ? element('ol', { className: 'review-route' },
    ...legs.map(({ fromPointId, toPointId, travelMinutes, stayMinutes }) =>
      element('li', { text: `${name(fromPointId)} → ${name(toPointId)}　移動 ${
        travelMinutes === null ? '未入力' : `${travelMinutes}分`}${
        stayMinutes === undefined ? '' : ` ／ 滞在目安 ${stayMinutes}分`}` })))
    : note('改札で待機');
  return panel('当初の計画',
    metrics([
      ['当初の便', trainLabel(train)],
      ['改札に戻る期限', formatGateDeadline(train)],
      ['開始予定', formatDateTime(plannedStart)],
      ['持ち時間', formatDuration(calculation.holdingSeconds
        ?? getElapsedSeconds(plannedStart.epochMs, train.departure.epochMs))],
      ['寄り道に使える時間', formatDuration(calculation.availableSeconds)],
      ['移動の合計', formatDuration(calculation.travelSeconds)],
      ['滞在の合計', formatDuration(calculation.staySeconds)],
      ['全所要時間', formatDuration(calculation.durationSeconds)],
      ['余裕', formatMargin(calculation.marginSeconds)],
    ]),
    element('h3', { text: '当初の行程' }), itinerary);
}

function actualResult({ plan, gateArrivalAtMs, trainChanges }) {
  return panel('当日の結果', metrics([
    ['実際に利用した便', plan.actualTrain ? trainLabel(plan.actualTrain) : '利用なし'],
    ['実際の開始', recordedTime.format(plan.actualStartAtMs)],
    ['改札への帰着', gateArrivalAtMs === null ? '開始時から改札で待機' : recordedTime.format(gateArrivalAtMs)],
    ['終了', recordedTime.format(plan.endedAtMs)],
  ]),
  element('h3', { text: '便の切り替え' }),
  trainChanges.length ? element('ol', { className: 'review-route' },
    ...trainChanges.map(({ atMs, fromTrain, toTrain }) =>
      element('li', {}, element('p', { text: recordedTime.format(atMs) }),
        metrics([['変更前', trainLabel(fromTrain)], ['変更後', trainLabel(toTrain)]]))))
    : note('切り替えの記録はありません。'));
}

function visitCard(visit, passThroughAtMs, reflectButton) {
  const { name, stayMinutes, status, arrivedAtMs, completedAtMs, skippedAtMs, measured } = visit;
  const rows = [['当初の滞在目安', `${stayMinutes}分`]];
  if (arrivedAtMs !== null) rows.push(['到着', recordedTime.format(arrivedAtMs)]);
  if (completedAtMs !== null) rows.push(['完了', recordedTime.format(completedAtMs)]);
  if (skippedAtMs !== null) rows.push(['見送り', recordedTime.format(skippedAtMs)]);
  if (status === VISIT_STATUS.skipped && passThroughAtMs !== undefined) {
    rows.push(['経由地点への到着', recordedTime.format(passThroughAtMs)]);
  }
  if (measured) rows.push(['実測滞在時間', formatDuration(measured.seconds)]);
  return element('li', { className: 'catalog-card' },
    element('h3', { text: name }),
    note(status === VISIT_STATUS.completed ? '訪問完了' : '見送り'), metrics(rows),
    ...(measured?.reason ? [note(measured.reason)] : []),
    ...(reflectButton ? [reflectButton] : []));
}

export function mount(container, context) {
  let disposed = false;
  const layout = element('div', { className: 'review-layout' });
  const status = element('p', { className: 'catalog-status', attributes: { role: 'status', tabindex: '-1' } });
  container.append(status, layout);

  function render() {
    const { data, revision } = context.store.getSnapshot();
    const selected = getReview(data, context.params.planId);
    const list = listFinishedPlans(data);
    const listPanel = panel('終了した計画', list.length
      ? element('ul', { className: 'catalog-list' }, ...list.map((plan) => {
        const label = trainLabel(plan.original.train);
        const open = button('詳細を開く', () => context.navigate('review', { planId: plan.id }),
          'secondary', `終了 ${recordedTime.format(plan.endedAtMs)}、${label}の詳細を開く`);
        return element('li', { className: 'catalog-card' },
          element('h3', { text: `終了 ${recordedTime.format(plan.endedAtMs)}` }),
          note(label),
          ...(plan.id === selected?.plan.id ? [element('p', { text: '詳細を表示中' })] : [actions(open)]));
      }))
      : note('計画を終了すると、立ち寄りや利用便の記録がここに表示されます。'));
    if (!selected) {
      layout.classList.remove('has-detail');
      layout.replaceChildren(listPanel);
      return;
    }

    const { plan, visits, arrivalsByPoint } = selected;
    function makeReflectButton(visit) {
      if (!visit.measured || visit.measured.reason) return null;
      const { place, minutes } = visit.measured;
      const trigger = button('滞在目安に反映', null, 'secondary', `${visit.name}の実測滞在時間を滞在目安に反映`);
      const error = element('p', { className: 'field-error', attributes: { role: 'alert', tabindex: '-1' } });
      error.hidden = true;
      const reflect = singleFlight(trigger, async () => {
        error.hidden = true;
        if (!await context.confirm({
          title: '滞在目安を更新しますか',
          message: `${place.name}の滞在目安を更新します。\n現在の目安　${place.stayMinutes}分\n変更後の目安　${minutes}分`,
          acceptLabel: '反映する',
        }) || disposed) return;
        try {
          context.store.commit(revision, (candidate) => applyMeasuredStay(candidate, plan.id, visit.id));
          render();
          status.textContent = `${place.name}の滞在目安を${minutes}分に更新しました。`;
          status.focus();
        } catch (cause) {
          error.textContent = cause.message;
          error.hidden = false;
          error.focus();
        }
      });
      trigger.addEventListener('click', async () => {
        await reflect();
        if (trigger.isConnected && error.hidden) trigger.focus();
      });
      return element('div', { className: 'plan-stack' }, error, actions(trigger));
    }

    const visitPanel = panel('訪問結果', visits.length
      ? element('ul', { className: 'catalog-list' }, ...visits.map((visit) =>
        visitCard(visit, arrivalsByPoint.get(visit.placeId), makeReflectButton(visit))))
      : note('立ち寄りはありませんでした。'));
    layout.classList.add('has-detail');
    layout.replaceChildren(element('div', { className: 'catalog-main' },
      actions(button('終了した計画の一覧へ', () => context.navigate('review', {}))),
      actualResult(selected), originalPlan(selected), visitPanel), listPanel);
  }

  render();
  return () => { disposed = true; };
}
