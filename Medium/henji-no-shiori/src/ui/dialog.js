import { element } from './dom.js';

let dialogNumber = 0;

export function confirmAction({
  title, message, actionLabel = '確定する', trigger = document.activeElement,
}) {
  const dialog = element('dialog');
  const heading = element('h2', { text: title });
  const description = element('p', { className: 'plain-text', text: message });
  const actions = element('form', { className: 'dialog-actions' });
  const cancel = element('button', { text: 'キャンセル' });
  const confirm = element('button', { className: 'primary', text: actionLabel });

  heading.id = `confirm-title-${++dialogNumber}`;
  description.id = `confirm-description-${dialogNumber}`;
  dialog.setAttribute('aria-labelledby', heading.id);
  dialog.setAttribute('aria-describedby', description.id);
  actions.method = 'dialog';
  cancel.type = confirm.type = 'submit';
  cancel.value = 'cancel';
  cancel.autofocus = true;
  confirm.value = 'confirm';
  actions.append(cancel, confirm);
  dialog.append(heading, description, actions);

  return new Promise((resolve, reject) => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (trigger?.isConnected) trigger.focus();
      resolve(dialog.returnValue === 'confirm');
    }, { once: true });
    document.body.append(dialog);
    try {
      dialog.showModal();
    } catch (error) {
      dialog.remove();
      reject(error);
    }
  });
}
