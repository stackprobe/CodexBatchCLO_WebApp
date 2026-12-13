import { formatQuantity } from '../domain/validation.js';
import { cardLimit, cardModes, equipmentOptions, getHeroOptions } from '../features/session.js';

const cardTypes = { ingredient: '食材', equipment: '器具', time: '時間' };

function ingredientLabel(ingredient) {
  return ingredient
    ? ingredient.name + '（' + formatQuantity(ingredient.quantity100, ingredient.unit) + '・' + ingredient.location + '）'
    : '見つからない食材';
}

export function describeCard(card, ingredients) {
  if (card.type === 'ingredient') return ingredientLabel(ingredients.get(card.ingredientId)) + ' ／ ' + cardModes[card.mode];
  if (card.type === 'equipment') return card.equipment + ' ／ ' + cardModes[card.mode];
  return card.minutes + '分 ／ ' + (card.required ? '必須' : '希望');
}

function createCardInput(card) {
  return {
    id: card?.id ?? null,
    type: card?.type ?? 'ingredient',
    ingredientId: card?.ingredientId ?? '',
    ingredientMode: card?.type === 'ingredient' ? card.mode : 'available',
    equipment: card?.equipment ?? '',
    equipmentMode: card?.type === 'equipment' ? card.mode : 'available',
    minutes: card?.minutes?.toString() ?? '',
    required: card?.required ?? false,
  };
}

export function refreshMessageCards(root, messages, selectedId) {
  const select = root.querySelector('#session-message');
  const options = [['', '使わない'], ...messages.map(item => [item.id, item.note])];
  select.replaceChildren(...options.map(([id, note]) => new Option(note, id)));
  select.value = selectedId ?? '';
  root.querySelector('[data-message-field]').hidden = !messages.length;
  root.querySelector('[data-message-note]').textContent = messages.find(item => item.id === selectedId)?.note
    ?? (messages.length ? '' : '選べる伝言はありません。');
}

