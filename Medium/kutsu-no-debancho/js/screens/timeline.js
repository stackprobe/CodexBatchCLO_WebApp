import { CARE_LABELS, getHistoryRange, getShoeTimeline, locationName, shiftDay } from '../domain/care.js';
import { calendarDayDifference } from '../domain/dates.js';
import { STATE_LABELS } from '../domain/shoe-state.js';
import { action, element, field, input, select, stateLabel } from '../ui/records.js';

export const formatTime = timestamp => new Intl.DateTimeFormat('ja-JP', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
}).format(new Date(timestamp));

export function measurementValues(note) {
  return [note.temperatureC == null ? '' : `${note.temperatureC} ℃`,
    note.relativeHumidity == null ? '' : `${note.relativeHumidity} %`].filter(Boolean).join(' ／ ');
}

function timeLabel(timestamp, label) {
  const time = element('time', null, label);
  time.dateTime = timestamp;
  return time;
}

function showDay(container, context, day, today, editRecord, editMeasurement) {
  const { snapshot } = context;
  const { state, label, reasons } = day.state;
  const heading = element('h3', null, timeLabel(day.on, day.on));
  const stateText = reasons.length > 1 ? reasons.map(reason => reason.label).join('・') : null;
  const activity = element('ul', 'timeline-events');
  for (const period of day.placements) {
    activity.append(element('li', null,
      timeLabel(period.startedAt, formatTime(period.startedAt)), `　配置先　${locationName(snapshot, period.locationId)}`));
  }
  for (const record of day.events) {
    const text = record.type === 'care' ? record.workDescription : record.note;
    const item = element('li', null, element('strong', null, CARE_LABELS[record.type]));
    const dryingDays = day.dryingDays.get(record.id);
    if (dryingDays != null) item.append(document.createTextNode(`　濡れから ${dryingDays} 日`));
    if (text) item.append(element('p', 'record-text', text));
    if (record.outingId) {
      item.append(action('予定で確認・訂正', () => context.navigate({
        screen: 'calendar', outingId: record.outingId, shoeId: record.shoeId, returnTo: context.returnRoute(),
      })));
    } else if (editRecord) item.append(editRecord(record));
    activity.append(item);
  }
  for (const event of day.repairEvents) {
    const item = element('li', null, element('strong', null, event.label));
    if (event.text) item.append(element('p', 'record-text', event.text));
    if (event.wearGap) {
      const { before, after, days } = event.wearGap;
      item.append(element('p', 'muted', `修理前後の着用間隔 ${days} 日（${before} 〜 ${after}）`));
    }
    activity.append(item);
  }
  const environment = element('ul', 'timeline-events');
  for (const note of day.measurements) {
    const item = element('li', null,
      timeLabel(note.measuredAt, formatTime(note.measuredAt)),
      `　${locationName(snapshot, note.locationId)}　${measurementValues(note)}`);
    if (note.note) item.append(element('p', 'record-text', note.note));
    if (editMeasurement) item.append(editMeasurement(note));
    environment.append(item);
  }
  container.replaceChildren(
    element('div', 'section-bar', heading, element('div', 'record-actions',
      element('span', 'muted', day.on === today ? '保存済みの状態' : '日末の状態'), stateLabel(state, label))),
    ...(stateText ? [element('p', 'muted', stateText)] : []),
    ...reasons.filter(reason => reason.pickupPlannedOn).map(reason =>
      element('p', 'muted', `受け取り予定（参考） ${reason.pickupPlannedOn}`)),
    element('h4', null, '出来事'), activity.childElementCount ? activity : element('p', 'muted', '当日の実績なし'),
    element('h4', null, '配置先の温湿度'), environment.childElementCount ? environment : element('p', 'muted', '当日の温湿度記録なし'));
}

export function renderTimeline(context, shoeId, { editRecord, editMeasurement } = {}) {
  const { snapshot, settings } = context;
  const range = getHistoryRange(snapshot, shoeId, settings);
  const { minimum, start, end, length, selected, today } = range;
  const days = getShoeTimeline(snapshot, shoeId, range);
  const panel = element('section', 'record-panel timeline-panel', element('h2', null, '靴の履歴'));
  const endInput = input('timelineEnd', 'date', end);
  endInput.id = 'timeline-end';
  endInput.min = minimum;
  endInput.max = today;
  const span = select('timelineDays', [30, 60, 90].map(value => [value, `${value}日間`]), length);
  span.id = 'timeline-length';
  function updateEnd(next) {
    void context.setSettings({ timelineEnd: next === today ? null : next, timelineOn: null });
  }
  endInput.addEventListener('change', () => {
    if (endInput.value && endInput.validity.valid) updateEnd(endInput.value);
    else endInput.value = end;
  });
  span.addEventListener('change', () => void context.setSettings({ timelineDays: Number(span.value) }));
  const previous = action('前の期間', () => updateEnd(shiftDay(start, -1)), { id: 'timeline-previous' });
  const nextEnd = shiftDay(end, Math.min(length, calendarDayDifference(end, today)));
  const next = action('次の期間', () => updateEnd(nextEnd), { id: 'timeline-next' });
  previous.disabled = start === minimum;
  next.disabled = end === today;
  panel.append(element('div', 'record-actions timeline-controls',
    field('表示期間', span), field('終了日', endInput), previous, next),
  element('p', 'muted', `${start} 〜 ${end}`));

  const legend = element('ul', 'state-list timeline-legend');
  legend.setAttribute('aria-label', '履歴の凡例');
  for (const [state, label] of Object.entries(STATE_LABELS)) legend.append(element('li', null, stateLabel(state, label)));
  legend.append(element('li', 'wear-legend', '● 着用'));
  const strip = element('div', 'timeline-strip');
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', '日別の状態。左右キーで日付を選択');
  const detail = element('section', 'timeline-day');
  detail.setAttribute('aria-label', '選択日の記録');
  let active = days.findIndex(day => day.on === selected);
  function choose(index, focus) {
    if (index < 0 || index >= days.length) return;
    buttons[active].tabIndex = -1;
    buttons[active].setAttribute('aria-pressed', 'false');
    active = index;
    const button = buttons[active];
    button.tabIndex = 0;
    button.setAttribute('aria-pressed', 'true');
    showDay(detail, context, days[active], today, editRecord, editMeasurement);
    if (focus) button.focus();
    settings.timelineOn = days[active].on;
    void context.setSettings({ timelineOn: days[active].on }, { redraw: false });
  }
  const buttons = days.map((day, index) => {
    const button = element('button', 'timeline-tile',
      element('span', 'timeline-tile-date', day.on.slice(5).replace('-', '/')),
      element('span', 'timeline-tile-mark', day.worn ? '●' : ''));
    button.type = 'button';
    button.id = `history-day-${day.on}`;
    button.dataset.state = day.state.state;
    button.setAttribute('aria-label', `${day.on} ${day.state.label}${day.worn ? ' 着用あり' : ''}`);
    button.setAttribute('aria-pressed', String(active === index));
    button.tabIndex = active === index ? 0 : -1;
    button.addEventListener('click', () => choose(index, true));
    button.addEventListener('keydown', event => {
      const target = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: days.length - 1 }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      choose(target, true);
    });
    return button;
  });
  strip.append(...buttons);
  showDay(detail, context, days[active], today, editRecord, editMeasurement);
  panel.append(legend, strip, detail);
  requestAnimationFrame(() => {
    if (strip.isConnected) strip.scrollLeft = buttons[active].offsetLeft - (strip.clientWidth - buttons[active].offsetWidth) / 2;
  });
  return panel;
}
