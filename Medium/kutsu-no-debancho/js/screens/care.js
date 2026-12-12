import { CARE_LABELS, currentPlacement, shoeOptions, validateCareHistory, validateLocationName, validateMeasurement } from '../domain/care.js';
import { localDate, localDateTime, toTimestamp } from '../domain/dates.js';
import { newId } from '../domain/model.js';
import { LIMITS, validateDate, validateMeasurementTime, validateText, ValidationError } from '../domain/validation.js';
import { action, element, field, input, openEditor, performChange, recordChange, saveChanges, select, shoePhoto, textarea } from '../ui/records.js';
import { formatTime, measurementValues, renderTimeline } from './timeline.js';

function openCareEditor(context, shoeId, record) {
  const id = record?.id ?? newId();
  const type = select('type', Object.entries(CARE_LABELS), record?.type ?? 'wear');
  const occurredOn = input('occurredOn', 'date', record?.occurredOn ?? localDate());
  occurredOn.max = localDate();
  const note = field('メモ（任意）', textarea('note', record?.note));
  const work = field('作業内容', textarea('workDescription', record?.workDescription));
  function showTextField() {
    work.hidden = type.value !== 'care';
    note.hidden = type.value === 'care';
    note.querySelector('textarea').disabled = note.hidden;
    work.querySelector('textarea').disabled = work.hidden;
  }
  type.addEventListener('change', showTextField);
  showTextField();
  openEditor(context, record ? '実績を編集' : '実績を追加',
    [field('種別', type), field('実績日', occurredOn), note, work], async data => {
      const type = data.get('type');
      if (!Object.hasOwn(CARE_LABELS, type)) throw new ValidationError('種別を選択してください。', 'type');
      const on = validateDate(data.get('occurredOn'), { label: '実績日', field: 'occurredOn', required: true, noFuture: true });
      const next = {
        id, shoeId, type, occurredOn: on, createdAt: record?.createdAt ?? toTimestamp(), outingId: null,
        note: type === 'care' ? '' : validateText(data.get('note'), { label: 'メモ', field: 'note' }),
        workDescription: type === 'care'
          ? validateText(data.get('workDescription'), { label: '作業内容', field: 'workDescription', required: true }) : '',
      };
      await saveChanges(context, [recordChange('careRecords', next)],
        snapshot => validateCareHistory(snapshot, shoeId, id), [{ store: 'shoes', id: shoeId }]);
    });
}

function openLocationEditor(context, location) {
  const id = location?.id ?? newId();
  openEditor(context, location ? '置き場所を改名' : '置き場所を登録',
    [field('場所名', input('name', 'text', location?.name))], async data => {
      const name = validateText(data.get('name'), { label: '場所名', field: 'name', required: true, maxLength: LIMITS.name });
      const next = { id, name };
      await saveChanges(context, [recordChange('locations', next)], snapshot => validateLocationName(snapshot, next));
    });
}

function openEnvironmentEditor(context, locationId, note) {
  const id = note?.id ?? newId();
  const originalTimestamp = note?.measuredAt ?? toTimestamp();
  const displayed = localDateTime(new Date(originalTimestamp), true);
  const measured = input('measuredAt', 'datetime-local', displayed);
  measured.step = '0.001';
  const initialValue = measured.value;
  const temperature = input('temperatureC', 'text', note?.temperatureC);
  const humidity = input('relativeHumidity', 'text', note?.relativeHumidity);
  temperature.inputMode = humidity.inputMode = 'decimal';
  const locations = context.snapshot.locations.map(item => [item.id, item.name]);
  openEditor(context, note ? '温湿度メモを編集' : '温湿度メモを追加', [
    field('置き場所', select('locationId', locations, note?.locationId ?? locationId)),
    field('測定日時', measured),
    element('p', 'muted', '気温・相対湿度のうち少なくとも一方を、小数第1位まで入力してください。'),
    field('気温（℃）', temperature),
    field('相対湿度（%）', humidity),
    field('メモ（任意）', textarea('note', note?.note)),
  ], async data => {
    const locationId = data.get('locationId');
    if (!locations.some(([id]) => id === locationId)) throw new ValidationError('置き場所を選択してください。', 'locationId');
    const rawTime = data.get('measuredAt');
    const measuredAt = validateMeasurementTime(rawTime === initialValue ? originalTimestamp : rawTime);
    const temperatureC = validateMeasurement(data.get('temperatureC'), '気温', 'temperatureC', -50, 80);
    const relativeHumidity = validateMeasurement(data.get('relativeHumidity'), '相対湿度', 'relativeHumidity', 0, 100);
    if (temperatureC == null && relativeHumidity == null) {
      throw new ValidationError('気温または相対湿度を入力してください。', 'temperatureC');
    }
    const next = { id, locationId, measuredAt, temperatureC, relativeHumidity,
      note: validateText(data.get('note'), { label: 'メモ', field: 'note' }) };
    await saveChanges(context, [recordChange('environmentNotes', next)], undefined, [{ store: 'locations', id: locationId }]);
  });
}

