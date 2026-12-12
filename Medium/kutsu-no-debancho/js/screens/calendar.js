import { shoeOptions } from '../domain/care.js';
import { isCalendarDate, localDate } from '../domain/dates.js';
import {
  createOutingWear, evaluateOuting, getCalendarMonth, outingName, OUTING_STATUS, parseOuting, validateOutingChange,
} from '../domain/outings.js';
import {
  action, element, field, input, openEditor, performChange, recordChange, saveChanges, select, shoePhoto, stateLabel, textarea,
} from '../ui/records.js';

const dateLabel = new Intl.DateTimeFormat('ja-JP', {
  month: 'long', day: 'numeric', weekday: 'short', timeZone: 'UTC',
});
const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
const formatDate = on => dateLabel.format(new Date(`${on}T00:00:00Z`));

function dateSettings(on, outingId = null) {
  return { month: on.slice(0, 7), selectedOn: on, selectedOutingId: outingId };
}

function saveOuting(context, outing, { linkedChange, reservation, shoeId } = {}) {
  const changes = [recordChange('outings', outing)];
  if (linkedChange) changes.push(linkedChange);
  return saveChanges(context, changes,
    (next, latest) => validateOutingChange(next, latest, outing.id, { reservation }),
    shoeId ? [{ store: 'shoes', id: shoeId }] : []);
}

function openOutingEditor(context, on, outing) {
  const date = input('scheduledOn', 'date', outing?.scheduledOn ?? on);
  const purposes = [['', '選択してください'], ...context.snapshot.purposes.map(purpose => [purpose.id, purpose.name])];
  const purpose = select('purposeId', purposes, outing?.purposeId);
  date.required = true;
  purpose.required = true;
  openEditor(context, outing ? '外出予定を編集' : '外出予定を登録', [
    field('外出日（必須）', date),
    field('用途（必須）', purpose),
    field('予定名', input('name', 'text', outing?.name)),
    field('メモ', textarea('note', outing?.note)),
  ], async data => {
    const record = parseOuting(context.snapshot, Object.fromEntries(data), outing);
    await saveOuting(context, record);
    await context.setSettings(dateSettings(record.scheduledOn, record.id), { redraw: false });
  });
}

function openWearEditor(context, outing, today) {
  const { snapshot } = context;
  const shoes = [...snapshot.shoes].sort((a, b) => a.name.localeCompare(b.name, 'ja') || a.id.localeCompare(b.id));
  const shoe = select('shoeId', [['', '選択してください'], ...shoeOptions(snapshot, shoes)], outing.reservedShoeId);
  const date = input('occurredOn', 'date', outing.scheduledOn);
  shoe.required = true;
  date.required = true;
  date.max = today;
  const preview = element('div', 'repair-shoe-preview');
  function updatePreview() {
    const selected = shoes.find(item => item.id === shoe.value);
    preview.replaceChildren(...(selected ? [shoePhoto(snapshot, selected)] : []));
  }
  shoe.addEventListener('change', updatePreview);
  updatePreview();
  openEditor(context, '着用を確定', [field('実際に履いた靴（必須）', shoe), preview, field('着用実績日（必須）', date)],
    async data => {
      const record = createOutingWear(snapshot, outing, Object.fromEntries(data));
      await saveOuting(context, { ...outing, status: 'confirmed' }, {
        linkedChange: recordChange('careRecords', record), shoeId: record.shoeId,
      });
    });
}

function outingAction(context, outing, label, key, updated, { confirm, ...options } = {}) {
  return action(label, event => {
    if (confirm && !context.confirmation(confirm)) return;
    void performChange(context, event.currentTarget, () => saveOuting(context, { ...outing, ...updated }, options));
  }, { id: `calendar-${key}-${outing.id}` });
}

function relatedAction(context, outing, shoeId, screen, label) {
  return action(label, () => context.navigate({ screen, shoeId, outingId: outing.id, returnTo: context.returnRoute() }));
}

function reasonList(context, outing, entry) {
  const list = element('ul', 'calendar-reasons');
  for (const reason of entry.reasons) {
    const item = element('li', null, reason.label);
    if (reason.pickupPlannedOn) item.append(`（受け取り予定 ${reason.pickupPlannedOn}・参考）`);
    if (reason.state) {
      const care = reason.state === 'drying';
      item.append(relatedAction(context, outing, entry.shoe.id, care ? 'care' : 'repairs',
        care ? '手入れ記録へ' : '修理ノートへ'));
    }
    list.append(item);
  }
  return list;
}

function shoeSummary(context, outing, shoe, label) {
  return element('div', 'calendar-shoe',
    shoePhoto(context.snapshot, shoe),
    element('div', 'calendar-shoe-info', element('strong', null, label),
      relatedAction(context, outing, shoe.id, 'closet', '靴の詳細へ')));
}

