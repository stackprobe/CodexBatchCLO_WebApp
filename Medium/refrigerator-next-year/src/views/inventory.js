import { defaultLocation, formatQuantity, units } from '../domain/validation.js';

export function renderInventory(root, ingredients) {
  root.innerHTML = `
    <div class="page-heading">
      <div><h1 tabindex="-1">冷蔵庫</h1><p>家にある食材の残量と置き場所を確認できます。</p></div>
      <a class="button primary" href="#/inventory/new">食材を追加</a>
    </div>
    <section class="panel inventory-panel" aria-labelledby="inventory-title">
      <h2 id="inventory-title">食材一覧</h2>
    </section>`;

  const panel = root.querySelector('.inventory-panel');
  if (!ingredients.length) {
    const empty = document.createElement('p');
    empty.textContent = '食材はまだありません。「食材を追加」から登録できます。';
    panel.append(empty);
    return;
  }

  const list = document.createElement('ul');
  list.className = 'inventory-list';
  for (const ingredient of ingredients) {
    const row = document.createElement('li');
    row.className = 'inventory-row';
    const details = document.createElement('div');
    const name = document.createElement('h3');
    name.textContent = ingredient.name;
    const location = document.createElement('p');
    location.textContent = ingredient.location;
    details.append(name, location);

    const stock = document.createElement('div');
    stock.className = 'stock';
    const amount = document.createElement('strong');
    amount.textContent = formatQuantity(ingredient.quantity100, ingredient.unit);
    stock.append(amount);
    if (ingredient.quantity100 === 0) {
      const empty = document.createElement('span');
      empty.className = 'stock-empty';
      empty.textContent = '在庫なし';
      stock.append(empty);
    }

    const edit = document.createElement('a');
    edit.className = 'button secondary';
    edit.href = '#/inventory/' + encodeURIComponent(ingredient.id) + '/edit';
    edit.textContent = '編集';
    edit.setAttribute('aria-label', ingredient.name + '（' + ingredient.location + '、' + amount.textContent + '）を編集');
    row.append(details, stock, edit);
    list.append(row);
  }
  panel.append(list);
}

export function renderIngredientForm(root, { ingredient, writable, onSave, onDelete, onError }) {
  root.innerHTML = `
    <a class="back-link" href="#/inventory">← 冷蔵庫に戻る</a>
    <div class="page-heading"><h1 tabindex="-1"></h1></div>
    <form class="panel ingredient-form" novalidate>
      <p class="form-error" id="ingredient-error" role="alert" tabindex="-1" hidden></p>
      <fieldset>
        <legend class="visually-hidden">食材の情報</legend>
        <div class="field">
          <label for="name">食材名</label>
          <input id="name" name="name" type="text" aria-describedby="name-error" required>
          <span class="field-error" id="name-error" hidden></span>
        </div>
        <div class="amount-fields">
          <div class="field">
            <label for="quantity">概算残量</label>
            <input id="quantity" name="quantity" type="text" inputmode="decimal" aria-describedby="quantity-error" required>
            <span class="field-error" id="quantity-error" hidden></span>
          </div>
          <div class="field">
            <label for="unit">単位</label>
            <select id="unit" name="unit" aria-describedby="unit-error"></select>
            <span class="field-error" id="unit-error" hidden></span>
          </div>
        </div>
        <div class="field">
          <label for="location">置き場所</label>
          <input id="location" name="location" type="text" aria-describedby="location-error" required>
          <span class="field-error" id="location-error" hidden></span>
        </div>
        <div class="form-actions">
          <button class="button primary" type="submit">保存</button>
          <button class="button danger" type="button" data-delete hidden>食材を削除</button>
        </div>
      </fieldset>
    </form>`;

  root.querySelector('h1').textContent = ingredient ? '食材を編集' : '食材を追加';
  const form = root.querySelector('form');
  const fieldset = form.querySelector('fieldset');
  const formError = form.querySelector('#ingredient-error');
  const deleteButton = form.querySelector('[data-delete]');
  const saveButton = form.querySelector('[type="submit"]');
  const fields = {
    name: form.elements.namedItem('name'),
    quantity: form.elements.namedItem('quantity'),
    unit: form.elements.namedItem('unit'),
    location: form.elements.namedItem('location'),
  };
  for (const unit of units) fields.unit.add(new Option(unit, unit));
  fields.name.value = ingredient?.name ?? '';
  fields.quantity.value = ingredient ? formatQuantity(ingredient.quantity100) : '';
  fields.unit.value = ingredient?.unit ?? 'g';
  fields.location.value = ingredient?.location ?? defaultLocation;
  deleteButton.hidden = !ingredient;
  fieldset.disabled = !writable;

  function showFieldError(field, message = '') {
    const input = fields[field];
    const error = form.querySelector('#' + field + '-error');
    error.hidden = !message;
    error.textContent = message;
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  for (const field of Object.keys(fields)) {
    fields[field].addEventListener('input', () => showFieldError(field));
  }

  async function perform(action) {
    if (fieldset.disabled) return;
    formError.hidden = true;
    formError.textContent = '';
    for (const field of Object.keys(fields)) showFieldError(field);
    fieldset.disabled = true;
    form.setAttribute('aria-busy', 'true');
    const previousFocus = document.activeElement;
    let focusTarget;
    try {
      await action();
    } catch (error) {
      const invalid = Object.entries(error.errors ?? {});
      if (invalid.length) {
        for (const [field, message] of invalid) showFieldError(field, message);
        focusTarget = fields[invalid[0][0]];
      } else {
        formError.hidden = false;
        formError.textContent = onError(error);
        focusTarget = formError;
      }
    } finally {
      fieldset.disabled = !writable;
      form.removeAttribute('aria-busy');
      if (form.isConnected) (focusTarget ?? (form.contains(previousFocus) ? previousFocus : saveButton)).focus();
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const input = Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value]));
    void perform(() => onSave(ingredient?.id ?? null, input));
  });

  deleteButton.addEventListener('click', () => {
    if (confirm('「' + ingredient.name + '」を冷蔵庫から削除しますか？')) {
      void perform(() => onDelete(ingredient.id));
    }
  });
}
