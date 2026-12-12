import { deleteSegment, getPoints, getTravelMinutes, savePlace, saveSegment } from '../catalog.js';
import { saveDaySegment } from '../day.js';
import { PLAN_STATUS } from '../model.js';
import { createField, element } from '../ui.js';
import { actions, button, createCatalogPage, input, minutesInput, note, panel, pointName, segmentName, select } from './catalog-ui.js';

export function mount(container, context) {
  const { stationId: requestedStation, fromPointId, toPointId, returnScreen, planId,
    returnParams = { planId }, returnHasPendingInput = false } = context.params;
  const initial = context.store.getSnapshot().data;
  const activePlan = returnScreen === 'day' ? initial.plans.find(({ id, status, original }) =>
    id === planId && status === PLAN_STATUS.active && requestedStation === original.train.stationId) : null;
  let stationId = initial.stations.some(({ id }) => id === requestedStation)
    ? requestedStation : initial.stations[0]?.id;
  const targeted = fromPointId !== undefined && toPointId !== undefined;
  let targetUnavailable = false;
  const page = createCatalogPage(container, context, render, () => returnHasPendingInput);

  function returnToPreviousScreen() {
    return context.navigate(returnScreen, returnParams, { preserveInput: true });
  }

  function placeForm(data, place) {
    return page.edit(() => page.form({
      title: place ? '訪問先を編集' : '訪問先を登録',
      fields: {
        stationId: { label: '駅', control: select(data.stations, stationId) },
        name: { label: '訪問先名', control: input('text', place?.name) },
        stayMinutes: { label: '滞在目安（分）', control: minutesInput(place?.stayMinutes ?? 5) },
      },
      focusField: 'name',
      save: (next, values) => savePlace(next, values, place?.id),
      onSaved: (values) => { stationId = values.stationId; },
    }));
  }

  function segmentForm(data, segment, requested) {
    const points = activePlan ? [
      { id: activePlan.original.train.gateId, name: '改札' },
      ...activePlan.original.places.filter(({ id }) => activePlan.placeIds.includes(id))
        .map(({ id, name }) => ({ id, name: name === '改札' ? '改札（訪問先）' : name })),
    ] : getPoints(data, stationId).map(({ id }) => ({ id, name: pointName(data, stationId, id) }));
    const returnToPlan = requested && returnScreen ? returnToPreviousScreen : undefined;
    return page.edit(() => {
      const from = select(points, segment?.fromPointId ?? requested?.fromPointId);
      const to = select(points, segment?.toPointId ?? requested?.toPointId);
      from.disabled = to.disabled = Boolean(requested);
      const minutes = minutesInput(segment?.travelMinutes);
      const summary = note('');
      summary.setAttribute('aria-live', 'polite');
      function updateSummary() {
        if (!from.value || !to.value) {
          summary.textContent = '起点と終点を選ぶと、選んだ向きの登録状況を確認できます。';
          return;
        }
        const saved = getTravelMinutes(data.segments, activePlan ? requestedStation : stationId, from.value, to.value);
        summary.textContent = from.value === to.value ? '同じ地点間は0分です。登録する必要はありません。'
          : saved === null ? 'この向きの移動時間は未入力です。' : `この向きの登録済み移動時間は${saved}分です。`;
      }
      from.addEventListener('change', updateSummary);
      to.addEventListener('change', updateSummary);
      updateSummary();
      return page.form({
        title: segment && !activePlan ? '区間を編集' : '区間時間を入力',
        fields: {
          fromPointId: { label: '起点', control: from },
          toPointId: { label: '終点', control: to },
          travelMinutes: { label: '移動時間（分）', control: minutes },
        },
        extra: summary,
        focusField: requested || segment ? 'travelMinutes' : 'fromPointId',
        save: (next, values) => {
          if (activePlan) saveDaySegment(next, planId, { stationId: requestedStation, ...values });
          else saveSegment(next, { stationId, ...values }, segment);
        },
        onSaved: returnToPlan,
        onCancel: returnToPlan,
      });
    });
  }

  function placeList(data) {
    const places = data.places.filter((place) => place.stationId === stationId);
    return panel('訪問先', actions(button('訪問先を登録', () => placeForm(data), '')),
      places.length ? element('ul', { className: 'catalog-list' }, ...places.map((place) =>
        element('li', { className: 'catalog-card' },
          element('h3', { text: place.name }), note(`滞在目安 ${place.stayMinutes}分`),
          actions(button('編集', () => placeForm(data, place), 'secondary', `${place.name}を編集`),
            page.removeMaster('places', place.id, place.name)),
        ))) : note('この駅の訪問先はまだ登録されていません。'));
  }

  function segmentList(data) {
    const segments = data.segments.filter((segment) => segment.stationId === stationId);
    const canAdd = getPoints(data, stationId).length > 1;
    return panel('移動区間', note('起点から終点への時間を向きごとに登録します。'),
      canAdd ? actions(button('区間時間を入力', () => segmentForm(data), ''))
        : note('訪問先を登録すると、改札との区間時間を入力できます。'),
      segments.length ? element('ul', { className: 'catalog-list' }, ...segments.map((segment) => {
        const label = segmentName(data, segment);
        return element('li', { className: 'catalog-card' }, element('h3', { text: label }),
          note(`移動時間 ${segment.travelMinutes}分`),
          actions(button('編集', () => segmentForm(data, segment), 'secondary', `${label}を編集`),
            page.remove(label, (next) => deleteSegment(next, segment))));
      })) : note('この駅の区間は未入力です。'));
  }

  function render(main, data) {
    if (targetUnavailable) {
      const warning = note('指定された区間を開けません。駅や地点の登録を確認してください。');
      warning.setAttribute('role', 'alert');
      if (returnScreen) {
        main.append(panel('区間入力', warning,
          actions(button('元の画面に戻る', returnToPreviousScreen))));
        return;
      } else {
        main.append(warning);
      }
    }
    if (targeted && returnScreen) {
      const station = data.stations.find(({ id }) => id === stationId);
      main.append(panel(activePlan?.original.train.stationName ?? station.name,
        note('区間時間を保存するか、取消を選ぶと元の画面に戻ります。')));
      return;
    }
    if (!data.stations.length) {
      main.append(panel('駅の登録', note('訪問先と区間を登録するには、発車時刻表で駅を登録してください。'),
        actions(button('発車時刻表を開く', () => context.navigate('timetable'), ''))));
      return;
    }
    const station = select(data.stations, stationId);
    // The station picker always has a selected station.
    station.firstElementChild.disabled = true;
    const field = createField({ id: 'places-station', label: '駅', control: station });
    station.addEventListener('change', () => {
      const nextId = station.value;
      page.change(() => { stationId = nextId; }, () => { station.value = stationId; }, station.id);
    });
    main.append(panel('表示する駅', field.node), placeList(data), segmentList(data));
  }

  if (targeted) {
    const pointIds = activePlan ? [activePlan.original.train.gateId, ...activePlan.placeIds]
      : returnScreen === 'day' ? [] : getPoints(initial, requestedStation).map(({ id }) => id);
    targetUnavailable = fromPointId === toPointId || ![fromPointId, toPointId].every((id) => pointIds.includes(id));
  }
  page.refresh();
  if (targeted && !targetUnavailable) {
    const segment = initial.segments.find((row) => row.stationId === requestedStation
      && row.fromPointId === fromPointId && row.toPointId === toPointId);
    segmentForm(initial, segment, { fromPointId, toPointId });
  }
  return page.dispose;
}
