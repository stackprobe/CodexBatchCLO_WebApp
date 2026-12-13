import { buildChoices, plannedRows } from '../domain/menu.js';
import { formatQuantity, parseQuantity } from '../domain/validation.js';
import { describeCard } from './cards.js';

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function appendList(panel, title, items) {
  panel.append(element('h3', title));
  if (!items.length) {
    panel.append(element('p', 'なし'));
    return;
  }
  const list = element('ul', '', 'menu-list');
  for (const item of items) list.append(element('li', item));
  panel.append(list);
}

function actionButton(label, className, handler) {
  const button = element('button', label, 'button ' + className);
  button.type = 'button';
  button.addEventListener('click', handler);
  return button;
}

function menuFrame(root, stage, title, message) {
  root.innerHTML = `
    <div class="page-heading cards-heading">
      <div><p class="session-stage"></p><h1 tabindex="-1"></h1></div>
      <a class="button secondary" href="#/">ホームに戻る</a>
    </div>
    <p class="notice error" role="alert" tabindex="-1" data-menu-error hidden></p>
    <fieldset class="menu-fields"><legend class="visually-hidden"></legend></fieldset>`;
  root.querySelector('.session-stage').textContent = stage;
  root.querySelector('h1').textContent = title;
  const fields = root.querySelector('fieldset');
  fields.querySelector('legend').textContent = title;
  if (message) {
    const note = element('section', '', 'panel cards-panel');
    note.append(element('h2', '伝言の手札'), element('p', message.note));
    fields.append(note);
  }
  return fields;
}

// 同名の食材を置き場所と在庫量で区別する。
function stockLabel(item) {
  return item.name + '（' + item.location + '・在庫 ' + formatQuantity(item.quantity100, item.unit) + '）';
}

function renderChoicePanels(candidates, ingredients, session, cardLabel, perform) {
  const grid = element('div', '', 'menu-choices');
  for (const option of buildChoices(candidates, ingredients, session.cards)) {
    const panel = element('section', '', 'panel cards-panel menu-option');
    const title = option.labels.join('・');
    panel.append(element('h2', title));
    appendList(panel, 'どの候補でも使う手札', option.commonCards.map(cardLabel));
    appendList(panel, '候補によって使う手札', option.variableCards.map(cardLabel));
    appendList(panel, '使わずに残る食材', option.remaining.unused.map(({ item, quantity100, excluded }) =>
      item.name + '（' + item.location + '） ' + formatQuantity(quantity100, item.unit) + (excluded ? ' ／ 使わない指定' : '')));
    appendList(panel, '使ったあとも残る見込み', option.remaining.leftover.map(({ item, quantity100 }) =>
      item.name + '（' + item.location + '） ' + formatQuantity(quantity100, item.unit)));
    appendList(panel, '候補によって残量が変わる食材', option.remaining.variable.map(({ item, quantity100 }) =>
      item.name + '（' + item.location + '） ' + formatQuantity(quantity100, item.unit) +
      '〜' + formatQuantity(item.quantity100, item.unit)));
    const select = actionButton('この選択肢に進む', 'primary', () => void perform({ type: 'choose', key: option.key }));
    select.setAttribute('aria-label', '「' + title + '」に進む');
    panel.append(select);
    grid.append(panel);
  }
  return grid;
}

