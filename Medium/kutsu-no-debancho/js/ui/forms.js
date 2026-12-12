import { ValidationError } from '../domain/validation.js';

let nextErrorId = 0;

export function createFormManager(announce) {
  let active = null;

  function canLeave() {
    return !active || (!active.saving && (!active.dirty || window.confirm('入力中の変更を破棄しますか？')));
  }

  function beforeUnload(event) {
    if (!active?.dirty && !active?.saving) return;
    event.preventDefault();
    event.returnValue = '';
  }

  function close() {
    if (!active) return;
    const form = active.form;
    form.removeEventListener('input', active.markDirty);
    form.removeEventListener('change', active.markDirty);
    form.removeEventListener('submit', active.submit);
    window.removeEventListener('beforeunload', beforeUnload);
    active = null;
  }

  function bind(form, { onSave, onClose, returnFocus = document.activeElement, successMessage = '保存しました。' }) {
    close();
    const errors = [];
    let formError;
    function clearErrors() {
      formError?.remove();
      formError = null;
      for (const { input, message, describedBy, invalid } of errors.splice(0)) {
        if (describedBy === null) input.removeAttribute('aria-describedby');
        else input.setAttribute('aria-describedby', describedBy);
        if (invalid === null) input.removeAttribute('aria-invalid');
        else input.setAttribute('aria-invalid', invalid);
        message.remove();
      }
    }
    function showError(error, fallbackFocus) {
      const controls = error instanceof ValidationError && error.field
        ? [...form.elements].filter(element => element.name === error.field && !element.disabled) : [];
      if (!controls.length) {
        announce(error.message, true);
        if (form.closest('dialog')) {
          formError = document.createElement('p');
          formError.className = 'field-error';
          formError.setAttribute('role', 'alert');
          formError.textContent = error.message;
          form.firstElementChild.after(formError);
        }
        fallbackFocus?.focus();
        return;
      }
      const message = document.createElement('p');
      message.className = 'field-error';
      message.id = `field-error-${++nextErrorId}`;
      message.textContent = error.message;
      message.setAttribute('role', 'alert');
      const last = controls.at(-1);
      (last.closest('[data-field]') ?? last.closest('label') ?? last).after(message);
      for (const input of controls) {
        const describedBy = input.getAttribute('aria-describedby');
        errors.push({ input, message, describedBy, invalid: input.getAttribute('aria-invalid') });
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', [describedBy, message.id].filter(Boolean).join(' '));
      }
      controls[0].focus();
    }
    function finish(saved) {
      close();
      clearErrors();
      onClose(saved);
      if (!saved) announce('');
      const replacement = returnFocus?.id ? document.getElementById(returnFocus.id) : null;
      const target = returnFocus?.isConnected ? returnFocus : replacement ?? document.querySelector('main h1');
      target?.focus();
    }
    const session = {
      form,
      dirty: false,
      saving: false,
      markDirty() { session.dirty = true; },
      async submit(event) {
        event.preventDefault();
        if (session.saving) return;
        clearErrors();
        announce('');
        const data = new FormData(form, event.submitter);
        const submitters = [...form.elements].filter(element => ['submit', 'image'].includes(element.type) && !element.disabled);
        session.saving = true;
        form.setAttribute('aria-busy', 'true');
        announce('保存中です。');
        submitters.forEach(element => { element.disabled = true; });
        // Freeze edits during submission so success closes exactly the values that were saved.
        form.inert = true;
        let saved = false;
        let failure;
        try {
          await onSave(data);
          saved = true;
        } catch (error) {
          failure = error;
        } finally {
          session.saving = false;
          form.inert = false;
          form.removeAttribute('aria-busy');
          submitters.forEach(element => { element.disabled = false; });
        }
        if (saved) {
          finish(true);
          announce(successMessage);
        } else {
          announce('');
          showError(failure instanceof Error ? failure : new Error('保存できませんでした。'),
            event.submitter ?? submitters[0]);
        }
      },
    };
    active = session;
    form.addEventListener('input', session.markDirty);
    form.addEventListener('change', session.markDirty);
    form.addEventListener('submit', session.submit);
    window.addEventListener('beforeunload', beforeUnload);
    (form.querySelector('[autofocus]') ?? form.querySelector('input:not([type=hidden]), select, textarea, button'))?.focus();
    return {
      cancel() { if (active === session && canLeave()) finish(false); },
    };
  }

  return { bind, close, canLeave, get hasActiveForm() { return Boolean(active); } };
}
