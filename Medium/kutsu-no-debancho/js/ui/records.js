const photoUrls = new Map();

export function releasePhotoUrls() {
  for (const url of photoUrls.values()) URL.revokeObjectURL(url);
  photoUrls.clear();
}

export function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

export function action(label, handler, { id, primary = false } = {}) {
  const button = element('button', primary ? 'primary-button' : 'secondary-button', label);
  button.type = 'button';
  if (id) button.id = id;
  button.addEventListener('click', handler);
  return button;
}

export function input(name, type, value = '') {
  const control = element('input');
  control.type = type;
  control.name = name;
  control.value = value ?? '';
  return control;
}

export function select(name, options, value) {
  const control = element('select');
  control.name = name;
  for (const [id, label] of options) control.append(new Option(label, id));
  control.value = value ?? '';
  return control;
}

export function field(label, control) {
  const wrapper = element('label', 'record-field', element('span', null, label), control);
  wrapper.dataset.field = '';
  return wrapper;
}

export function textarea(name, value = '') {
  const control = element('textarea');
  control.name = name;
  control.value = value;
  control.rows = 3;
  return control;
}

export function shoePhoto(snapshot, shoe) {
  return recordPhoto(snapshot, shoe.photoId, `${shoe.name}の写真`);
}

export function recordPhoto(snapshot, photoId, description) {
  const img = element('img', 'shoe-photo');
  const placeholder = './assets/shoe-placeholder.svg';
  const photo = snapshot.photos.find(record => record.id === photoId);
  img.alt = photo ? description : '';
  img.width = 320;
  img.height = 200;
  img.loading = 'lazy';
  if (photo) {
    if (!photoUrls.has(photo.id)) photoUrls.set(photo.id, URL.createObjectURL(photo.blob));
    img.src = photoUrls.get(photo.id);
    img.addEventListener('error', () => {
      img.src = placeholder;
      img.alt = '写真を表示できません';
    }, { once: true });
  } else {
    img.src = placeholder;
  }
  return img;
}

export function stateLabel(state, label) {
  const chip = element('span', 'state-label', label);
  chip.dataset.state = state;
  return chip;
}

export function openEditor(context, title, fields, onSave, {
  submitLabel = '保存', returnFocus = document.activeElement, successMessage,
} = {}) {
  const heading = element('h2', null, title);
  heading.id = 'record-editor-title';
  const dialog = element('dialog', 'record-dialog');
  dialog.setAttribute('aria-labelledby', heading.id);
  const form = element('form', 'record-form', heading, ...fields);
  form.noValidate = true;
  const save = element('button', 'primary-button', submitLabel);
  save.type = 'submit';
  const cancel = action('キャンセル', () => session.cancel());
  form.append(element('div', 'record-actions', save, cancel));
  dialog.append(form);
  document.querySelector('#screen-content').append(dialog);
  dialog.showModal();
  const session = context.forms.bind(form, {
    onSave,
    onClose() { dialog.remove(); },
    returnFocus,
    successMessage,
  });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    session.cancel();
  });
  return save;
}

export function recordChange(store, record) {
  return { store, id: record.id, record };
}

export function saveChanges(context, changes, validate, related = []) {
  return context.save({
    changes,
    validate,
    expected: context.expectRecords([...changes, ...related]),
  });
}

export async function performChange(context, button, operation) {
  button.disabled = true;
  try {
    await operation();
  } catch (error) {
    context.announce(error.message, true);
  } finally {
    button.disabled = false;
    const target = button.isConnected ? button : document.getElementById(button.id);
    (target ?? document.querySelector('#screen-heading')).focus();
  }
}