function renderConfirmation(fields, candidate, ingredients, session, cardLabel, onDraft, perform, amounts) {
  const panel = element('section', '', 'panel cards-panel');
  const form = element('form', '', 'menu-form');
  panel.append(element('h2', candidate.name), element('p', candidate.template.minutes + '分 ／ ' + candidate.template.equipment));
  appendList(panel, '使う手札', candidate.usedCards.map(cardLabel));
  panel.append(element('p', '水と基本調味料は共通材料です。'));
  const list = element('div', '', 'menu-amounts');
  for (const [index, row] of plannedRows(candidate, ingredients, session.plannedUsage).entries()) {
    const { ingredient } = row;
    const line = element('div', '', 'field menu-amount');
    const input = element('input');
    input.id = 'planned-amount-' + index;
    input.inputMode = 'decimal';
    input.value = row.input;
    const label = element('label', stockLabel(ingredient) + 'の予定使用量（' + ingredient.unit + '）');
    label.htmlFor = input.id;
    const remaining = element('p');
    const detail = element('p', '', 'field-error');
    detail.id = input.id + '-error';
    detail.setAttribute('aria-live', 'polite');
    remaining.id = input.id + '-remaining';
    input.setAttribute('aria-describedby', remaining.id + ' ' + detail.id);
    const showAmount = error => {
      const result = parseQuantity(input.value, { minimum100: 1, maximum100: ingredient.quantity100, unit: ingredient.unit });
      remaining.textContent = result.error ? '予定残量を計算するには使用量を修正してください。'
        : '予定残量 ' + formatQuantity(ingredient.quantity100 - result.value, ingredient.unit);
      const reason = error ?? result.error;
      detail.textContent = reason ?? '';
      if (reason) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
      return !reason;
    };
    input.addEventListener('input', () => {
      showAmount();
      onDraft(Object.fromEntries([...amounts].map(([id, field]) => [id, field.input.value])));
    });
    amounts.set(ingredient.id, { input, showAmount });
    showAmount();
    line.append(label, input, remaining, detail);
    list.append(line);
  }
  const submit = element('button', '献立を確定する', 'button primary');
  submit.type = 'submit';
  form.append(element('h3', '予定使用量と残量'), list, submit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const invalid = [...amounts.values()].filter(field => !field.showAmount());
    if (invalid.length) invalid[0].input.focus();
    else void perform({ type: 'confirm' });
  });
  panel.append(form);
  fields.append(panel);
}

export function renderMenu(root, { session, ingredients, candidates, message, onDraft, onAction, onError }) {
  const candidate = candidates.length === 1 ? candidates[0] : null;
  const fields = menuFrame(root, '献立決め', candidate ? '献立を確認する' : '今夜の献立を選ぶ', message);
  const actionError = root.querySelector('[data-menu-error]');
  const amounts = new Map();
  const byId = new Map(ingredients.map(item => [item.id, item]));
  const summary = element('p', '主役 ／ ' + stockLabel(byId.get(session.heroIngredientId)));
  root.querySelector('.page-heading h1').after(summary);
  const cardLabel = card => describeCard(card, byId) + ' ／ ' +
    (session.participants.find(person => person.id === card.participantId)?.name ?? '');

  async function perform(action) {
    if (fields.disabled) return;
    const previousFocus = document.activeElement;
    fields.disabled = true;
    actionError.hidden = true;
    try {
      await onAction(action);
    } catch (error) {
      const field = amounts.get(error.field);
      fields.disabled = false;
      if (field) {
        field.showAmount(error.message);
        field.input.focus();
      } else {
        actionError.textContent = onError(error);
        actionError.hidden = false;
        actionError.focus();
      }
    } finally {
      fields.disabled = false;
      if (fields.isConnected && document.activeElement === document.body) previousFocus?.focus();
    }
  }

  if (candidate) {
    renderConfirmation(fields, candidate, ingredients, session, cardLabel, onDraft, perform, amounts);
  } else {
    const layout = element('div', '', 'menu-layout');
    const overview = element('aside', '', 'panel cards-panel');
    overview.append(element('h2', '手札と在庫'));
    appendList(overview, '会の手札', session.cards.map(cardLabel));
    const referenced = new Set([session.heroIngredientId, ...session.cards.filter(card => card.type === 'ingredient').map(card => card.ingredientId)]);
    appendList(overview, '関係する食材の在庫', ingredients.filter(item => referenced.has(item.id)).map(stockLabel));
    layout.append(renderChoicePanels(candidates, ingredients, session, cardLabel, perform), overview);
    fields.append(layout);
  }
  fields.append(sessionActions(perform));
}

function sessionActions(perform) {
  const actions = element('div', '', 'form-actions');
  actions.append(actionButton('前の選択', 'secondary', () => void perform({ type: 'back' })));
  actions.append(actionButton('会を取り消す', 'danger', () => {
    if (confirm('夕食の会を取り消しますか？会を再開できなくなります。')) void perform({ type: 'cancel' });
  }));
  return actions;
}
