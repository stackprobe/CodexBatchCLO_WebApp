import { MapEditError, saveMapEdits } from '../data/map-edits.js';
import { createRecord, now, pinKinds, validateValue } from '../data/schema.js';
import { computeAlignment, normalizePoint, readMapImage } from '../domain/map.js';
import { DiscoveryError } from '../domain/review.js';
import { element, field } from '../ui/forms.js';
import { mountMapView, pinLabels, pinSymbols } from '../ui/map-view.js';

const slots = [
  { index: 0, key: 'current', label: '現在地図の第1点' },
  { index: 0, key: 'historic', label: '古地図の第1点' },
  { index: 1, key: 'current', label: '現在地図の第2点' },
  { index: 1, key: 'historic', label: '古地図の第2点' },
];
const equal = (first, second) => JSON.stringify(first) === JSON.stringify(second);
const button = (label, handler, primary = false) => {
  const node = element('button', { type: 'button', className: `button button-${primary ? 'primary' : 'outline'}` }, label);
  node.addEventListener('click', handler);
  return node;
};
const dateFormat = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' });

export const mapScreen = {
  async mount({ outlet, repository, route, router, signal, setEditor, setTitle, setBackRoute,
    setStorageStatus, navigationContext }) {
    const picker = navigationContext?.pinPicker;
    const snapshot = await repository.readSnapshot(['plans', 'mapSets', 'mapImages', 'pins', 'discoveries']);
    if (signal.aborted) return;
    const plan = route.screen === 'map' ? snapshot.plans.find(item => item.id === route.id) : null;
    const mapId = route.screen === 'map' ? plan?.mapSetId : route.id;
    let savedMap = snapshot.mapSets.find(item => item.id === mapId);
    const back = picker?.returnRoute ?? navigationContext?.returnRoute ?? (plan ? { screen: 'plan', id: plan.id } : { screen: 'home' });
    setBackRoute(back, back.screen === 'review' ? '振り返りへ戻る' : picker ? '呼び出し元へ戻る' :
      plan ? '計画編集へ戻る' : 'ホームへ戻る', picker?.returnContext);
    if (!savedMap) {
      setTitle('地図セットが見つかりません');
      outlet.textContent = 'ホームから計画を選び直してください。';
      return;
    }
    const setMapTitle = () => setTitle(plan ? `${plan.name || '計画名未入力'} ／ 地図` : savedMap.name);
    setMapTitle();
    const imageRecords = new Map(snapshot.mapImages.map(image => [image.id, image]));
    let savedPins = snapshot.pins.filter(pin => pin.mapSetId === mapId);
    let map = structuredClone(savedMap);
    let alignmentDraft;
    let activeSlot;
    let singleImage;
    let selectedPinId;
    let savedDiscoveryPin;
    let pinEdit;
    let placing = false;
    let pending;
    let revision = snapshot.revision;
    let observedRevision = revision;
    const loads = new Map();

    const name = field({ id: 'map-name', label: '地図セット名', value: map.name, required: true });
    const previewStatus = element('p', { className: 'map-preview-status', role: 'status' });
    const alignmentMessage = element('p', { className: 'field-error', role: 'alert', hidden: '' });
    const error = element('p', { className: 'message message-error map-save-error', role: 'alert', hidden: '' });
    const savedMessage = element('p', { className: 'muted', role: 'status' });
    const viewHost = element('div', { className: 'map-view' });
    const view = mountMapView(viewHost);
    signal.addEventListener('abort', view.destroy, { once: true });
    const historicOnly = button('古地図を単独表示', () => {
      singleImage = singleImage ? null : 'historic';
      renderMap();
    });
    const opacity = element('input', { id: 'map-opacity', type: 'range', min: '0', max: '100', step: '1' });
    const opacityValue = element('output', { for: 'map-opacity' });
    const opacityField = element('div', { className: 'map-opacity' },
      element('label', { for: 'map-opacity' }, '古地図の不透明度'), opacity, opacityValue);
    const startAlignment = button('対応点を指定', () => {
      alignmentDraft = structuredClone(map.controlPointPairs);
      const emptySlot = slots.find(slot => !alignmentDraft[slot.index]?.[slot.key]);
      if (emptySlot) selectSlot(emptySlot);
      else renderMap();
      renderPins();
    });
    const pointButtons = slots.map(slot => button(slot.label, () => selectSlot(slot)));
    const preview = button('地図のプレビュー', () => { activeSlot = null; renderMap(); });
    const cancelAlignment = button('対応点の変更を取り消す', () => {
      alignmentDraft = null;
      activeSlot = null;
      render();
      startAlignment.focus();
    });
    const alignActions = element('div', { className: 'map-align-actions' },
      element('div', { className: 'map-point-buttons' }, ...pointButtons),
      element('div', { className: 'actions' }, preview, cancelAlignment));
    const files = {
      current: imageField('current', '現在地図'),
      historic: imageField('historic', '古地図'),
    };
    const pinList = element('ul', { className: 'map-pin-list' });
    const pinEmpty = element('p', { className: 'muted' });
    const pinDetail = element('div', { className: 'map-pin-detail' });
    const pinForm = element('div', { className: 'map-pin-form' });
    const addPin = button('ピンを追加', () => {
      pinEdit = { original: null, value: createRecord('pins', { mapSetId: savedMap.id }) };
      openPinForm();
      beginPlacement();
    }, true);
    const save = button('保存', async () => {
      if (await saveEdits() && savedDiscoveryPin && !signal.aborted) {
        await router.navigate(back, { context: { savedDiscoveryPin } });
      }
    }, true);
    const reload = button('保存済みの内容を読み直す', () => {
      void router.navigate(route, { reload: true, context: navigationContext });
    });
    const changed = element('div', { className: 'message update-notice', hidden: '' },
      element('p', { role: 'status' }, '別のタブで保存データが更新されました。'), reload);
    const folder = element('fieldset', { className: 'map-editor-fields' },
      element('div', { className: 'map-workspace' },
        element('section', { className: 'map-board', 'aria-labelledby': 'map-board-title' },
          element('h2', { id: 'map-board-title' }, '地図のプレビュー'), previewStatus, viewHost, alignmentMessage,
          element('div', { className: 'map-display-settings' }, opacityField, historicOnly)),
        element('div', { className: 'map-sidebar' },
          element('section', { className: 'editor-card map-panel' },
            element('h2', {}, '地図セット'), name.node, files.current.node, files.historic.node,
            element('p', { className: 'muted' }, 'PNG・JPEG・WebP'),
            element('div', { className: 'actions map-setup-actions' }, startAlignment), alignActions),
          element('section', { className: 'editor-card map-panel' },
            element('div', { className: 'section-heading' }, element('h2', {}, picker ? 'ピンを選択' : 'ピン'), addPin),
            pinEmpty, pinList, pinDetail, pinForm))));
    outlet.append(changed, error, folder, element('div', { className: 'actions map-save-bar' }, save, savedMessage));

    function images() {
      return { current: imageRecords.get(map.currentImageId), historic: imageRecords.get(map.historicImageId) };
    }

    function displayPins() {
      return map.currentImageId === savedMap.currentImageId ? savedPins : [];
    }

    function imageField(key, label) {
      const id = `map-file-${key}`;
      const input = element('input', { id, type: 'file', accept: 'image/png,image/jpeg,image/webp',
        'aria-describedby': `${id}-status ${id}-error` });
      const status = element('p', { id: `${id}-status`, className: 'muted', role: 'status' });
      const failure = element('p', { id: `${id}-error`, className: 'field-error', role: 'alert', hidden: '' });
      input.addEventListener('change', () => {
        const file = input.files[0];
        input.value = '';
        if (!file) return;
        failure.hidden = true;
        input.removeAttribute('aria-invalid');
        const load = readMapImage(file).then(image => {
          if (signal.aborted || loads.get(key) !== load) return;
          const idField = `${key}ImageId`;
          const previousId = map[idField];
          imageRecords.set(image.id, image);
          map[idField] = image.id;
          if (previousId !== savedMap[idField]) imageRecords.delete(previousId);
          map.controlPointPairs = [];
          alignmentDraft = null;
          activeSlot = null;
          singleImage = key === 'historic' && map.currentImageId ? 'historic' : null;
          if (key === 'current') selectedPinId = null;
          savedMessage.textContent = '';
        }).catch(reason => {
          if (signal.aborted || loads.get(key) !== load) return;
          failure.textContent = reason instanceof Error ? reason.message : '画像を読み込めませんでした。';
          failure.hidden = false;
          input.setAttribute('aria-invalid', 'true');
        }).finally(() => {
          if (signal.aborted || loads.get(key) !== load) return;
          loads.delete(key);
          render();
        });
        loads.set(key, load);
        render();
      });
      return { input, status, failure, node: element('div', { className: 'field map-file' },
        element('label', { for: id }, label), input, status, failure) };
    }

    function selectSlot(slot) {
      placing = false;
      activeSlot = slot;
      singleImage = null;
      renderMap();
      view.focus();
    }

    function selectPoint(point) {
      alignmentMessage.hidden = true;
      savedMessage.textContent = '';
      if (placing) {
        Object.assign(pinEdit.value, normalizePoint(point, images().current));
        placing = false;
        renderMap();
        document.getElementById('map-pin-name')?.focus();
        return;
      }
      const { index, key } = activeSlot;
      alignmentDraft[index] = { ...alignmentDraft[index], [key]: point };
      const next = slots.find(slot => !alignmentDraft[slot.index]?.[slot.key]);
      if (next) {
        selectSlot(next);
        return;
      }
      if (computeAlignment(alignmentDraft, images()).ok) activeSlot = null;
      renderMap();
      if (!activeSlot) view.focus();
    }

    function renderMap() {
      const { current, historic } = images();
      const pairSettings = alignmentDraft ?? map.controlPointPairs;
      const candidate = computeAlignment(pairSettings, { current, historic });
      const alignment = candidate.ok ? candidate : computeAlignment(map.controlPointPairs, { current, historic });
      const pointKey = activeSlot?.key ?? (placing ? 'current' : null);
      const points = [];
      if (activeSlot) {
        for (const [index, pair] of pairSettings.entries()) {
          if (pair?.[pointKey]) points.push({ point: pair[pointKey], label: String(index + 1) });
        }
      }
      if (pinEdit && !pinEdit.remove && pinEdit.value.x !== null && current && !activeSlot && !singleImage) {
        points.push({ point: { x: pinEdit.value.x * current.width, y: pinEdit.value.y * current.height }, label: '編集中' });
      }
      const pins = activeSlot ? [] : displayPins().filter(pin => pin.id !== pinEdit?.original?.id || pinEdit.remove);
      view.update({ current, historic, alignment, opacityPercent: map.opacityPercent,
        imageMode: singleImage, pointMode: pointKey, points, pins, selectedPinId,
        cursorPoint: activeSlot ? pairSettings[activeSlot.index]?.[pointKey] : undefined,
        onPin: selectPin, onPoint: point => { if (!pending) selectPoint(point); },
        onInvalidPoint: () => {
          alignmentMessage.textContent = '画像の内側で点を指定してください。';
          alignmentMessage.hidden = false;
        } });
      let instructions = '現在地図・古地図を選んでください。';
      if (current && !historic) instructions = '現在地図を表示中。重ねるには古地図を選んでください。';
      if (historic && !current) instructions = '古地図を表示中。重ねるには現在地図を選んでください。';
      if (current && historic) {
        instructions = alignment.ok ? '現在地図と古地図を重ねて表示中。' : '対応点を2組指定すると、地図を重ねられます。';
        if (!alignment.ok && !singleImage) instructions += ' 現在地図を表示中。';
        if (singleImage) instructions = '古地図を単独表示中。';
        if (alignmentDraft && !candidate.ok && alignment.ok) instructions = '保存済みの位置合わせを表示中。';
      }
      if (placing) instructions = '現在地図上でピンの位置を指定してください。';
      if (activeSlot) instructions = `${activeSlot.label}を指定してください。`;
      if (!placing && !activeSlot && map.currentImageId !== savedMap.currentImageId && savedPins.length) {
        instructions += ' 保存すると別の地図セットが作られます。';
      }
      previewStatus.textContent = instructions;
      const complete = slots.every(slot => pairSettings[slot.index]?.[slot.key]);
      alignmentMessage.hidden = !(alignmentDraft && complete && !candidate.ok);
      if (!alignmentMessage.hidden) alignmentMessage.textContent = candidate.reason;
      startAlignment.hidden = !current || !historic || Boolean(alignmentDraft);
      startAlignment.disabled = Boolean(pinEdit || loads.size);
      alignActions.hidden = !alignmentDraft;
      pointButtons.forEach((item, index) => {
        const slot = slots[index];
        item.setAttribute('aria-pressed', activeSlot === slot);
        item.textContent = slot.label + (pairSettings[slot.index]?.[slot.key] ? ' ✓' : '');
      });
      historicOnly.hidden = !current || !historic || Boolean(pointKey);
      historicOnly.textContent = singleImage ? '現在地図へ戻る' : '古地図を単独表示';
      opacity.disabled = !alignment.ok || Boolean(pointKey || singleImage);
      opacity.value = map.opacityPercent;
      opacityValue.textContent = `${map.opacityPercent}%`;
      for (const [key, controls] of Object.entries(files)) {
        const image = images()[key];
        controls.status.textContent = loads.has(key) ? '読み込み中…' : image
          ? `${image.fileName}（${image.width} × ${image.height} px）` : '未選択';
        controls.input.disabled = Boolean(pinEdit) || (key === 'current' && Boolean(picker) &&
          (savedPins.length > 0 || (picker.discovery && Boolean(savedMap.currentImageId))));
      }
      addPin.disabled = !savedMap.currentImageId || map.currentImageId !== savedMap.currentImageId ||
        Boolean(pinEdit || alignmentDraft || loads.size);
      updateActions();
    }

    function selectPin(id, focus = true) {
      if (pinEdit) return;
      selectedPinId = id;
      renderPins();
      renderMap();
      if (focus) pinDetail.querySelector('h3')?.focus();
    }

    function renderPins() {
      const pins = displayPins();
      pinList.replaceChildren(...pins.map(pin => {
        const item = button(`${pinSymbols[pin.kind]} ${pinLabels[pin.kind]}　${pin.name}`, () => selectPin(pin.id));
        item.setAttribute('aria-pressed', pin.id === selectedPinId);
        item.disabled = Boolean(pinEdit);
        return element('li', {}, item);
      }));
      pinEmpty.hidden = pins.length > 0;
      pinEmpty.textContent = savedMap.currentImageId && map.currentImageId === savedMap.currentImageId
        ? 'ピンがまだありません。' : '現在地図を保存するとピンを追加できます。';
      pinDetail.replaceChildren();
      const pin = pins.find(item => item.id === selectedPinId);
      if (!pin || pinEdit) return;
      const discoveries = snapshot.discoveries.filter(item => item.pinId === pin.id);
      const actions = element('div', { className: 'actions' });
      const edit = button('ピンを編集', () => {
        pinEdit = { original: pin, value: { ...pin } };
        openPinForm();
        document.getElementById('map-pin-name')?.focus();
      });
      const remove = button('ピンを削除', () => {
        pinEdit = { original: pin, remove: true };
        openPinForm();
        save.focus();
      });
      edit.disabled = remove.disabled = Boolean(alignmentDraft || loads.size);
      if (picker) {
        const choose = button('このピンを選択', () => {
          void router.navigate(back, { context: { ...picker.returnContext, pinId: pin.id } });
        }, true);
        actions.append(choose);
      }
      actions.append(edit, remove);
      pinDetail.append(
        element('h3', { tabindex: '-1' }, pin.name),
        element('p', { className: 'muted' }, pinLabels[pin.kind]),
        element('p', { className: 'map-note' }, pin.note || 'メモなし'),
        element('h4', {}, '発見'),
        discoveries.length ? element('ul', { className: 'map-discoveries' }, ...discoveries.map(item =>
          element('li', {}, element('time', { datetime: item.recordedAt, className: 'muted' },
            dateFormat.format(new Date(item.recordedAt))), element('p', { className: 'map-note' }, item.body))))
          : element('p', { className: 'muted' }, '発見の記録はまだありません。'),
        actions);
    }

    function beginPlacement() {
      placing = true;
      singleImage = null;
      renderMap();
      view.focus();
    }

    function openPinForm() {
      error.hidden = true;
      savedMessage.textContent = '';
      const cancel = button('ピンの変更を取り消す', () => {
        closePinForm();
        render();
        (pinDetail.querySelector('h3') ?? addPin).focus();
      });
      if (pinEdit.remove) {
        pinForm.replaceChildren(element('p', {}, `「${pinEdit.original.name}」の削除を保存しますか？`), cancel);
      } else {
        const pinName = field({ id: 'map-pin-name', label: 'ピンの名前', required: true, value: pinEdit.value.name });
        const kind = element('select', { id: 'map-pin-kind' }, ...pinKinds.map(key =>
          element('option', { value: key }, pinLabels[key])));
        kind.value = pinEdit.value.kind;
        const note = element('textarea', { id: 'map-pin-note', rows: '3' });
        note.value = pinEdit.value.note;
        const move = button('地図上で位置を指定', beginPlacement);
        const setPinInput = (key, value) => {
          pinEdit.value[key] = value;
          error.hidden = true;
          updateActions();
        };
        pinName.input.addEventListener('input', () => { pinName.setError(null); setPinInput('name', pinName.input.value); });
        kind.addEventListener('change', () => setPinInput('kind', kind.value));
        note.addEventListener('input', () => setPinInput('note', note.value));
        pinEdit.nameField = pinName;
        pinForm.replaceChildren(element('h3', {}, pinEdit.original ? 'ピンを編集' : '新しいピン'),
          pinName.node, element('div', { className: 'field' }, element('label', { for: kind.id }, '種別'), kind),
          element('div', { className: 'field' }, element('label', { for: note.id }, 'メモ'), note),
          element('div', { className: 'actions' }, move, cancel));
      }
      render();
    }

    function closePinForm() {
      pinEdit = null;
      placing = false;
      pinForm.replaceChildren();
      error.hidden = true;
    }

    function isDirty() {
      return !equal(map, savedMap) || (alignmentDraft && !equal(alignmentDraft, map.controlPointPairs)) ||
        Boolean(pinEdit && (pinEdit.remove || !equal(pinEdit.value, pinEdit.original)));
    }

    function updateActions() {
      save.textContent = picker?.discovery && pinEdit && !pinEdit.original ? 'ピンと発見を保存' : '保存';
      save.disabled = Boolean(pending || loads.size || !isDirty());
      folder.disabled = Boolean(pending);
      if (!pending && observedRevision > revision) changed.hidden = false;
    }

    function render() {
      renderMap();
      renderPins();
    }

    function discard() {
      for (const key of [...loads.keys()]) loads.delete(key);
      for (const id of [map.currentImageId, map.historicImageId]) {
        if (id !== savedMap.currentImageId && id !== savedMap.historicImageId) imageRecords.delete(id);
      }
      map = structuredClone(savedMap);
      alignmentDraft = null;
      activeSlot = null;
      singleImage = null;
      closePinForm();
      name.input.value = map.name;
      name.setError(null);
      for (const controls of Object.values(files)) {
        controls.failure.hidden = true;
        controls.input.removeAttribute('aria-invalid');
      }
      render();
    }

    async function commit() {
      await Promise.all(loads.values());
      if (signal.aborted) return false;
      if (!isDirty()) return true;
      error.hidden = true;
      const mapName = validateValue('name', map.name);
      if (!mapName.ok) {
        name.setError(mapName.reason);
        return false;
      }
      if (alignmentDraft) {
        const result = computeAlignment(alignmentDraft, images());
        if (!result.ok) return fail(result.reason);
      }
      let pin;
      if (pinEdit && !pinEdit.remove) {
        const validatedName = validateValue('name', pinEdit.value.name);
        if (!validatedName.ok) {
          pinEdit.nameField.setError(validatedName.reason);
          return false;
        }
        if (pinEdit.value.x === null || pinEdit.value.y === null) return fail('現在地図上でピンの位置を指定してください。');
        pin = { ...pinEdit.value, name: validatedName.value, note: validateValue('note', pinEdit.value.note).value, updatedAt: now() };
      }
      const editedMap = { ...map, name: mapName.value, controlPointPairs: alignmentDraft ?? map.controlPointPairs };
      const newImages = Object.values(images()).filter(image => image && image.id !== savedMap.currentImageId && image.id !== savedMap.historicImageId);
      const discovery = pin && !pinEdit.original && picker?.discovery ? picker.returnContext.discoveryDraft : null;
      try {
        const result = await saveMapEdits(repository, { planId: plan?.id, base: savedMap, map: editedMap, images: newImages,
          originalPin: pinEdit?.original, pin, removePin: pinEdit?.remove, discovery });
        if (discovery) {
          discovery.saved = true;
          savedDiscoveryPin = pin.id;
        }
        if (result.previousRevision > revision) changed.hidden = false;
        revision = result.previousRevision + 1;
        if (result.map.id !== savedMap.id) savedPins = [];
        if (pinEdit?.remove) savedPins = savedPins.filter(item => item.id !== pinEdit.original.id);
        if (pin) {
          savedPins = savedPins.some(item => item.id === pin.id)
            ? savedPins.map(item => item.id === pin.id ? pin : item) : [...savedPins, pin];
          selectedPinId = pin.id;
        }
        savedMap = result.map;
        discard();
        setMapTitle();
        setStorageStatus(true);
        savedMessage.textContent = '保存済み';
        return true;
      } catch (failure) {
        return fail(failure instanceof MapEditError || failure instanceof DiscoveryError ? failure.message
          : '地図を保存できませんでした。入力はこの画面に残っています。');
      }
    }

    function fail(reason) {
      error.textContent = reason;
      error.hidden = false;
      return false;
    }

    function saveEdits() {
      if (pending) return pending;
      pending = commit().finally(() => {
        pending = null;
        updateActions();
        outlet.querySelector('[aria-invalid="true"]')?.focus();
      });
      updateActions();
      return pending;
    }

    name.input.addEventListener('input', () => {
      map.name = name.input.value;
      name.setError(null);
      savedMessage.textContent = '';
      updateActions();
    });
    opacity.addEventListener('input', () => {
      map.opacityPercent = Number(opacity.value);
      savedMessage.textContent = '';
      renderMap();
    });
    const unsubscribe = repository.subscribe(next => {
      observedRevision = Math.max(observedRevision, next);
      updateActions();
    });
    signal.addEventListener('abort', unsubscribe, { once: true });
    setEditor({ isDirty, isSaving: () => Boolean(pending), save: saveEdits, discard });
    render();
  },
};
