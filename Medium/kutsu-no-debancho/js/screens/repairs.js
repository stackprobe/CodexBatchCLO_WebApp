import { shoeOptions } from '../domain/care.js';
import { localDate, toTimestamp } from '../domain/dates.js';
import { newId } from '../domain/model.js';
import {
  MAX_REPAIR_PHOTOS, normalizeRepair, REPAIR_DATE_LABELS, REPAIR_STAGE_LABELS, validateRepairHistory,
} from '../domain/repairs.js';
import { getRepairStage } from '../domain/shoe-state.js';
import { IMAGE_TYPES, validatePhoto, ValidationError } from '../domain/validation.js';
import {
  action, element, field, input, openEditor, recordChange, recordPhoto, saveChanges, select, shoePhoto, stateLabel, textarea,
} from '../ui/records.js';

function dateField(name, value, { optional = false, today } = {}) {
  const control = input(name, 'date', value);
  if (today) control.max = today;
  control.required = !optional;
  return field(REPAIR_DATE_LABELS[name] + (optional ? '（任意）' : ''), control);
}

function persistRepair(context, repair, previous, photos = []) {
  const changes = [recordChange('repairs', repair), ...photos.map(photo => recordChange('photos', photo))];
  for (const id of previous?.photoIds ?? []) {
    if (!repair.photoIds.includes(id)
      && !context.snapshot.shoes.some(shoe => shoe.photoId === id)
      && !context.snapshot.repairs.some(other => other.id !== previous.id && other.photoIds.includes(id))) {
      changes.push({ store: 'photos', id, record: null });
    }
  }
  return saveChanges(context, changes, snapshot => validateRepairHistory(snapshot, repair.shoeId),
    [{ store: 'shoes', id: repair.shoeId }]);
}

function openRepairEditor(context, options, shoeId, repair) {
  const { snapshot } = context;
  const today = localDate();
  const id = repair?.id ?? newId();
  const fields = [];
  if (shoeId) {
    fields.push(element('p', 'muted', options.find(([id]) => id === shoeId)[1]));
  } else {
    const choice = select('shoeId', [['', '選択してください'], ...options], '');
    choice.required = true;
    const preview = element('div', 'repair-shoe-preview');
    choice.addEventListener('change', () => {
      const shoe = snapshot.shoes.find(shoe => shoe.id === choice.value);
      preview.replaceChildren(...(shoe ? [shoePhoto(snapshot, shoe)] : []));
    });
    fields.push(field('靴', choice), preview);
  }
  const consultation = textarea('consultation', repair?.consultation);
  consultation.required = true;
  const images = input('photos', 'file');
  images.accept = IMAGE_TYPES.join(',');
  images.multiple = true;
  fields.push(dateField('openedOn', repair?.openedOn ?? today, { today }),
    field('相談事項', consultation),
    dateField('dropOffPlannedOn', repair?.dropOffPlannedOn, { optional: true }),
    dateField('pickupPlannedOn', repair?.pickupPlannedOn, { optional: true }));
  for (const name of ['droppedOffOn', 'pickedUpOn', 'canceledOn']) {
    if (repair?.[name]) fields.push(dateField(name, repair[name], { today }));
  }
  if (repair?.pickedUpOn) {
    const work = textarea('workDescription', repair.workDescription);
    work.required = true;
    fields.push(field('作業内容', work));
  }
  if (repair?.photoIds.length) {
    fields.push(element('fieldset', 'repair-photo-fields', element('legend', null, '保存済みの傷の写真'),
      element('div', 'repair-photos', ...repair.photoIds.map((id, index) => element('div', null,
        recordPhoto(snapshot, id, `傷の写真 ${index + 1}`),
        element('label', 'check-label', input('removePhoto', 'checkbox', id), `写真 ${index + 1} を外す`))))));
  }
  fields.push(field('傷の写真を追加（任意）', images),
    element('p', 'muted', `合計${MAX_REPAIR_PHOTOS}枚まで。JPEG・PNG・WebP、1枚5 MBまで。`));
  openEditor(context, repair ? '修理記録を編集' : '修理を登録', fields, async data => {
    const targetId = shoeId ?? data.get('shoeId');
    if (!snapshot.shoes.some(shoe => shoe.id === targetId)) throw new ValidationError('靴を選択してください。', 'shoeId');
    const removed = data.getAll('removePhoto');
    const retained = (repair?.photoIds ?? []).filter(id => !removed.includes(id));
    const files = data.getAll('photos').filter(file => file.name || file.size);
    if (retained.length + files.length > MAX_REPAIR_PHOTOS) {
      throw new ValidationError(`傷の写真は保存済みの写真と合わせて${MAX_REPAIR_PHOTOS}枚までです。`, 'photos');
    }
    const addedIds = files.map(() => newId());
    const dates = Object.fromEntries(Object.keys(REPAIR_DATE_LABELS).map(name => [name, data.get(name)]));
    for (const name of ['droppedOffOn', 'pickedUpOn', 'canceledOn']) {
      if (repair?.[name] && !dates[name]) throw new ValidationError(`${REPAIR_DATE_LABELS[name]}を入力してください。`, name);
    }
    const next = normalizeRepair({
      id, shoeId: targetId, ...dates, consultation: data.get('consultation'),
      workDescription: data.get('workDescription') ?? '', photoIds: [...retained, ...addedIds],
      createdAt: repair?.createdAt ?? toTimestamp(),
    });
    const photos = await Promise.all(files.map(async (file, index) => {
      const blob = await validatePhoto(file, 'photos');
      return { id: addedIds[index], mimeType: blob.type, blob };
    }));
    await persistRepair(context, next, repair, photos);
  });
}

