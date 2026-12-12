'use strict';

const recipes = [
  {
    name: '卵とほうれん草の炒め物', minutes: 10,
    needs: [['卵', '2', '個'], ['ほうれん草', '0.5', '束']],
    steps: 'ほうれん草を洗って切り、油で炒める。溶いた卵を加え、火が通ったら塩で味を調える。'
  },
  {
    name: 'ほうれん草と牛乳のミルクスープ', minutes: 15,
    needs: [['ほうれん草', '0.5', '束'], ['牛乳', '200', 'mL']],
    steps: '洗って切ったほうれん草を油で炒める。牛乳を加えて弱火で温め、塩で味を調える。'
  },
  {
    name: 'トマトと卵の炒め物', minutes: 12,
    needs: [['トマト', '1', '個'], ['卵', '2', '個']],
    steps: '切ったトマトを油で炒め、溶いた卵を加える。卵に火が通ったら塩で味を調える。'
  },
  {
    name: 'キャベツとにんじんの温サラダ', minutes: 10,
    needs: [['キャベツ', '150', 'g'], ['にんじん', '50', 'g']],
    steps: '野菜を細切りにして耐熱容器に入れ、少量の水を加えて電子レンジで加熱する。しんなりしたら塩と油で和える。'
  },
  {
    name: 'じゃがいもと牛乳のスープ', minutes: 20,
    needs: [['じゃがいも', '2', '個'], ['牛乳', '200', 'mL']],
    steps: '薄切りにしたじゃがいもを水で柔らかく煮てつぶす。牛乳を加え、弱火で温めて塩で味を調える。'
  },
  {
    name: '豆腐とねぎの炒め物', minutes: 12,
    needs: [['豆腐', '150', 'g'], ['ねぎ', '0.5', '束']],
    steps: '豆腐の水気を切る。油で刻んだねぎと豆腐を炒め、醤油で味を調える。'
  },
  {
    name: 'きゅうりの塩もみ', minutes: 5,
    needs: [['きゅうり', '1', '個']],
    steps: 'きゅうりを薄切りにし、塩を振ってもむ。数分おいて水気を絞る。'
  },
  {
    name: '玉ねぎの蒸し焼き', minutes: 12,
    needs: [['玉ねぎ', '1', '個']],
    steps: '玉ねぎを輪切りにし、フライパンに油をひいて両面を焼く。少量の水を加えてふたをし、柔らかくなったら塩を振る。'
  }
];

const storageKey = 'fridge-unpacking-v1';
const units = ['個', '束', 'g', 'mL'];
const byId = id => document.getElementById(id);
const nameInput = byId('food-name');
const amountInput = byId('food-amount');
const unitInput = byId('food-unit');
const foodDateInput = byId('food-date');
const endInput = byId('end-date');
const schedule = byId('schedule');
const makeButton = byId('make-plan');
const maxDailyMinutes = 24 * 60;

function dateKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${String(date.getFullYear()).padStart(4, '0')}-${month}-${day}`;
}

function localDate(key) {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(2000, 0, 1, 12);
  date.setFullYear(year, month - 1, day);
  return date;
}

function addDays(key, days) {
  const date = localDate(key);
  date.setDate(date.getDate() + days);
  return dateKey(date);
}

function validDate(key) {
  return /^\d{4,}-\d\d-\d\d$/.test(key) && dateKey(localDate(key)) === key;
}

function compareDates(left, right) {
  return left.length - right.length || left.localeCompare(right);
}

const dayFormat = new Intl.DateTimeFormat('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' });
const fullDateFormat = new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric' });
const emptyDraft = () => ({ name: '', amount: '', unit: '個', due: '', editing: null });
let today = dateKey(new Date());
let state = {
  foods: [], nextId: 1, end: addDays(today, 1), times: {}, draft: emptyDraft(), plan: null, stale: false
};

try {
  const saved = localStorage.getItem(storageKey);
  if (saved) state = { ...state, ...JSON.parse(saved) };
} catch {
  byId('save-error').hidden = false;
}

function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    byId('save-error').hidden = true;
  } catch {
    byId('save-error').hidden = false;
  }
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function fieldError(input, message = '') {
  byId(input.getAttribute('aria-describedby')).textContent = message;
  if (message) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

function updatePlanStatus() {
  byId('stale').hidden = !state.plan || (!state.stale && state.plan.start === today);
  makeButton.firstChild.nodeValue = state.plan ? '計画を組み直す ' : '計画を作る ';
}

function changed() {
  if (state.plan) state.stale = true;
  updatePlanStatus();
  save();
}

function showDraft() {
  const draft = state.draft;
  nameInput.value = draft.name;
  amountInput.value = draft.amount;
  unitInput.value = draft.unit;
  foodDateInput.value = draft.due;
  const editing = draft.editing !== null;
  byId('add-food').textContent = editing ? '変更を保存' : '＋ 追加';
  byId('cancel-edit').hidden = !editing;
  [nameInput, amountInput, unitInput, foodDateInput].forEach(input => fieldError(input));
  byId('ingredient-error').textContent = '';
}

function pendingFood() {
  const draft = state.draft;
  return draft.editing !== null || draft.name !== '' || draft.amount !== '' || draft.due !== '' ||
    draft.unit !== '個' || amountInput.validity.badInput;
}

function validateFood() {
  const errors = [
    [nameInput, state.draft.name.trim() ? '' : '食材名を入力してください。'],
    [amountInput, Number.isFinite(Number(state.draft.amount)) && Number(state.draft.amount) > 0 ? '' : '0より大きい数を入力してください。'],
    [unitInput, units.includes(state.draft.unit) ? '' : '単位を選んでください。'],
    [foodDateInput, validDate(state.draft.due) ? '' : '使い切り目安日を入力してください。']
  ];
  errors.forEach(([input, message]) => fieldError(input, message));
  return errors.find(([, message]) => message)?.[0];
}

function renderFoods() {
  const list = byId('food-list');
  byId('food-count').textContent = `${state.foods.length} 件`;
  if (state.foods.length === 0) {
    list.replaceChildren(element('p', 'empty', 'まだ食材が登録されていません。'));
    return;
  }

  list.replaceChildren(...state.foods.map(food => {
    const row = element('div', 'food-row');
    const details = element('div');
    details.append(element('div', 'food-name', food.name),
      element('div', 'food-details', `${food.amount}${food.unit} ・ 目安日 ${fullDateFormat.format(localDate(food.due))}`));
    const actions = element('div', 'row-actions');
    const edit = element('button', 'button button-quiet', '編集');
    edit.type = 'button';
    edit.setAttribute('aria-label', `${food.name}を編集`);
    edit.addEventListener('click', () => {
      state.draft = { name: food.name, amount: food.amount, unit: food.unit, due: food.due, editing: food.id };
      showDraft();
      save();
      nameInput.focus();
    });
    const remove = element('button', 'button delete', '削除');
    remove.type = 'button';
    remove.setAttribute('aria-label', `${food.name}を削除`);
    remove.addEventListener('click', () => {
      state.foods = state.foods.filter(item => item.id !== food.id);
      if (state.draft.editing === food.id) {
        state.draft = emptyDraft();
        showDraft();
      }
      renderFoods();
      changed();
      nameInput.focus();
    });
    actions.append(edit, remove);
    row.append(details, actions);
    return row;
  }));
}

const draftInputs = [[nameInput, 'name'], [amountInput, 'amount'], [unitInput, 'unit'], [foodDateInput, 'due']];
draftInputs.forEach(([input, key]) => input.addEventListener('input', () => {
  state.draft[key] = input.value;
  fieldError(input);
  byId('ingredient-error').textContent = '';
  save();
}));

byId('ingredient-form').addEventListener('submit', event => {
  event.preventDefault();
  const invalid = validateFood();
  if (invalid) {
    invalid.focus();
    return;
  }
  const { name, amount, unit, due, editing } = state.draft;
  const food = { id: editing ?? state.nextId++, name: name.trim(), amount, unit, due };
  if (editing === null) state.foods.push(food);
  else state.foods = state.foods.map(item => item.id === editing ? food : item);
  state.draft = emptyDraft();
  showDraft();
  renderFoods();
  changed();
  nameInput.focus();
});

byId('cancel-edit').addEventListener('click', () => {
  state.draft = emptyDraft();
  showDraft();
  save();
  nameInput.focus();
});

function endError() {
  if (!validDate(state.end)) return '冷蔵庫を空にする日を入力してください。';
  if (compareDates(state.end, today) < 0) return '今日以降の日付を選んでください。';
  if (compareDates(state.end, endInput.max) > 0) {
    return `${fullDateFormat.format(localDate(endInput.max))}までの日付を選んでください。`;
  }
  return '';
}

function renderSchedule() {
  endInput.min = today;
  endInput.max = addDays(today, 365);
  schedule.replaceChildren();
  if (endError()) return;
  const rows = document.createDocumentFragment();
  for (let key = today; compareDates(key, state.end) <= 0; key = addDays(key, 1)) {
    const row = element('div', 'schedule-row');
    row.dataset.date = key;
    const timeInput = element('input');
    timeInput.id = `time-${key}`;
    timeInput.type = 'number';
    timeInput.inputMode = 'numeric';
    timeInput.min = '0';
    timeInput.max = String(maxDailyMinutes);
    timeInput.step = '1';
    timeInput.required = true;
    timeInput.placeholder = '—';
    timeInput.value = state.times[key] ?? '';
    timeInput.setAttribute('aria-describedby', `error-${key}`);
    const label = element('label', '', dayFormat.format(localDate(key)));
    label.htmlFor = timeInput.id;
    if (key === today) label.append(element('span', '', '今日'));
    timeInput.setAttribute('aria-label', `${label.textContent}の調理できる時間（分）`);
    const minutes = element('div', 'minutes');
    minutes.append(timeInput, element('span', '', '分'));
    const error = element('small', 'error');
    error.id = `error-${key}`;
    timeInput.addEventListener('input', () => {
      state.times[key] = timeInput.value;
      fieldError(timeInput);
      changed();
    });
    row.append(label, minutes, error);
    rows.append(row);
    if (key === state.end) break;
  }
  schedule.append(rows);
}

endInput.addEventListener('input', () => {
  state.end = endInput.value;
  fieldError(endInput, endError());
  renderSchedule();
  changed();
});

function refreshToday() {
  const current = dateKey(new Date());
  if (current === today) return;
  today = current;
  renderSchedule();
  fieldError(endInput, endError());
  updatePlanStatus();
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshToday();
});

// Scale decimal quantities to integers so repeated allocations leave exact remainders.
function decimal(value) {
  const [mantissa, exponent = '0'] = value.toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  return { digits: BigInt(whole + fraction), places: fraction.length - Number(exponent) };
}

function makePlan(foods, days) {
  const values = [...foods.map(food => food.amount), ...recipes.flatMap(recipe => recipe.needs.map(([, amount]) => amount))];
  const precision = Math.max(...values.map(value => decimal(value).places));
  function scaled(value) {
    const { digits, places } = decimal(value);
    return digits * 10n ** BigInt(precision - places);
  }

  function displayAmount(value) {
    if (precision === 0) return String(value);
    const digits = String(value).padStart(precision + 1, '0');
    const fraction = digits.slice(-precision).replace(/0+$/, '');
    return digits.slice(0, -precision) + (fraction ? `.${fraction}` : '');
  }

  const inventory = foods.map(food => ({ ...food, remaining: scaled(food.amount) }));
  const byDue = [...inventory].sort((a, b) => compareDates(a.due, b.due));
  const plannedDays = days.map(({ date, minutes }) => {
    const available = byDue.filter(food => compareDates(food.due, date) >= 0);
    const meals = [];
    let timeLeft = minutes;

    while (timeLeft > 0) {
      let best;
      for (const recipe of recipes) {
        if (recipe.minutes > timeLeft) continue;
        const uses = new Map();
        for (const [name, amount, unit] of recipe.needs) {
          let needed = scaled(amount);
          for (const food of available) {
            if (food.name !== name || food.unit !== unit) continue;
            const free = food.remaining - (uses.get(food) ?? 0n);
            if (free === 0n) continue;
            const used = free < needed ? free : needed;
            uses.set(food, (uses.get(food) ?? 0n) + used);
            needed -= used;
            if (needed === 0n) break;
          }
          if (needed > 0n) {
            uses.clear();
            break;
          }
        }
        if (uses.size === 0) continue;
        let due = uses.keys().next().value.due;
        for (const food of uses.keys()) {
          if (compareDates(food.due, due) < 0) due = food.due;
        }
        const priority = best ? compareDates(due, best.due) : -1;
        if (priority < 0 || (priority === 0 && recipe.minutes < best.recipe.minutes)) best = { recipe, uses, due };
      }
      if (!best) break;
      for (const [food, used] of best.uses) food.remaining -= used;
      timeLeft -= best.recipe.minutes;
      meals.push(best.recipe);
    }
    return { date, meals, total: meals.reduce((total, meal) => total + meal.minutes, 0) };
  });

  const leftovers = inventory.filter(food => food.remaining > 0n).map(food => ({
    name: food.name, unit: food.unit, due: food.due, amount: displayAmount(food.remaining)
  }));
  return { start: days[0].date, days: plannedDays, leftovers };
}

function renderResult() {
  const result = byId('result');
  if (!state.plan) {
    result.replaceChildren(element('p', 'empty', '計画を作ると、ここに日ごとの献立と残り食材が表示されます。'));
    return;
  }

  const content = document.createDocumentFragment();
  for (const day of state.plan.days) {
    const section = element('section', 'day-result');
    const heading = element('div', 'day-heading');
    heading.append(element('h3', '', dayFormat.format(localDate(day.date))), element('span', '', `合計 ${day.total}分`));
    section.append(heading);
    if (day.meals.length === 0) section.append(element('p', 'meal', '献立なし'));
    for (const meal of day.meals) {
      const item = element('div', 'meal');
      const needs = meal.needs.map(([name, amount, unit]) => `${name}${amount}${unit}`).join('、');
      item.append(element('h4', '', `${meal.name}（${meal.minutes}分）`), element('p', '', needs), element('p', '', meal.steps));
      section.append(item);
    }
    content.append(section);
  }

  const leftovers = element('section', 'leftovers');
  leftovers.append(element('h3', '', '使い切れない食材'));
  if (state.plan.leftovers.length === 0) {
    leftovers.append(element('p', '', 'すべて使い切る計画です'));
  } else {
    const list = element('ul');
    for (const food of state.plan.leftovers) {
      list.append(element('li', '', `${food.name} ${food.amount}${food.unit} ・ 目安日 ${fullDateFormat.format(localDate(food.due))}`));
    }
    leftovers.append(list);
  }
  content.append(leftovers);
  result.replaceChildren(content);
}

makeButton.addEventListener('click', () => {
  refreshToday();
  const warnings = [];
  const ingredientError = byId('ingredient-error');
  ingredientError.textContent = '';
  if (pendingFood()) {
    const invalid = validateFood();
    if (!invalid) ingredientError.textContent = '入力した食材を追加するか、変更を保存してください。';
    warnings.push(invalid || byId('add-food'));
  } else if (state.foods.length === 0) {
    ingredientError.textContent = '食材を1件以上登録してください。';
    warnings.push(nameInput);
  }

  const dateError = endError();
  fieldError(endInput, dateError);
  if (dateError) warnings.push(endInput);
  const days = [];
  for (const row of schedule.children) {
    const input = row.querySelector('input');
    const minutes = input.valueAsNumber;
    const message = Number.isInteger(minutes) && minutes >= 0 && minutes <= maxDailyMinutes
      ? '' : `0〜${maxDailyMinutes}の整数を入力してください。`;
    fieldError(input, message);
    if (message) warnings.push(input);
    days.push({ date: row.dataset.date, minutes });
  }
  if (warnings.length > 0) {
    warnings[0].focus();
    return;
  }

  state.plan = makePlan(state.foods, days);
  state.stale = false;
  updatePlanStatus();
  renderResult();
  save();
});

endInput.value = state.end;
showDraft();
renderFoods();
renderSchedule();
fieldError(endInput, endError());
updatePlanStatus();
renderResult();
