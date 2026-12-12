export function element(tag, properties = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(properties)) {
    if (value == null) continue;
    if (name === 'className') node.className = value;
    else if (name === 'text') node.textContent = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.filter(child => child != null));
  return node;
}

export function field({ id, label, value = '', required = false, inputMode }) {
  const input = element('input', {
    id, name: id, type: 'text', inputmode: inputMode, required: required ? '' : null,
    'aria-describedby': `${id}-error`,
  });
  input.value = value;
  const error = element('p', { id: `${id}-error`, className: 'field-error', hidden: '', 'aria-live': 'polite' });
  return {
    node: element('div', { className: 'field' },
      element('label', { for: id }, label,
        required ? element('span', { className: 'required-label', 'aria-hidden': 'true' }, '必須') : null),
      input, error),
    input,
    setError(reason) {
      error.textContent = reason ?? '';
      error.hidden = !reason;
      if (reason) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    },
  };
}

export function createDraft(initialValue, { save, restore }) {
  let saved = structuredClone(initialValue);
  let current = structuredClone(initialValue);
  let pending;
  return {
    get value() { return current; },
    set value(value) { current = value; },
    isDirty: () => JSON.stringify(saved) !== JSON.stringify(current),
    isSaving: () => Boolean(pending),
    save() {
      if (pending) return pending;
      const submitted = current;
      pending = Promise.resolve().then(() => save(structuredClone(submitted))).then(value => {
        if (value === false) return false;
        saved = structuredClone(value);
        if (current === submitted) {
          current = structuredClone(saved);
          restore(current);
        }
        return true;
      }).finally(() => { pending = null; });
      return pending;
    },
    discard() {
      current = structuredClone(saved);
      restore(current);
    },
  };
}

export function confirmLeave() {
  return new Promise(resolve => {
    const dialog = element('dialog', { className: 'leave-dialog', 'aria-labelledby': 'leave-title' });
    const actions = element('form', { method: 'dialog', className: 'actions dialog-actions' },
      element('button', { value: 'continue', className: 'button', autofocus: '' }, '編集を続ける'),
      element('button', { value: 'discard', className: 'button button-outline' }, '破棄'),
      element('button', { value: 'save', className: 'button button-primary' }, '保存'),
    );
    dialog.append(
      element('h2', { id: 'leave-title' }, '未保存の変更があります'),
      element('p', {}, '画面を移動する前に、変更の扱いを選んでください。'),
      actions,
    );
    dialog.addEventListener('close', () => {
      const choice = dialog.returnValue || 'continue';
      dialog.remove();
      resolve(choice);
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
}