function editActions(context, { store, record, prefix, label, open, validate }) {
  const edit = action('編集', open, { id: `${prefix}-edit-${record.id}` });
  edit.setAttribute('aria-label', `${label}を編集`);
  const remove = action('削除', () => {
    if (!context.confirmation(`${label}を削除しますか？`)) return;
    void performChange(context, remove, () => saveChanges(context, [{ store, id: record.id, record: null }], validate));
  }, { id: `${prefix}-delete-${record.id}` });
  remove.setAttribute('aria-label', `${label}を削除`);
  return element('div', 'record-actions entry-actions', edit, remove);
}

function environmentActions(context, note, prefix) {
  return editActions(context, { store: 'environmentNotes', record: note, prefix, label: '温湿度メモ',
    open: () => openEnvironmentEditor(context, note.locationId, note) });
}

function renderLocations(context, shoe) {
  const { snapshot, settings } = context;
  const preferred = currentPlacement(snapshot, shoe?.id)?.locationId;
  const location = snapshot.locations.find(item => item.id === settings.locationId)
    ?? snapshot.locations.find(item => item.id === preferred) ?? snapshot.locations[0];
  const panel = element('section', 'record-panel');
  panel.append(element('div', 'section-bar', element('h2', null, '置き場所と温湿度'),
    action('置き場所を登録', () => openLocationEditor(context), { id: 'add-location' })));
  if (!location) {
    panel.append(element('p', 'muted', '温湿度メモを追加するには置き場所を登録してください。'));
    return panel;
  }
  const locationInput = select('locationId', snapshot.locations.map(item => [item.id, item.name]), location.id);
  locationInput.id = 'care-location';
  locationInput.addEventListener('change', () => void context.setSettings({ locationId: locationInput.value }));
  panel.append(element('div', 'record-actions timeline-controls', field('置き場所', locationInput),
    action('改名', () => openLocationEditor(context, location), { id: 'rename-location' }),
    action('温湿度メモを追加', () => openEnvironmentEditor(context, location.id), { id: 'add-environment', primary: true })));
  const notes = snapshot.environmentNotes.filter(item => item.locationId === location.id)
    .sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt));
  if (!notes.length) {
    panel.append(element('p', 'muted', 'この場所の温湿度記録はありません。'));
  } else {
    const entries = notes.map(note => {
      const date = new Date(note.measuredAt);
      const time = element('time', null, `${localDate(date)} ${formatTime(note.measuredAt)}`);
      time.dateTime = note.measuredAt;
      const item = element('li', null, time, `　${measurementValues(note)}`);
      if (note.note) item.append(element('p', 'record-text', note.note));
      item.append(environmentActions(context, note, 'location'));
      return item;
    });
    panel.append(element('ul', 'timeline-events location-events', ...entries));
  }
  return panel;
}

export function renderCare(container, context) {
  const { snapshot, settings, route } = context;
  const shoes = [...snapshot.shoes].sort((a, b) => a.name.localeCompare(b.name, 'ja')
    || Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id));
  const shoe = shoes.find(item => item.id === (route.shoeId ?? settings.shoeId)) ?? shoes[0];
  const overview = element('section', 'record-panel');
  if (!shoe) {
    overview.append(element('h2', null, '靴が登録されていません'),
      element('p', 'muted', '靴箱で靴を登録すると、着用や手入れを記録できます。'),
      action('靴箱へ', () => context.navigate({ screen: 'closet' })));
    container.replaceChildren(overview, renderLocations(context));
    return;
  }
  const shoeInput = select('shoeId', shoeOptions(snapshot, shoes), shoe.id);
  shoeInput.id = 'care-shoe';
  shoeInput.addEventListener('change', () => {
    const history = { timelineEnd: null, timelineOn: null };
    if (route.shoeId) {
      context.navigate({ ...route, shoeId: shoeInput.value, settings: { ...settings, ...history } });
      document.getElementById(shoeInput.id)?.focus();
    } else void context.setSettings({ shoeId: shoeInput.value, ...history });
  });
  function showDetail() {
    if (route.returnTo?.screen === 'closet' && route.returnTo.shoeId === shoe.id) context.back();
    else context.navigate({ screen: 'closet', shoeId: shoe.id, returnTo: context.returnRoute() });
  }
  overview.classList.add('care-overview');
  const actions = element('div', 'record-actions',
    action('実績を追加', () => openCareEditor(context, shoe.id), { id: 'add-care', primary: true }),
    action('靴の詳細へ', showDetail),
    action('修理ノートへ', () => context.navigate({ screen: 'repairs', shoeId: shoe.id, returnTo: context.returnRoute() })));
  overview.append(shoePhoto(snapshot, shoe), element('div', 'care-overview-info', field('記録する靴', shoeInput), actions));
  container.replaceChildren(overview,
    renderTimeline(context, shoe.id, {
      editRecord: record => editActions(context, { store: 'careRecords', record, prefix: 'care', label: CARE_LABELS[record.type],
        open: () => openCareEditor(context, shoe.id, record),
        validate: latest => validateCareHistory(latest, shoe.id, record.id) }),
      editMeasurement: note => environmentActions(context, note, 'timeline'),
    }),
    renderLocations(context, shoe));
}