function showOtherReservations(context, entry, panel) {
  if (entry.otherReservations.length) {
    const names = entry.otherReservations.map(other => outingName(context.snapshot, other));
    panel.append(element('p', 'muted', `同日の仮押さえ　${names.join('、')}`));
  }
}

function candidateCard(context, outing, entry, labels) {
  const { shoe } = entry;
  const card = element('li', 'calendar-candidate',
    shoeSummary(context, outing, shoe, labels.get(shoe.id)),
    element('p', 'muted', entry.lastWornOn ? `最終着用日 ${entry.lastWornOn}` : '着用未記録'));
  if (!entry.state.hasActivity) card.append(element('p', 'muted', '当日の実績なし'));
  if (entry.reasons.length) card.append(reasonList(context, outing, entry));
  showOtherReservations(context, entry, card);
  if (!entry.reasons.length && outing.reservedShoeId !== shoe.id) {
    card.append(outingAction(context, outing, outing.reservedShoeId ? 'この靴に変更' : '仮押さえ',
      `reserve-${shoe.id}`, { reservedShoeId: shoe.id }, { reservation: true, shoeId: shoe.id }));
  } else if (outing.reservedShoeId === shoe.id) {
    card.append(element('p', 'muted', '仮押さえ中'));
  }
  return card;
}

function appendCandidateGroup(panel, title, entries, context, outing, labels) {
  if (!entries.length) return null;
  const heading = element('h4', null, title);
  heading.tabIndex = -1;
  const cards = entries.map(entry => candidateCard(context, outing, entry, labels));
  panel.append(heading, element('ul', 'calendar-candidates', ...cards));
  return heading;
}

function renderCandidates(context, outing, today, labels, detail) {
  const { wearable, preparing, archived, reserved, future } = evaluateOuting(context.snapshot, outing.id, today);
  const candidates = element('section', 'calendar-candidate-panel', element('h3', null, '靴の候補'));
  const shoeCount = context.snapshot.shoes.length;
  if (future) candidates.append(element('p', 'muted', '現在の記録に基づく候補です。'));
  if (!shoeCount) {
    candidates.append(element('p', 'muted', '靴箱で靴を登録すると候補が表示されます。'),
      action('靴箱へ', () => context.navigate({ screen: 'closet', returnTo: context.returnRoute() })));
  } else if (!wearable.length) {
    const message = preparing.length ? '履ける候補がありません。準備が必要な靴を確認してください。'
      : archived.length ? '用途に合う靴は保管扱いです。'
        : 'この用途に合う靴がありません。';
    candidates.append(element('p', 'muted', message));
  }
  const firstGroup = appendCandidateGroup(candidates, '履ける', wearable, context, outing, labels);
  const secondGroup = appendCandidateGroup(candidates, '準備が必要', preparing, context, outing, labels);
  const archivedGroup = appendCandidateGroup(candidates, '保管扱いの靴', wearable.length ? [] : archived, context, outing, labels);
  if (reserved) {
    const summary = element('section', 'calendar-reservation', element('h3', null, '仮押さえ中の靴'),
      shoeSummary(context, outing, reserved.shoe, labels.get(reserved.shoe.id)));
    showOtherReservations(context, reserved, summary);
    const controls = element('div', 'record-actions',
      outingAction(context, outing, '仮押さえを解除', 'release', { reservedShoeId: null }, { reservation: true }));
    if (reserved.reasons.length) {
      summary.append(reasonList(context, outing, reserved));
      candidates.tabIndex = -1;
      controls.prepend(action('選び直す', () => (firstGroup ?? secondGroup ?? archivedGroup ?? candidates).focus()));
    }
    summary.append(controls);
    detail.append(summary);
  }
  detail.append(candidates);
}