function openProgressEditor(context, repair, title, actual, { undo = false, adjustPickup = false } = {}) {
  const today = localDate();
  const fields = undo
    ? [element('p', null, `保存すると、${REPAIR_DATE_LABELS[actual]}の登録を取り消します。`)]
    : [dateField(actual, today, { today })];
  if (adjustPickup) fields.push(dateField('pickupPlannedOn', repair.pickupPlannedOn, { optional: true }));
  const pickup = actual === 'pickedUpOn';
  if (pickup && undo) fields.push(element('p', 'muted', '受け取り時の作業内容も取り消します。'));
  if (pickup && !undo) {
    const work = textarea('workDescription');
    work.required = true;
    fields.push(field('作業内容', work));
  }
  openEditor(context, title, fields, async data => {
    const value = undo ? null : data.get(actual);
    if (!undo && !value) throw new ValidationError(`${REPAIR_DATE_LABELS[actual]}を入力してください。`, actual);
    const next = { ...repair, [actual]: value };
    if (adjustPickup) next.pickupPlannedOn = data.get('pickupPlannedOn');
    if (pickup) next.workDescription = undo ? '' : data.get('workDescription');
    await persistRepair(context, normalizeRepair(next), repair);
  });
}

function repairCard(context, repair, stage, options) {
  const { snapshot, route } = context;
  const shoe = snapshot.shoes.find(shoe => shoe.id === repair.shoeId);
  const chip = REPAIR_STAGE_LABELS[stage];
  const dates = element('dl', 'shoe-facts');
  for (const [name, label] of Object.entries(REPAIR_DATE_LABELS)) {
    if (!repair[name]) continue;
    const time = element('time', null, repair[name]);
    time.dateTime = repair[name];
    dates.append(element('dt', null, name === 'pickupPlannedOn' ? `${label}（参考）` : label), element('dd', null, time));
  }
  const progress = (title, actual, options) => action(title,
    () => openProgressEditor(context, repair, title, actual, options), { id: `repair-${actual}-${repair.id}`, primary: !options?.undo && actual !== 'canceledOn' });
  const buttons = [];
  if (stage === 'awaitingRepair') {
    buttons.push(progress('持ち込みを記録', 'droppedOffOn', { adjustPickup: true }), progress('修理を取りやめる', 'canceledOn'));
  } else if (stage === 'inRepair') {
    buttons.push(progress('受け取りを記録', 'pickedUpOn'), progress('持ち込みを取り消す', 'droppedOffOn', { undo: true, adjustPickup: true }));
  } else if (stage === 'completed') {
    buttons.push(progress('受け取りを取り消す', 'pickedUpOn', { undo: true }));
  } else {
    buttons.push(progress('取りやめを取り消す', 'canceledOn', { undo: true }));
  }
  buttons.push(action('記録を編集', () => openRepairEditor(context, options, shoe.id, repair), { id: `repair-edit-${repair.id}` }),
    action('靴の詳細へ', () => {
      if (route.returnTo?.screen === 'closet' && route.returnTo.shoeId === shoe.id) context.back();
      else context.navigate({ screen: 'closet', shoeId: shoe.id, returnTo: context.returnRoute() });
    }));
  const title = element('div', 'repair-shoe',
    shoePhoto(snapshot, shoe), element('h3', null, options.find(([id]) => id === shoe.id)[1]));
  const card = element('article', 'record-panel repair-card',
    element('div', 'section-bar', title, stateLabel(stage, chip)), dates,
    element('div', null, element('h4', null, '相談事項'), element('p', 'record-text', repair.consultation)));
  if (repair.photoIds.length) card.append(element('div', 'repair-photos', ...repair.photoIds.map((id, index) =>
    recordPhoto(snapshot, id, `傷の写真 ${index + 1}`))));
  if (repair.workDescription) card.append(element('div', null,
    element('h4', null, '作業内容'), element('p', 'record-text', repair.workDescription)));
  card.append(element('div', 'record-actions', ...buttons));
  return card;
}

