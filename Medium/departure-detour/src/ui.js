import { ValidationError } from './model.js';

export function element(tag, { className, text, attributes } = {}, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  for (const [name, value] of Object.entries(attributes ?? {})) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

export function createField({ id, label, control }) {
  const error = element('p', { className: 'field-error', attributes: { id: `${id}-error`, role: 'alert' } });
  error.hidden = true;
  control.id = id;
  return {
    node: element('div', { className: 'field' },
      element('label', { text: label, attributes: { for: id } }), control, error),
    setError(message = '') {
      const describedBy = new Set(control.getAttribute('aria-describedby')?.split(/\s+/).filter(Boolean));
      if (message) {
        describedBy.add(error.id);
        control.setAttribute('aria-invalid', 'true');
      } else {
        describedBy.delete(error.id);
        control.removeAttribute('aria-invalid');
      }
      if (describedBy.size) control.setAttribute('aria-describedby', [...describedBy].join(' '));
      else control.removeAttribute('aria-describedby');
      error.hidden = !message;
      error.textContent = message;
    },
    focus: () => control.focus(),
  };
}

export function showFieldError(error, fields) {
  if (!(error instanceof ValidationError) || !Object.hasOwn(fields, error.field)) return false;
  const field = fields[error.field];
  field.setError(error.message);
  field.focus();
  return true;
}

export function singleFlight(button, action) {
  let pending = false;
  return async (...args) => {
    if (pending || button.disabled) return;
    pending = true;
    button.disabled = true;
    try {
      return await action(...args);
    } finally {
      pending = false;
      button.disabled = false;
    }
  };
}

export function formatMargin(seconds) {
  if (!Number.isFinite(seconds)) return '未確定';
  return `${seconds < 0 ? '超過' : '余り'}${formatDuration(Math.trunc(Math.abs(seconds)))}`;
}

export function formatDuration(seconds) {
  if (seconds == null) return '未確定';
  const absolute = Math.abs(seconds);
  const minutes = Math.floor(absolute / 60);
  const remainder = absolute % 60;
  return `${seconds < 0 ? '−' : ''}${minutes}分${remainder ? `${remainder}秒` : ''}`;
}

export function createConfirmation(dialog) {
  const titleNode = dialog.querySelector('#confirm-title');
  const messageNode = dialog.querySelector('#confirm-message');
  const accept = dialog.querySelector('#confirm-accept');
  const cancel = dialog.querySelector('#confirm-cancel');
  return ({ title, message, acceptLabel = '確定', cancelLabel = '取消' }) => {
    if (dialog.open) return Promise.resolve(false);
    dialog.returnValue = 'cancel';
    titleNode.textContent = title;
    messageNode.textContent = message;
    accept.textContent = acceptLabel;
    cancel.textContent = cancelLabel;
    dialog.showModal();
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'accept'), { once: true });
    });
  };
}
