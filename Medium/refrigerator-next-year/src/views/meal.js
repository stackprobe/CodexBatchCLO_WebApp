import { RevisionConflictError } from '../db.js';
import { formatQuantity } from '../domain/validation.js';
import { checkMeal, getMealDraft } from '../features/meal.js';

export function renderMeal(root, { session, ingredients, onDraft, onAction, onError, readLatestIngredients }) {
  const menu = session.confirmedMenu;
  const plannedIds = new Set(menu.plannedUsage.map(row => row.ingredientId));
  const stock = new Map(ingredients.map(item => [item.id, item]));
  const draft = getMealDraft(session);
  root.innerHTML = `
    <div class="page-heading cards-heading">
      <div><p class="session-stage">食後の記録</p><h1 tabindex="-1">食後の記録をつける</h1></div>
      <a class="button secondary" href="#/">ホームに戻る</a>
    </div>
    <div class="cards-layout">
      <aside class="panel cards-panel">
        <h2>確定献立</h2><p data-menu-name></p><p data-menu-details></p>
        <h3>予定使用量</h3><ul class="menu-list" data-planned></ul>
      </aside>
      <form class="panel cards-form" novalidate>
        <p class="notice error" role="alert" tabindex="-1" data-meal-error hidden></p>
        <fieldset>
          <legend class="visually-hidden">実際に作った料理と使用量</legend>
          <div class="field">
            <label for="actual-dish">実際の料理名（必須）</label>
            <input id="actual-dish" required aria-describedby="actual-dish-error">
            <p id="actual-dish-error" class="field-error" aria-live="polite"></p>
          </div>
          <div class="field">
            <label for="meal-note">ひとことメモ（任意）</label>
            <textarea id="meal-note" rows="3" aria-describedby="meal-note-error"></textarea>
            <p id="meal-note-error" class="field-error" aria-live="polite"></p>
          </div>
          <h2>実際の使用量</h2>
          <p>使わなかった予定食材には 0 を入力してください。</p>
          <div class="cards-form" data-usage></div>
          <div class="field" data-extra>
            <label for="extra-ingredient">予定外の食材</label>
            <select id="extra-ingredient"></select>
            <div class="form-actions"><button type="button" class="button secondary" data-add>使用量の行を追加</button></div>
          </div>
          <div class="form-actions">
            <button type="submit" class="button secondary">使用量と残量を確認</button>
            <button type="button" class="button danger" data-cancel>会を取り消す</button>
          </div>
          <section class="panel cards-panel" data-review hidden>
            <h2 tabindex="-1">差し引きの確認</h2>
            <ul class="menu-list"></ul>
            <button type="button" class="button primary" data-finalize>食後の記録を確定する</button>
          </section>
        </fieldset>
      </form>
    </div>`;

  const find = selector => root.querySelector(selector);
  const fields = find('fieldset');
  const usage = find('[data-usage]');
  const extra = find('#extra-ingredient');
  const add = find('[data-add]');
  const dish = find('#actual-dish');
  const note = find('#meal-note');
  const review = find('[data-review]');
  const finalize = find('[data-finalize]');
  const actionError = find('[data-meal-error]');
  const amounts = new Map();
  let nextRow = 0;
  let validationIngredients = ingredients;

  find('[data-menu-name]').textContent = menu.name;
  find('[data-menu-details]').textContent = menu.minutes + '分 ／ ' + menu.equipment;
  for (const row of menu.plannedUsage) {
    const item = document.createElement('li');
    item.textContent = row.name + ' ' + formatQuantity(row.quantity100, row.unit);
    find('[data-planned]').append(item);
  }
  dish.value = draft.actualDishName;
  note.value = draft.note;
  for (const row of draft.usage) addUsageRow(row.ingredientId, row.quantity);
  updateExtraOptions();
  updateValidation();

  function readDraft() {
    return {
      actualDishName: dish.value,
      note: note.value,
      usage: [...amounts].map(([ingredientId, field]) => ({ ingredientId, quantity: field.input.value })),
    };
  }

  function setFieldError(input, detail, reason) {
    detail.textContent = reason ?? '';
    if (reason) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function updateValidation() {
    const result = checkMeal(readDraft(), validationIngredients, menu);
    const currentStock = new Map(validationIngredients.map(item => [item.id, item]));
    setFieldError(dish, find('#actual-dish-error'), result.dish.error);
    setFieldError(note, find('#meal-note-error'), result.note.error);
    for (const row of result.rows) {
      const { input, detail, balance } = amounts.get(row.ingredientId);
      const current = currentStock.get(row.ingredientId);
      balance.textContent = current ? '現在の残量 ' + formatQuantity(current.quantity100, current.unit) : '';
      setFieldError(input, detail, row.error);
    }
    return result.rows;
  }

  function saveInput() {
    review.hidden = true;
    actionError.hidden = true;
    updateValidation();
    onDraft(readDraft());
  }

  function updateExtraOptions() {
    const options = ingredients.filter(item => !amounts.has(item.id));
    extra.replaceChildren(new Option('食材を選ぶ', ''));
    for (const item of options) {
      extra.add(new Option(item.name + '（' + item.location + '・' + formatQuantity(item.quantity100, item.unit) + '）', item.id));
    }
    find('[data-extra]').hidden = !options.length;
    add.disabled = true;
  }

  function addUsageRow(ingredientId, quantity) {
    const item = stock.get(ingredientId);
    const plan = menu.plannedUsage.find(row => row.ingredientId === ingredientId);
    const line = document.createElement('div');
    line.className = 'field menu-amount';
    const input = document.createElement('input');
    input.id = 'meal-usage-' + nextRow++;
    input.inputMode = 'decimal';
    input.value = quantity;
    const label = document.createElement('label');
    label.htmlFor = input.id;
    const unit = item?.unit ?? plan?.unit;
    label.textContent = (item?.name ?? plan?.name ?? '予定外の食材') +
      (item ? '（' + item.location + '）' : '') + 'の使用量' + (unit ? '（' + unit + '）' : '');
    const detail = document.createElement('p');
    detail.className = 'field-error';
    detail.id = input.id + '-error';
    detail.setAttribute('aria-live', 'polite');
    const balance = document.createElement('p');
    balance.id = input.id + '-balance';
    input.setAttribute('aria-describedby', balance.id + ' ' + detail.id);
    input.addEventListener('input', saveInput);
    line.append(label, balance, input, detail);
    if (!plannedIds.has(ingredientId)) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'button secondary';
      remove.textContent = 'この行を外す';
      remove.setAttribute('aria-label', (item?.name ?? '予定外の食材') + 'の行を外す');
      remove.addEventListener('click', () => {
        amounts.delete(ingredientId);
        line.remove();
        updateExtraOptions();
        saveInput();
        extra.focus();
      });
      line.append(remove);
    }
    usage.append(line);
    amounts.set(ingredientId, { input, detail, balance });
    return input;
  }

  extra.addEventListener('change', () => { add.disabled = !extra.value; });
  add.addEventListener('click', () => {
    const id = extra.value;
    if (!stock.has(id) || amounts.has(id)) return;
    const input = addUsageRow(id, '');
    updateExtraOptions();
    saveInput();
    input.focus();
  });
  dish.addEventListener('input', saveInput);
  note.addEventListener('input', saveInput);
  find('form').addEventListener('submit', event => {
    event.preventDefault();
    if (fields.disabled) return;
    const rows = updateValidation();
    const invalid = fields.querySelector('[aria-invalid="true"]');
    if (invalid) {
      invalid.focus();
      return;
    }
    const list = review.querySelector('ul');
    list.replaceChildren();
    for (const row of rows) {
      const item = document.createElement('li');
      const location = stock.get(row.ingredientId)?.location;
      item.textContent = row.name + (location ? '（' + location + '）' : '') +
        ' ／ 使用 ' + formatQuantity(row.quantity100, row.unit) + ' ／ 残量 ' + formatQuantity(row.remaining100, row.unit);
      list.append(item);
    }
    actionError.hidden = true;
    review.hidden = false;
    review.querySelector('h2').focus();
  });

  async function perform(type) {
    if (fields.disabled) return;
    fields.disabled = true;
    finalize.disabled = true;
    actionError.hidden = true;
    try {
      await onAction({ type });
    } catch (error) {
      if (type === 'finalizeMeal' && error instanceof RevisionConflictError) {
        const latest = await readLatestIngredients().catch(() => null);
        if (latest) {
          validationIngredients = latest;
          updateValidation();
        }
        review.hidden = true;
      }
      fields.disabled = false;
      finalize.disabled = false;
      const field = amounts.get(error.field) ??
        (error.field === 'actualDishName' ? { input: dish, detail: find('#actual-dish-error') } : null) ??
        (error.field === 'note' ? { input: note, detail: find('#meal-note-error') } : null);
      if (field) {
        review.hidden = true;
        setFieldError(field.input, field.detail, error.message);
        field.input.focus();
      } else {
        actionError.textContent = onError(error);
        actionError.hidden = false;
        actionError.focus();
      }
    }
  }

  finalize.addEventListener('click', () => { if (!review.hidden) void perform('finalizeMeal'); });
  find('[data-cancel]').addEventListener('click', () => {
    if (confirm('夕食の会を取り消しますか？会を再開できなくなります。')) void perform('cancel');
  });
}