export function renderRepairs(container, context) {
  const { snapshot, route, settings } = context;
  if (!snapshot.shoes.length) {
    container.replaceChildren(element('section', 'empty-panel', shoePhoto(snapshot, {}),
      element('h2', null, '靴が登録されていません'),
      element('p', null, '靴箱で靴を登録すると、修理の相談や実績を記録できます。'),
      action('靴箱へ', () => context.navigate({ screen: 'closet' }))));
    return;
  }
  const shoes = [...snapshot.shoes].sort((a, b) => a.name.localeCompare(b.name, 'ja')
    || Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id));
  const options = shoeOptions(snapshot, shoes);
  const selected = route.shoeId ?? settings.shoeId;
  const shoeId = shoes.some(shoe => shoe.id === selected) ? selected : null;
  const filter = select('shoeId', [['', 'すべての靴'], ...options], shoeId);
  filter.id = 'repairs-shoe';
  function setFilter(next) {
    if (route.returnTo || route.shoeId || route.settings) {
      context.navigate({ ...route, shoeId: next, settings: { ...settings, shoeId: next } });
      document.getElementById(filter.id)?.focus();
    } else {
      void context.setSettings({ shoeId: next }).then(saved => { if (!saved) filter.value = shoeId ?? ''; });
    }
  }
  filter.addEventListener('change', () => setFilter(filter.value || null));
  const toolbar = element('div', 'record-filters', field('表示する靴', filter),
    action('修理を登録', () => openRepairEditor(context, options, shoeId), { id: 'register-repair', primary: true }));
  const today = localDate();
  const groups = { active: [], completed: [], canceled: [] };
  const repairs = snapshot.repairs.filter(repair => !shoeId || repair.shoeId === shoeId)
    .sort((a, b) => b.openedOn.localeCompare(a.openedOn) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  for (const repair of repairs) {
    const stage = getRepairStage(repair, today);
    if (!stage) continue;
    const group = stage === 'completed' || stage === 'canceled' ? stage : 'active';
    groups[group].push(repairCard(context, repair, stage, options));
  }
  const section = (title, cards, empty) => element('section', 'repair-group', element('h2', null, title),
    ...(cards.length ? cards : [element('p', 'muted', empty)]));
  const list = element('div', 'repair-groups',
    section('未完了', groups.active, '未完了の修理はありません。'),
    element('div', 'repair-group',
      section('完了済み', groups.completed, '完了済みの修理はありません。'),
      ...(groups.canceled.length ? [section('取りやめ', groups.canceled)] : [])));
  if (!repairs.length && shoeId && snapshot.repairs.length) {
    toolbar.append(action('すべての靴の修理を表示', () => setFilter(null)));
  }
  container.replaceChildren(toolbar, list);
}
