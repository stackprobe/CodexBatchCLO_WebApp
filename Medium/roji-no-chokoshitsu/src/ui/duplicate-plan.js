import { duplicatePlan, PlanEditError } from '../data/plan-edits.js';
import { validateValue } from '../data/schema.js';
import { element, field } from './forms.js';
import { button } from './planning.js';

export function duplicatePlanButton({ repository, router, signal, setStorageStatus }, plan) {
  return button('計画を複製', () => {
    const name = field({ id: 'duplicate-name', label: '新しい計画名', required: true,
      value: `${plan.name.trim() || '散歩の計画'}（複製）` });
    const error = element('p', { className: 'message message-error', role: 'alert', hidden: '' });
    const cancel = button('キャンセル', () => dialog.close());
    const submit = element('button', { className: 'button button-primary', type: 'submit' }, '複製して編集');
    const form = element('form', { novalidate: '' }, name.node, error,
      element('div', { className: 'actions dialog-actions' }, cancel, submit));
    const dialog = element('dialog', { className: 'leave-dialog', 'aria-labelledby': 'duplicate-title' },
      element('h2', { id: 'duplicate-title' }, '計画を複製'), form);
    const remove = () => dialog.remove();
    signal.addEventListener('abort', remove, { once: true });
    dialog.addEventListener('close', () => {
      signal.removeEventListener('abort', remove);
      remove();
    }, { once: true });
    dialog.addEventListener('cancel', event => { if (submit.disabled) event.preventDefault(); });
    name.input.addEventListener('input', () => name.setError(null));
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const result = validateValue('name', name.input.value);
      if (!result.ok) {
        name.setError(result.reason);
        name.input.focus();
        return;
      }
      error.hidden = true;
      submit.disabled = cancel.disabled = name.input.disabled = true;
      try {
        const copied = await duplicatePlan(repository, plan.id, result.value);
        if (signal.aborted) return;
        setStorageStatus(true);
        dialog.close();
        await router.navigate({ screen: 'plan', id: copied.id });
      } catch (failure) {
        error.textContent = failure instanceof PlanEditError ? failure.message :
          '計画を複製できませんでした。保存設定や空き容量を確認して再試行してください。';
        error.hidden = false;
      } finally {
        submit.disabled = cancel.disabled = name.input.disabled = false;
      }
    });
    document.body.append(dialog);
    dialog.showModal();
    name.input.select();
  });
}