function renderOuting(context, outing, today) {
  const { snapshot } = context;
  const purpose = snapshot.purposes.find(item => item.id === outing.purposeId)?.name;
  const labels = new Map(shoeOptions(snapshot, snapshot.shoes));
  const detail = element('article', 'record-panel calendar-outing',
    element('header', 'section-bar', element('h2', null, outingName(snapshot, outing)),
      stateLabel(outing.status, OUTING_STATUS[outing.status])));
  if (outing.name && purpose) detail.append(element('p', 'muted', purpose));
  if (outing.note) detail.append(element('p', 'record-text', outing.note));

  if (outing.status === 'canceled') {
    detail.append(outingAction(context, outing, '未確定に戻す', 'reopen', { status: 'pending' }));
  } else if (outing.status === 'confirmed') {
    const wear = snapshot.careRecords.find(record => record.outingId === outing.id);
    const shoe = snapshot.shoes.find(item => item.id === wear?.shoeId);
    if (shoe) detail.append(shoeSummary(context, outing, shoe, labels.get(shoe.id)),
      element('p', 'muted', `着用実績日 ${wear.occurredOn}`));
    detail.append(element('p', 'muted', '予定を編集するには先に着用確定を取り消してください。'));
    if (wear) detail.append(outingAction(context, outing, '着用確定を取り消す', 'undo', { status: 'pending' }, {
      confirm: '着用確定を取り消し、この予定に紐づく着用記録を削除しますか？',
      linkedChange: { store: 'careRecords', id: wear.id, record: null },
    }));
  } else {
    const controls = element('div', 'record-actions',
      action('予定を編集', () => openOutingEditor(context, outing.scheduledOn, outing), { id: `calendar-edit-${outing.id}` }),
      outingAction(context, outing, '予定を取りやめ', 'cancel', { status: 'canceled', reservedShoeId: null }, {
        confirm: 'この予定を取りやめますか？ 仮押さえも解除されます。',
      }));
    if (outing.scheduledOn <= today && snapshot.shoes.length) controls.prepend(action('着用を確定',
      () => openWearEditor(context, outing, today), { id: `calendar-wear-${outing.id}`, primary: true }));
    detail.append(controls);
    if (outing.scheduledOn > today) detail.append(element('p', 'muted', '着用は予定日当日から確定できます。'));
    renderCandidates(context, outing, today, labels, detail);
  }
  return detail;
}

function renderMonth(context, month, selectedOn, today, byDay) {
  const { weekday, days, previous, next } = getCalendarMonth(month);
  const [year, monthNumber] = month.split('-').map(Number);
  const heading = element('h2', null, `${year}年 ${monthNumber}月`);
  const selectDay = on => context.setSettings(dateSettings(on));
  const previousButton = action('前の月', () => selectDay(`${previous}-01`), { id: 'calendar-previous' });
  const nextButton = action('次の月', () => selectDay(`${next}-01`), { id: 'calendar-next' });
  previousButton.disabled = !previous;
  nextButton.disabled = !next;
  const grid = element('div', 'calendar-grid', ...weekdays.map(day => element('span', 'calendar-weekday', day)));
  for (let index = 0; index < weekday; index += 1) grid.append(element('span'));
  for (const on of days) {
    const count = byDay.get(on)?.length ?? 0;
    const day = action(String(Number(on.slice(-2))), () => selectDay(on), { id: `calendar-day-${on}` });
    day.className = 'calendar-day';
    day.setAttribute('aria-label', `${formatDate(on)}、予定${count}件`);
    day.setAttribute('aria-pressed', String(on === selectedOn));
    if (on === today) day.setAttribute('aria-current', 'date');
    day.append(element('span', count ? 'calendar-count has-outings' : 'calendar-count', `${count}件`));
    grid.append(day);
  }
  return element('section', 'record-panel calendar-month',
    element('div', 'calendar-month-bar', previousButton, heading, nextButton), grid,
    action('今日へ', () => selectDay(today), { id: 'calendar-today' }));
}

export function renderCalendar(container, context) {
  const today = localDate();
  const { snapshot, settings } = context;
  const month = isCalendarDate(`${settings.month}-01`) ? settings.month : today.slice(0, 7);
  const selectedOn = isCalendarDate(settings.selectedOn) && settings.selectedOn.startsWith(`${month}-`)
    ? settings.selectedOn : `${month}-01`;
  const byDay = new Map();
  for (const outing of snapshot.outings) {
    if (!byDay.has(outing.scheduledOn)) byDay.set(outing.scheduledOn, []);
    byDay.get(outing.scheduledOn).push(outing);
  }
  const outings = byDay.get(selectedOn) ?? [];
  outings.sort((a, b) => a.id.localeCompare(b.id));
  const selected = outings.find(outing => outing.id === settings.selectedOutingId) ?? outings[0];
  const day = element('section', 'calendar-agenda',
    element('header', 'section-bar', element('h2', null, formatDate(selectedOn)),
      action('予定を登録', () => openOutingEditor(context, selectedOn), { id: 'calendar-create', primary: true })));
  if (!selected) day.append(element('p', 'record-panel muted', 'この日の予定はありません。'));
  else {
    if (outings.length > 1) {
      const choices = element('div', 'calendar-outing-list', element('h3', null, 'この日の予定'));
      for (const outing of outings) {
        const button = action(`${outingName(snapshot, outing)}（${OUTING_STATUS[outing.status]}）`,
          () => context.setSettings({ selectedOutingId: outing.id }), { id: `calendar-outing-${outing.id}` });
        button.setAttribute('aria-pressed', String(outing === selected));
        choices.append(button);
      }
      day.append(choices);
    }
    day.append(renderOuting(context, selected, today));
  }
  container.replaceChildren(element('div', 'calendar-layout', renderMonth(context, month, selectedOn, today, byDay), day));
}