export function renderCards(root, { session, ingredients, getMessages, menuReasons = [], onDraft, onAction, onError }) {
  const draft = structuredClone(session.cardsDraft ?? {
    activeParticipantId: session.participants[0].id,
    participants: {},
  });
  const participant = session.participants.find(person => person.id === draft.activeParticipantId) ?? session.participants[0];
  const personDraft = draft.participants[participant.id] ??= {};
  const cards = session.cards.filter(card => card.participantId === participant.id);
  const cardInput = personDraft.card;
  const byId = new Map(ingredients.map(item => [item.id, item]));
  const heroOptions = getHeroOptions(ingredients);

  root.innerHTML = `
    <div class="page-heading cards-heading">
      <div><p class="session-stage">手札集め</p><h1 tabindex="-1">主役と手札を集める</h1>
      <p id="participant-summary"></p></div>
      <a class="button secondary" href="#/">ホームに戻る</a>
    </div>
    <p class="form-error" role="alert" tabindex="-1" data-action-error hidden></p>
    <fieldset class="session-fields">
      <legend class="visually-hidden">夕食の会</legend>
      <div class="cards-layout">
        <div class="cards-column">
          <section class="panel cards-panel" aria-labelledby="hero-heading">
            <h2 id="hero-heading">今夜の主役</h2>
            <div class="field" data-hero-field>
              <label for="session-hero">残量のある食材</label>
              <select id="session-hero"></select>
            </div>
            <p data-hero-note></p>
            <a class="back-link" href="#/inventory">冷蔵庫で登録・編集する</a>
          </section>
          <section class="panel cards-panel" aria-labelledby="participants-heading">
            <h2 id="participants-heading">参加者</h2>
            <div class="field">
              <label for="active-participant">操作する参加者</label>
              <select id="active-participant"></select>
            </div>
            <form class="cards-form" data-rename>
              <div class="field">
                <label for="participant-name">操作中の参加者名</label>
                <input id="participant-name" type="text">
              </div>
              <button type="submit" class="button secondary">名前を変更</button>
            </form>
            <form class="cards-form" data-add-person>
              <div class="field">
                <label for="new-participant">新しい参加者名</label>
                <input id="new-participant" type="text">
              </div>
              <button type="submit" class="button secondary">参加者を追加</button>
            </form>
          </section>
        </div>
        <div class="cards-column">
          <section class="panel cards-panel" aria-labelledby="hand-heading">
            <h2 id="hand-heading">操作中の参加者の手札</h2>
            <p data-empty-hand>手札はまだありません。</p>
            <ul class="session-card-list"></ul>
            <p data-limit hidden>手札は一人三枚までです。追加するには手札を一枚外してください。</p>
            <button type="button" class="button primary" data-new-card>手札を追加</button>
            <form class="cards-form card-editor" data-card-editor hidden>
              <h3 data-editor-heading></h3>
              <div class="field">
                <label for="card-type">手札の種類</label>
                <select id="card-type"></select>
              </div>
              <div class="card-fields" data-card-fields="ingredient">
                <div class="field">
                  <label for="card-ingredient">食材</label>
                  <select id="card-ingredient"></select>
                </div>
                <div class="field">
                  <label for="card-ingredient-mode">食材の指定</label>
                  <select id="card-ingredient-mode"></select>
                </div>
              </div>
              <div class="card-fields" data-card-fields="equipment">
                <div class="field">
                  <label for="card-equipment">器具</label>
                  <select id="card-equipment"></select>
                </div>
                <div class="field">
                  <label for="card-equipment-mode">器具の指定</label>
                  <select id="card-equipment-mode"></select>
                </div>
              </div>
              <div class="card-fields" data-card-fields="time">
                <div class="field">
                  <label for="card-minutes">時間（分）</label>
                  <input id="card-minutes" type="text" inputmode="numeric">
                </div>
                <div class="field">
                  <label for="card-time-mode">時間の指定</label>
                  <select id="card-time-mode"><option value="hope">希望</option><option value="required">必須</option></select>
                </div>
              </div>
              <div class="form-actions">
                <button type="submit" class="button primary">手札を保存</button>
                <button type="button" class="button secondary" data-close-editor>入力を取り消す</button>
              </div>
            </form>
          </section>
          <section class="panel cards-panel" aria-labelledby="message-heading">
            <h2 id="message-heading">伝言の手札</h2>
            <p>参加者の手札とは別に、開封済みでメモのある伝言を一枚選べます。</p>
            <div class="field" data-message-field hidden>
              <label for="session-message">会で使う伝言</label>
              <select id="session-message"></select>
            </div>
            <p data-message-note></p>
          </section>
        </div>
      </div>
      <div class="notice error" role="alert" tabindex="-1" id="menu-reasons" hidden>
        <p>献立の候補を作れませんでした。次の項目を確認してください。</p><ul></ul>
      </div>
      <div class="form-actions">
        <button type="button" class="button primary" data-start-menu>献立を考える</button>
        <button type="button" class="button danger" data-cancel-session>会を取り消す</button>
      </div>
    </fieldset>`;

  const find = selector => root.querySelector(selector);
  const fieldset = find('.session-fields');
  const actionError = find('[data-action-error]');

  function clearError(input) {
    const error = fieldset.querySelector('.field-error');
    if (error && (!input || input.id === error.dataset.field)) {
      const invalid = find('#' + error.dataset.field);
      invalid.removeAttribute('aria-invalid');
      invalid.removeAttribute('aria-describedby');
      error.remove();
    }
    actionError.hidden = true;
  }

  async function perform(action, focusId) {
    if (fieldset.disabled) return;
    const previousFocus = document.activeElement;
    clearError();
    fieldset.disabled = true;
    try {
      await onAction({ participantId: participant.id, ...action }, focusId);
    } catch (error) {
      const input = error.field && find('#' + error.field);
      if (input) {
        const detail = document.createElement('span');
        detail.className = 'field-error';
        detail.id = input.id + '-error';
        detail.dataset.field = input.id;
        detail.setAttribute('role', 'alert');
        detail.textContent = error.message;
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', detail.id);
        input.after(detail);
      } else {
        actionError.textContent = onError(error);
        actionError.hidden = false;
      }
      fieldset.disabled = false;
      (input || actionError).focus();
    } finally {
      fieldset.disabled = false;
      if (fieldset.isConnected && document.activeElement === document.body) previousFocus?.focus();
    }
  }

  function saveDraft() {
    onDraft(structuredClone(draft));
  }

  function redraw(focusId) {
    saveDraft();
    renderCards(root, { session: { ...session, cardsDraft: draft }, ingredients, getMessages, menuReasons, onDraft, onAction, onError });
    find('#' + focusId)?.focus();
  }

  function bindText(id, value, save) {
    const input = find('#' + id);
    input.value = value;
    input.addEventListener('input', () => {
      clearError(input);
      save(input.value);
      saveDraft();
    });
  }

  function fill(select, options, value) {
    for (const [id, label] of options) select.add(new Option(label, id));
    select.value = value;
  }

  find('#participant-summary').textContent = participant.name + ' ／ 手札 ' + cards.length + ' / ' + cardLimit + '枚';

  const hero = find('#session-hero');
  const heroInStock = heroOptions.some(item => item.id === session.heroIngredientId);
  fill(hero, [['', '主役を選ぶ'], ...heroOptions.map(item => [item.id, ingredientLabel(item)])],
    heroInStock ? session.heroIngredientId : '');
  hero.options[0].disabled = true;
  find('[data-hero-field]').hidden = !heroOptions.length;
  const heroNote = find('[data-hero-note]');
  if (!heroOptions.length) heroNote.textContent = '残量のある食材がありません。冷蔵庫で食材を登録するか、残量を編集してください。';
  else if (session.heroIngredientId && !heroInStock) {
    heroNote.textContent = '保存した主役の残量がありません。残量を編集するか、別の主役を選んでください。';
  }
  if (heroInStock) heroNote.textContent = '選択中・' + ingredientLabel(byId.get(session.heroIngredientId));
  hero.addEventListener('change', () => void perform({ type: 'hero', ingredientId: hero.value }, 'session-hero'));

  const participantSelect = find('#active-participant');
  fill(participantSelect, session.participants.map(person => [person.id, person.name]), participant.id);
  participantSelect.addEventListener('change', () => {
    draft.activeParticipantId = participantSelect.value;
    redraw('active-participant');
  });
  bindText('participant-name', personDraft.name ?? participant.name, value => { personDraft.name = value; });
  bindText('new-participant', draft.newParticipantName ?? '', value => { draft.newParticipantName = value; });
  find('[data-rename]').addEventListener('submit', event => {
    event.preventDefault();
    if (personDraft.name === undefined) return;
    void perform({ type: 'renameParticipant' }, 'participant-name');
  });
  find('[data-add-person]').addEventListener('submit', event => {
    event.preventDefault();
    void perform({ type: 'addParticipant' }, 'active-participant');
  });

  const list = find('.session-card-list');
  find('[data-empty-hand]').hidden = Boolean(cards.length);
  for (const card of cards) {
    const row = document.createElement('li');
    const detail = document.createElement('p');
    detail.textContent = describeCard(card, byId);
    const actions = document.createElement('div');
    actions.className = 'form-actions';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.id = 'edit-card-' + card.id;
    edit.className = 'button secondary';
    edit.textContent = '編集';
    edit.setAttribute('aria-label', detail.textContent + 'を編集');
    edit.addEventListener('click', () => {
      personDraft.card = createCardInput(card);
      redraw('card-type');
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'button secondary';
    remove.textContent = '外す';
    remove.setAttribute('aria-label', detail.textContent + 'を外す');
    remove.addEventListener('click', () => void perform({ type: 'removeCard', cardId: card.id }, 'new-card'));
    actions.append(edit, remove);
    row.append(detail, actions);
    list.append(row);
  }

  const newCard = find('[data-new-card]');
  newCard.id = 'new-card';
  newCard.disabled = cards.length >= cardLimit;
  newCard.hidden = Boolean(cardInput);
  find('[data-limit]').hidden = cards.length < cardLimit;
  newCard.addEventListener('click', () => {
    personDraft.card = createCardInput();
    redraw('card-type');
  });
  if (cardInput) {
    for (const edit of list.querySelectorAll('[id]')) edit.hidden = true;
    find('[data-card-editor]').hidden = false;
    find('[data-editor-heading]').textContent = cardInput.id ? '手札を編集' : '手札を追加';
    const bindSelect = (id, options, key) => {
      const select = find('#' + id);
      fill(select, options, cardInput[key]);
      select.addEventListener('change', () => {
        clearError();
        cardInput[key] = select.value;
        saveDraft();
      });
    };
    bindSelect('card-type', Object.entries(cardTypes), 'type');
    const ingredientOptions = ingredients.map(item => [item.id, ingredientLabel(item)]);
    if (cardInput.ingredientId && !byId.has(cardInput.ingredientId)) {
      ingredientOptions.unshift([cardInput.ingredientId, '以前選んだ食材（冷蔵庫にありません）']);
    }
    bindSelect('card-ingredient', [['', '食材を選ぶ'], ...ingredientOptions], 'ingredientId');
    bindSelect('card-ingredient-mode', Object.entries(cardModes), 'ingredientMode');
    bindSelect('card-equipment', [['', '器具を選ぶ'], ...equipmentOptions.map(item => [item, item])], 'equipment');
    bindSelect('card-equipment-mode', [['available', cardModes.available], ['excluded', cardModes.excluded]], 'equipmentMode');
    bindText('card-minutes', cardInput.minutes, value => { cardInput.minutes = value; });
    const timeMode = find('#card-time-mode');
    timeMode.value = cardInput.required ? 'required' : 'hope';
    timeMode.addEventListener('change', () => {
      cardInput.required = timeMode.value === 'required';
      saveDraft();
    });
    function showCardFields() {
      for (const fields of fieldset.querySelectorAll('[data-card-fields]')) {
        fields.hidden = fields.dataset.cardFields !== cardInput.type;
      }
    }
    showCardFields();
    find('#card-type').addEventListener('change', showCardFields);
    find('[data-card-editor]').addEventListener('submit', event => {
      event.preventDefault();
      void perform({ type: 'saveCard' }, cardInput.id ? 'edit-card-' + cardInput.id : 'new-card');
    });
    find('[data-close-editor]').addEventListener('click', () => {
      delete personDraft.card;
      redraw(cardInput.id ? 'edit-card-' + cardInput.id : 'new-card');
    });
  }

  const message = find('#session-message');
  refreshMessageCards(root, getMessages(), session.messageId);
  message.addEventListener('change', () => void perform({ type: 'message', messageId: message.value || null }, 'session-message'));
  const reasons = find('#menu-reasons');
  reasons.hidden = !menuReasons.length;
  for (const reason of menuReasons) {
    const item = document.createElement('li');
    item.textContent = reason;
    reasons.querySelector('ul').append(item);
  }
  find('[data-start-menu]').addEventListener('click', () => void perform({ type: 'startMenu' }, 'menu-reasons'));
  find('[data-cancel-session]').addEventListener('click', () => {
    if (confirm('夕食の会を取り消しますか？集めた手札から再開できなくなります。')) {
      void perform({ type: 'cancel' });
    }
  });
}
