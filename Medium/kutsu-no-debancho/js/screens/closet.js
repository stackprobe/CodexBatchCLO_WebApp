import { currentPlacement, locationName, validatePlacementHistory } from '../domain/care.js';
import { localDate, toTimestamp } from '../domain/dates.js';
import { newId } from '../domain/model.js';
import { compareShoeRotation, getLastWornOn, getShoeState, isLowRotation, STATE_LABELS } from '../domain/shoe-state.js';
import { IMAGE_TYPES, LIMITS, validatePhoto, validateText, ValidationError } from '../domain/validation.js';
import { renderBackupMenu } from '../ui/backup-menu.js';
import { action, element, field, input, openEditor, performChange, recordChange, saveChanges, select, shoePhoto, stateLabel } from '../ui/records.js';
import { renderTimeline } from './timeline.js';

function openShoeEditor(context, shoe) {
  const { snapshot } = context;
  const shoeId = shoe?.id ?? newId();
  const nextPlacementId = newId();
  const nextPhotoId = newId();
  const placement = currentPlacement(snapshot, shoeId);
  const imageInput = input('photo', 'file');
  imageInput.accept = IMAGE_TYPES.join(',');
  const purposes = element('fieldset', 'purpose-fields', element('legend', null, '用途（複数選択可）'));
  purposes.dataset.field = '';
  for (const purpose of snapshot.purposes) {
    const checkbox = input('purposeIds', 'checkbox', purpose.id);
    checkbox.checked = shoe?.purposeIds.includes(purpose.id) ?? false;
    purposes.append(element('label', 'check-label', checkbox, purpose.name));
  }
  const fields = [
    field('名前', input('name', 'text', shoe?.name)), purposes,
    field('置き場所', select('locationId', [['', '未設定'], ...snapshot.locations.map(item => [item.id, item.name])], placement?.locationId)),
    field(shoe?.photoId ? '写真を差し替える' : '写真（任意）', imageInput),
    element('p', 'muted', 'JPEG・PNG・WebP、1枚5 MBまで'),
  ];
  if (shoe?.photoId) fields.push(element('label', 'check-label', input('removePhoto', 'checkbox'), '現在の写真を外す'));

  openEditor(context, shoe ? '靴を編集' : '靴を登録', fields, async data => {
    const operatedAt = toTimestamp();
    const name = validateText(data.get('name'), { label: '靴の名前', field: 'name', required: true, maxLength: LIMITS.name });
    const purposeIds = data.getAll('purposeIds').filter(id => snapshot.purposes.some(item => item.id === id));
    if (!purposeIds.length) throw new ValidationError('用途を選択してください。', 'purposeIds');
    const locationId = data.get('locationId') || null;
    const file = data.get('photo');
    const hasNewPhoto = Boolean(file?.name);
    const removePhoto = data.has('removePhoto');
    if (hasNewPhoto && removePhoto) {
      throw new ValidationError('写真の差し替えと取り外しはどちらか一方を選んでください。', 'photo');
    }

    const photoId = hasNewPhoto ? nextPhotoId : removePhoto ? null : shoe?.photoId ?? null;
    const next = { id: shoeId, name, purposeIds, photoId, createdAt: shoe?.createdAt ?? operatedAt, archived: shoe?.archived ?? false };
    const changes = [recordChange('shoes', next)];
    if (hasNewPhoto) {
      const blob = await validatePhoto(file);
      changes.push(recordChange('photos', { id: nextPhotoId, mimeType: blob.type, blob }));
    }
    if (shoe?.photoId && shoe.photoId !== photoId
      && !snapshot.shoes.some(item => item.id !== shoe.id && item.photoId === shoe.photoId)
      && !snapshot.repairs.some(repair => repair.photoIds.includes(shoe.photoId))) {
      changes.push({ store: 'photos', id: shoe.photoId, record: null });
    }
    const related = purposeIds.map(id => ({ store: 'purposes', id }));
    if (locationId) related.push({ store: 'locations', id: locationId });
    if (!placement || locationId !== placement.locationId) {
      if (placement) changes.push(recordChange('placements', { ...placement, endedAt: operatedAt }));
      changes.push(recordChange('placements', {
        id: nextPlacementId, shoeId, locationId, startedAt: operatedAt, endedAt: null,
      }));
    } else {
      related.push({ store: 'placements', id: placement.id });
    }
    await saveChanges(context, changes, nextSnapshot => validatePlacementHistory(nextSnapshot, shoeId), related);
  });
}

function shoeView(snapshot, shoe, today) {
  const placement = currentPlacement(snapshot, shoe.id);
  return {
    ...shoe,
    location: locationName(snapshot, placement?.locationId),
    purposes: snapshot.purposes.filter(item => shoe.purposeIds.includes(item.id)),
    lastWornOn: getLastWornOn(snapshot, shoe.id, today),
    currentState: getShoeState(snapshot, shoe.id, today),
  };
}

function shoeFacts(shoe) {
  return element('dl', 'shoe-facts',
    element('dt', null, '置き場所'), element('dd', null, shoe.location),
    element('dt', null, '最終着用'), element('dd', null, shoe.lastWornOn ?? '未着用'));
}

function purposeTags(shoe) {
  return element('ul', 'purpose-tags', ...shoe.purposes.map(purpose => element('li', null, purpose.name)));
}

function shoeCard(context, shoe) {
  const { snapshot } = context;
  const { state, label } = shoe.currentState;
  const detail = action('詳細を見る', () => context.navigate({
    screen: 'closet', shoeId: shoe.id, returnTo: context.returnRoute(),
  }), { id: `shoe-${shoe.id}` });
  detail.setAttribute('aria-label', `${shoe.name}（${shoe.location}）の詳細を見る`);
  return element('article', 'shoe-card', shoePhoto(snapshot, shoe),
    element('div', 'shoe-card-body',
      element('div', 'section-bar', element('h3', null, shoe.name), stateLabel(state, label)),
      purposeTags(shoe), shoeFacts(shoe), detail));
}

