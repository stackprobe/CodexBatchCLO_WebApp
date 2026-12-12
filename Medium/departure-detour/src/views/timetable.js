import { findNextTrain, getTrains, saveDirection, saveStation, saveTrain } from '../catalog.js';
import { formatDateTime, formatGateDeadline, getLocalDateTime } from '../time.js';
import { createField, element } from '../ui.js';
import { actions, button, createCatalogPage, input, minutesInput, note, panel, select, setChoices } from './catalog-ui.js';

const ALL = '';

export function mount(container, context) {
  const today = () => getLocalDateTime(context.now()).localDate;
  const filters = { date: today(), stationId: ALL, directionId: ALL };
  const page = createCatalogPage(container, context, render);

  function stationForm(station) {
    return page.edit(() => page.form({
      title: station ? '駅を編集' : '駅を登録',
      fields: { name: { label: '駅名', control: input('text', station?.name) } },
      save: (data, values) => saveStation(data, values, station?.id),
    }));
  }

  function directionForm(data, direction, stationId) {
    return page.edit(() => page.form({
      title: direction ? '方面を編集' : '方面を登録',
      fields: {
        stationId: { label: '駅', control: select(data.stations, stationId) },
        name: { label: '方面名', control: input('text', direction?.name) },
      },
      focusField: stationId ? 'name' : 'stationId',
      save: (next, values) => saveDirection(next, values, direction?.id),
    }));
  }

  function trainForm(data, train) {
    return page.edit(() => {
      const filteredDirection = data.directions.find(({ id }) => id === filters.directionId);
      const stationId = train?.stationId || filters.stationId || filteredDirection?.stationId || data.directions[0]?.stationId;
      const station = select(data.stations, stationId);
      const direction = select([], '');
      function syncDirections(selected) {
        const choices = data.directions.filter((row) => row.stationId === station.value);
        setChoices(direction, choices, selected || (choices.length === 1 ? choices[0].id : ''), '方面を選択');
      }
      syncDirections(train?.directionId || filters.directionId);
      station.addEventListener('change', () => syncDirections(''));
      return page.form({
        title: train ? '便を編集' : '便を登録',
        fields: {
          stationId: { label: '駅', control: station },
          directionId: { label: '方面', control: direction },
          date: { label: '利用日', control: input('date', train?.serviceDate ?? (filters.date || today())) },
          time: { label: '発車時刻（24時間制）', control: input('time', train?.departure.localTime, { step: '60' }) },
          preparationMinutes: { label: '乗車準備（分）', control: minutesInput(train?.preparationMinutes ?? 5) },
        },
        focusField: direction.value ? 'time' : 'directionId',
        save: (next, values) => saveTrain(next, values, train?.id),
      });
    });
  }

  function filterPanel(data) {
    const date = input('date', filters.date);
    const station = select(data.stations, filters.stationId, 'すべて');
    const directions = data.directions.filter((row) => !filters.stationId || row.stationId === filters.stationId)
      .map((row) => filters.stationId ? row : {
        ...row, name: `${data.stations.find(({ id }) => id === row.stationId).name} ／ ${row.name}`,
      });
    const direction = select(directions, filters.directionId, 'すべて');
    const filterFields = element('div', { className: 'catalog-fields' });
    for (const [key, label, control] of [
      ['date', '利用日', date], ['stationId', '駅', station], ['directionId', '方面', direction],
    ]) {
      filterFields.append(createField({ id: `filter-${key}`, label, control }).node);
      control.addEventListener('change', () => {
        const nextValue = control.value;
        page.change(() => {
          filters[key] = nextValue;
          if (key === 'stationId') filters.directionId = ALL;
        }, () => { control.value = filters[key]; }, control.id);
      });
    }
    const hasFilters = Boolean(filters.date || filters.stationId || filters.directionId);
    function clear() {
      page.change(() => Object.assign(filters, { date: ALL, stationId: ALL, directionId: ALL }), null, 'filter-date');
    }
    const clearButton = button('絞り込みを解除', clear);
    clearButton.disabled = !hasFilters;
    return panel('絞り込み', filterFields, actions(clearButton),
      note(filters.date ? '日付を空欄にすると全日を表示します。' : '利用日：すべて'));
  }

  function trainCard(data, train) {
    const station = data.stations.find(({ id }) => id === train.stationId);
    const direction = data.directions.find(({ id }) => id === train.directionId);
    const next = findNextTrain(data, train);
    const label = `${station.name}／${direction.name} ${formatDateTime(train.departure)}発`;
    return element('li', { className: 'catalog-card' },
      element('h3', { text: `${station.name} ／ ${direction.name}` }),
      element('dl', { className: 'train-times' },
        element('div', {}, element('dt', { text: '発車日時' }),
          element('dd', { text: formatDateTime(train.departure) })),
        element('div', {}, element('dt', { text: '改札に戻る期限' }),
          element('dd', { text: formatGateDeadline(train) }))),
      note(`乗車準備 ${train.preparationMinutes}分`),
      element('p', {
        className: 'train-next',
        text: next ? `次の登録便 ${formatDateTime(next.departure)}発（乗車準備 ${next.preparationMinutes}分）`
          : '同じ駅・方面に次の登録便はありません。',
      }),
      actions(
        button('この便で計画', () => context.navigate('plans', { trainId: train.id }), '', `この便で計画（${label}）`),
        button('編集', () => trainForm(data, train), 'secondary', `${label}を編集`),
        page.removeMaster('trains', train.id, label),
      ));
  }

  function directory(data) {
    const stations = data.stations.map((station) => {
      const directions = data.directions.filter(({ stationId }) => stationId === station.id);
      return element('li', { className: 'catalog-card' },
        element('h3', { text: station.name }),
        actions(
          button('駅を編集', () => stationForm(station), 'secondary', `${station.name}を編集`),
          page.removeMaster('stations', station.id, station.name),
          button('方面を登録', () => directionForm(data, null, station.id), 'secondary', `${station.name}の方面を登録`),
        ),
        directions.length ? element('ul', { className: 'catalog-list catalog-sublist' },
          ...directions.map((direction) => {
            const label = `${station.name}／${direction.name}`;
            return element('li', { className: 'catalog-row' },
              element('span', { text: direction.name }),
              actions(button('編集', () => directionForm(data, direction, station.id), 'secondary', `${label}を編集`),
                page.removeMaster('directions', direction.id, label)));
          })) : note('方面はまだ登録されていません。'));
    });
    return panel('駅・方面の管理', actions(button('駅を登録', () => stationForm(), '')),
      stations.length ? element('ul', { className: 'catalog-list' }, ...stations)
        : note('最初に駅を登録し、その駅に方面を追加してください。'));
  }

  function render(main, data) {
    if (!data.stations.some(({ id }) => id === filters.stationId)) filters.stationId = ALL;
    if (!data.directions.some((row) => row.id === filters.directionId
      && (!filters.stationId || row.stationId === filters.stationId))) filters.directionId = ALL;
    const trains = getTrains(data, filters);
    const tools = data.directions.length
      ? actions(button('便を登録', () => trainForm(data), ''))
      : note('便を登録するには、先に「駅・方面の管理」で駅と方面を登録してください。');
    main.append(filterPanel(data), panel('候補便', tools,
      trains.length ? element('ol', { className: 'catalog-list' }, ...trains.map((train) => trainCard(data, train)))
        : note(data.trains.length ? '条件に一致する便がありません。絞り込みを解除してください。'
          : '登録された便はありません。')), directory(data));
  }

  page.refresh();
  return page.dispose;
}