function renderDetail(container, context, shoe) {
  const { snapshot } = context;
  const title = element('h2', null, shoe.name);
  const { state, label, reasons } = shoe.currentState;
  const archive = action(shoe.archived ? '通常の靴箱に戻す' : '保管扱いにする', () => {
    const record = { ...snapshot.shoes.find(item => item.id === shoe.id), archived: !shoe.archived };
    void performChange(context, archive, () => saveChanges(context, [recordChange('shoes', record)]));
  }, { id: 'toggle-archive' });
  const related = (screen, label) => action(label, () => context.navigate({
    screen, shoeId: shoe.id, returnTo: context.returnRoute(),
  }));
  const info = element('div', 'shoe-card-body', element('div', 'section-bar', title, stateLabel(state, label)),
    purposeTags(shoe), shoeFacts(shoe));
  if (shoe.archived) info.append(element('p', 'muted', '保管扱い'));
  if (reasons.length) info.append(element('p', 'muted', `現在の理由　${reasons.map(reason => reason.label).join('・')}`));
  for (const { pickupPlannedOn } of reasons) {
    if (pickupPlannedOn) info.append(element('p', 'muted', `受け取り予定（参考） ${pickupPlannedOn}`));
  }
  info.append(element('div', 'record-actions',
    action('基本情報・置き場所を編集', () => openShoeEditor(context, shoe), { id: 'edit-shoe', primary: true }),
    archive, related('care', '手入れ記録へ'), related('repairs', '修理ノートへ')));
  container.replaceChildren(element('section', 'shoe-card shoe-detail', shoePhoto(snapshot, shoe), info),
    renderTimeline(context, shoe.id));
}

function closetFilters(context) {
  const { settings, snapshot } = context;
  const form = element('div', 'record-filters');
  function add(label, control, value) {
    control.id = `closet-${control.name}`;
    control.addEventListener('change', async () => {
      const saved = await context.setSettings({ [control.name]: value() });
      if (!saved) {
        if (control.type === 'checkbox') control.checked = Boolean(settings[control.name]);
        else control.value = settings[control.name] ?? '';
      }
    });
    form.append(control.type === 'checkbox' ? element('label', 'check-label', control, label) : field(label, control));
  }
  const state = select('state', [['', 'すべて'], ...Object.entries(STATE_LABELS)], settings.state);
  const purpose = select('purposeId', [['', 'すべて'], ...snapshot.purposes.map(item => [item.id, item.name])], settings.purposeId);
  const low = input('lowRotation', 'checkbox');
  low.checked = Boolean(settings.lowRotation);
  add('状態', state, () => state.value || null);
  add('用途', purpose, () => purpose.value || null);
  add('出番が少ない靴', low, () => low.checked);
  return form;
}

export function renderCloset(container, context) {
  const { snapshot, settings, route } = context;
  const today = localDate();
  const selected = snapshot.shoes.find(shoe => shoe.id === route.shoeId);
  if (selected) {
    renderDetail(container, context, shoeView(snapshot, selected, today));
    return;
  }
  const archived = Boolean(settings.archived);
  const shoes = snapshot.shoes.filter(shoe => shoe.archived === archived).map(shoe => shoeView(snapshot, shoe, today));
  const filtered = shoes.filter(shoe => (!settings.state || shoe.currentState.state === settings.state)
    && (!settings.purposeId || shoe.purposeIds.includes(settings.purposeId))
    && (!settings.lowRotation || isLowRotation(shoe.lastWornOn, today))).sort(compareShoeRotation);
  const counts = element('ul', 'state-list');
  counts.setAttribute('aria-label', '表示区分の状態別の靴の数');
  for (const [state, label] of Object.entries(STATE_LABELS)) {
    counts.append(element('li', null, stateLabel(state, `${label} ${shoes.filter(shoe => shoe.currentState.state === state).length}`)));
  }
  const toggle = action(archived ? '通常の靴箱を表示' : '保管中の靴を表示',
    () => void context.setSettings({ archived: !archived }), { id: 'show-archived' });
  const register = action('靴を登録', () => openShoeEditor(context), { id: 'register-shoe', primary: true });
  const header = element('div', 'section-bar',
    element('div', 'collection-heading', element('h2', null, archived ? '保管中の靴' : '持っている靴'),
      element('span', 'shoe-count', `${shoes.length} 足`)),
    element('div', 'record-actions', toggle, register));
  let body;
  if (filtered.length) {
    body = element('div', 'shoe-grid', ...filtered.map(shoe => shoeCard(context, shoe)));
  } else {
    const emptyTitle = shoes.length ? '絞り込みに合う靴がありません' : archived ? '保管中の靴がありません'
      : snapshot.shoes.length ? '通常の靴箱に靴がありません' : '靴が登録されていません';
    body = element('section', 'empty-panel');
    const placeholder = shoePhoto(snapshot, { photoId: null });
    body.append(placeholder, element('h2', null, emptyTitle));
    if (shoes.length) {
      body.append(action('絞り込みを解除', () => void context.setSettings({ state: null, purposeId: null, lowRotation: false })));
    } else {
      body.append(element('p', null, archived ? '靴の詳細から保管扱いに切り替えられます。'
        : snapshot.shoes.length ? '保管中の靴を表示するか、靴を登録してください。' : '「靴を登録」から、名前と用途を入力してください。'));
    }
  }
  container.replaceChildren(header, renderBackupMenu(context), counts, closetFilters(context), body);
}
