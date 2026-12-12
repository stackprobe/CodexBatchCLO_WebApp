"use strict";

const recipes = [
  {
    name: "にんじんと卵の炒めもの",
    materials: [["にんじん", "1/2", "本"], ["卵", "1", "個"]],
    steps: [
      "にんじんを細切りにし、卵を割って溶く。",
      "フライパンに油少々を熱し、にんじんがしんなりするまで炒める。",
      "卵を加えて混ぜながら火を通し、塩で味を調える。"
    ]
  },
  {
    name: "にんじんのごま和え",
    materials: [["にんじん", "1", "本"], ["すりごま", "5", "g"]],
    steps: [
      "にんじんを千切りにして、柔らかくなるまでゆでる。",
      "水気を切り、すりごまとしょうゆ少々で和える。"
    ]
  },
  {
    name: "キャベツと卵のスープ",
    materials: [["キャベツ", "2", "枚"], ["卵", "1", "個"]],
    steps: [
      "キャベツを食べやすく切り、水200 mlとだし少々で柔らかくなるまで煮る。",
      "溶き卵を回し入れ、火が通ったら塩で味を調える。"
    ]
  },
  {
    name: "じゃがいもと玉ねぎのソテー",
    materials: [["じゃがいも", "1", "個"], ["玉ねぎ", "1/2", "個"]],
    steps: [
      "じゃがいもと玉ねぎを薄切りにする。",
      "フライパンに油少々を熱し、じゃがいもと玉ねぎに火が通るまで炒める。",
      "塩とこしょうで味を調える。"
    ]
  },
  {
    name: "豆腐と小ねぎの温やっこ",
    materials: [["豆腐", "150", "g"], ["小ねぎ", "1", "本"]],
    steps: [
      "豆腐を耐熱皿に入れ、ふんわりとラップをかけて電子レンジで温める。",
      "器に盛り、小口切りにした小ねぎとしょうゆ少々をかける。"
    ]
  },
  {
    name: "バナナミルク",
    materials: [["バナナ", "1", "本"], ["牛乳", "150", "ml"]],
    steps: [
      "バナナをフォークでなめらかになるまでつぶす。",
      "牛乳を少しずつ加え、混ぜてからグラスに注ぐ。"
    ]
  }
];

const byId = (id) => document.getElementById(id);
const form = byId("ingredient-form");
const pantryList = byId("pantry-list");
const recipeResults = byId("recipe-results");
const detail = byId("detail");
const detailContent = byId("detail-content");
const storageKey = "fridge-one-dish.ingredients";
const zero = { numerator: 0n, denominator: 1n };
let pantry = [];
let editingId = null;
let searchedId = null;
let detailOpener = null;

function reduce(numerator, denominator) {
  let a = numerator < 0n ? -numerator : numerator;
  let b = denominator;
  while (b !== 0n) [a, b] = [b, a % b];
  return { numerator: numerator / a, denominator: denominator / a };
}

function parseAmount(value) {
  const input = value.trim();
  const fraction = /^(\d+)\/(\d+)$/.exec(input);
  if (fraction) {
    const denominator = BigInt(fraction[2]);
    return denominator > 0n ? reduce(BigInt(fraction[1]), denominator) : null;
  }
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(input)) return null;
  const [whole, decimal = ""] = input.split(".");
  return reduce(BigInt(whole + decimal), 10n ** BigInt(decimal.length));
}

function subtract(left, right) {
  return reduce(
    left.numerator * right.denominator - right.numerator * left.denominator,
    left.denominator * right.denominator
  );
}

function formatAmount({ numerator, denominator }) {
  return denominator === 1n ? String(numerator) : `${numerator}/${denominator}`;
}

function create(tag, content, className) {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (className) element.className = className;
  return element;
}

function button(label, className, onClick) {
  const element = create("button", label, className);
  element.type = "button";
  element.addEventListener("click", onClick);
  return element;
}

function setError(input, message) {
  byId(`${input.id}-error`).textContent = message;
  if (message) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
}

function notify(message, failure = false) {
  const notice = byId("notice");
  notice.textContent = message;
  notice.classList.toggle("failure", failure);
}

function loadPantry() {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
  if (!Array.isArray(saved) || !saved.every((item) =>
    item && typeof item.id === "string" && typeof item.name === "string" &&
    typeof item.unit === "string" && (item.date == null || typeof item.date === "string") &&
    typeof item.amount === "string" && parseAmount(item.amount)?.numerator > 0n
  )) {
    throw new TypeError("Invalid pantry data");
  }
  return saved;
}

function readPantryForChange() {
  try {
    return loadPantry();
  } catch {
    notify("保存済みの食材メモを読み込めなかったため、変更を保存できませんでした。", true);
    return null;
  }
}

function savePantry(next) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    notify("食材メモを保存できませんでした。ブラウザの保存設定を確認してください。", true);
    return false;
  }
  pantry = next;
  return true;
}

function localDate(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function renderPantry() {
  const now = new Date();
  const today = localDate(now);
  byId("today").textContent = new Intl.DateTimeFormat("ja-JP", {
    month: "long", day: "numeric", weekday: "short"
  }).format(now);
  byId("count").textContent = `${pantry.length} 件`;
  byId("empty-pantry").hidden = pantry.length > 0;
  const sorted = [...pantry].sort((left, right) => {
    if (!left.date || !right.date) return Number(!left.date) - Number(!right.date);
    return left.date.localeCompare(right.date);
  });
  pantryList.replaceChildren(...sorted.map((item) => {
    const row = create("li");
    const info = create("div", undefined, "ingredient-info");
    const date = create("div", item.date ? item.date.replaceAll("-", "/") : "日付なし", "ingredient-date");
    if (item.date === today) date.append(create("span", "今日", "date-mark"));
    if (item.date && item.date < today) date.append(create("span", "日付超過", "date-mark overdue"));
    info.append(create("strong", `${item.name}　${item.amount} ${item.unit}`), date);
    const actions = create("div", undefined, "actions");
    actions.append(
      button("編集", "quiet", () => startEdit(item)),
      button("削除", "quiet", () => deleteItem(item)),
      button("レシピを探す", "search", () => {
        searchedId = item.id;
        renderRecipes();
        byId("recipes-title").focus();
      })
    );
    row.append(info, actions);
    return row;
  }));
}

function resetForm() {
  editingId = null;
  form.reset();
  for (const field of form.querySelectorAll("input, select")) setError(field, "");
  byId("form-title").textContent = "食材を追加";
  byId("save").textContent = "＋ 食材を保存";
  byId("cancel-edit").hidden = true;
}

function startEdit(item) {
  resetForm();
  editingId = item.id;
  for (const field of form.querySelectorAll("input, select")) field.value = item[field.name] ?? "";
  byId("form-title").textContent = "食材を編集";
  byId("save").textContent = "変更を保存";
  byId("cancel-edit").hidden = false;
  byId("name").focus();
}

function deleteItem(item) {
  const current = readPantryForChange();
  if (!current || !savePantry(current.filter(({ id }) => id !== item.id))) return;
  if (editingId === item.id) resetForm();
  renderPantry();
  renderRecipes();
  notify(`${item.name}を削除しました。`);
}

byId("cancel-edit").addEventListener("click", () => {
  resetForm();
  byId("name").focus();
});

form.addEventListener("input", (event) => setError(event.target, ""));
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const current = readPantryForChange();
  if (!current) return;
  const { name, amount, unit, date } = Object.fromEntries(new FormData(form));
  const item = { name: name.trim(), amount: amount.trim(), unit, date };
  const parsed = parseAmount(amount);
  let nameError = item.name ? "" : "食材名を入力してください。";
  const duplicate = current.some((entry) =>
    entry.id !== editingId && entry.name === item.name && entry.unit === unit
  );
  if (duplicate) nameError = "同じ食材名と単位が登録済みです。一覧の「編集」から変更してください。";
  setError(byId("name"), nameError);
  setError(byId("amount"), parsed?.numerator > 0n ? "" : "正の整数・小数・分数を入力してください。");
  setError(byId("unit"), unit ? "" : "単位を選んでください。");
  setError(byId("date"), byId("date").validity.valid ? "" : "有効な日付を入力してください。");
  const invalid = form.querySelector('[aria-invalid="true"]');
  if (invalid) {
    invalid.focus();
    return;
  }
  if (editingId !== null && !current.some(({ id }) => id === editingId)) {
    pantry = current;
    resetForm();
    renderPantry();
    renderRecipes();
    notify("編集中の食材はすでに削除されています。", true);
    return;
  }
  const id = editingId ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const next = editingId
    ? current.map((entry) => entry.id === id ? { ...item, id } : entry)
    : [...current, { ...item, id }];
  if (!savePantry(next)) return;
  const message = editingId ? `${item.name}の変更を保存しました。` : `${item.name}を追加しました。`;
  resetForm();
  renderPantry();
  renderRecipes();
  notify(message);
});

function materialStatus(recipe) {
  return recipe.materials.map(([name, amount, unit]) => {
    const stock = pantry.find((item) => item.name === name && item.unit === unit);
    const required = parseAmount(amount);
    const available = stock ? parseAmount(stock.amount) : zero;
    const difference = subtract(required, available);
    return { name, amount, unit, stock, difference };
  });
}

function renderRecipes() {
  const selected = pantry.find(({ id }) => id === searchedId);
  recipeResults.replaceChildren();
  if (!selected) {
    searchedId = null;
    recipeResults.append(create("p", "食材メモの「レシピを探す」から、候補を表示できます。", "recipe-hint"));
    return;
  }
  const matches = recipes
    .map((recipe) => ({ recipe, materials: materialStatus(recipe) }))
    .filter(({ materials }) => materials.some(({ stock, difference }) =>
      stock?.id === selected.id && difference.numerator <= 0n
    ))
    .map(({ recipe, materials }) => ({
      recipe, missing: materials.filter(({ difference }) => difference.numerator > 0n)
    }))
    .sort((left, right) => left.missing.length - right.missing.length);
  const summary = matches.length
    ? `${selected.name}を使うレシピ（${matches.length} 件）`
    : `${selected.name}の登録残量と単位に合うレシピはありません。`;
  recipeResults.append(create("p", summary, "recipe-hint"));
  for (const { recipe, missing } of matches) {
    const card = button(undefined, "recipe-card", () => openDetail(recipe, card));
    const shortage = missing.map(({ name, difference, unit }) => `${name} ${formatAmount(difference)} ${unit}不足`);
    card.append(create("strong", recipe.name), create("span", shortage.join("、") || "不足材料なし"));
    recipeResults.append(card);
  }
}

function openDetail(recipe, opener) {
  detailOpener = opener;
  byId("detail-title").textContent = recipe.name;
  const heading = create("h3", "材料（1 皿分）");
  const table = create("table", undefined, "materials");
  const headers = table.createTHead().insertRow();
  for (const label of ["食材", "必要量", "メモにある量", "不足量"]) {
    const cell = create("th", label);
    cell.scope = "col";
    headers.append(cell);
  }
  const materials = materialStatus(recipe);
  const body = table.createTBody();
  for (const { name, amount, unit, stock, difference } of materials) {
    const row = body.insertRow();
    const item = create("th", name);
    item.scope = "row";
    row.append(item);
    row.insertCell().textContent = `${amount} ${unit}`;
    row.insertCell().textContent = stock ? `${stock.amount} ${unit}` : `0 ${unit}（未登録）`;
    row.insertCell().textContent = `${difference.numerator > 0n ? formatAmount(difference) : "0"} ${unit}`;
  }
  const steps = create("ol", undefined, "steps");
  steps.append(...recipe.steps.map((step) => create("li", step)));
  const useButton = button("使った量を記録", "primary", () => {
    const usageForm = createUsageForm(materialStatus(recipe));
    useButton.replaceWith(usageForm);
    (usageForm.querySelector("input") ?? usageForm).focus();
  });
  detailContent.replaceChildren(heading, table, create("h3", "作り方"), steps, useButton);
  detail.showModal();
  byId("detail-title").focus();
}

function createUsageForm(materials) {
  const usageForm = create("form", undefined, "usage-form");
  usageForm.noValidate = true;
  usageForm.append(create("h3", "実際に使った量"));
  const fields = [];
  for (const { name, amount, unit, stock, difference } of materials) {
    if (!stock) continue;
    const field = create("div", undefined, "field");
    const input = create("input");
    input.id = `use-${fields.length}`;
    input.required = true;
    input.value = difference.numerator > 0n ? stock.amount : amount;
    input.setAttribute("aria-describedby", `${input.id}-error`);
    input.addEventListener("input", () => setError(input, ""));
    const label = create("label", `${name}（${unit}）`);
    label.htmlFor = input.id;
    const error = create("p", undefined, "error");
    error.id = `${input.id}-error`;
    field.append(label, input, error);
    usageForm.append(field);
    fields.push({ input, stock });
  }

  const submit = create("button", "差し引く", "primary");
  submit.type = "submit";
  const saveError = create("p", undefined, "error");
  saveError.setAttribute("role", "status");
  usageForm.append(submit, saveError);
  if (!fields.length) {
    usageForm.append(create("p", "差し引ける登録食材がありません。", "recipe-hint"));
    submit.disabled = true;
    submit.tabIndex = -1;
    usageForm.tabIndex = -1;
  }
  usageForm.addEventListener("submit", (event) => {
    event.preventDefault();
    saveError.textContent = "";
    let current;
    try {
      current = loadPantry();
    } catch {
      saveError.textContent = "現在の残量を読み込めませんでした。";
      return;
    }
    const remaining = new Map();
    for (const { input, stock } of fields) {
      const used = parseAmount(input.value);
      const item = current.find(({ id }) => id === stock.id);
      if (!item || item.name !== stock.name || item.unit !== stock.unit) {
        setError(input, "この食材の登録内容が変わりました。詳細を開き直してください。");
      } else if (!used) {
        setError(input, "0 以上の整数・小数・分数を入力してください。");
      } else {
        const difference = subtract(parseAmount(item.amount), used);
        setError(input, difference.numerator < 0n ? `現在の残量（${item.amount} ${item.unit}）以下にしてください。` : "");
        if (used.numerator > 0n && difference.numerator >= 0n) remaining.set(item.id, difference);
      }
    }
    const invalid = usageForm.querySelector('[aria-invalid="true"]');
    if (invalid) {
      invalid.focus();
      return;
    }
    const next = current.flatMap((item) => {
      const difference = remaining.get(item.id);
      if (!difference) return [item];
      return difference.numerator ? [{ ...item, amount: formatAmount(difference) }] : [];
    });
    if (!savePantry(next)) {
      saveError.textContent = "食材メモを保存できませんでした。";
      return;
    }
    if (remaining.has(editingId)) resetForm();
    renderPantry();
    renderRecipes();
    detail.close();
    notify(remaining.size ? `${remaining.size} 件の食材の残量を更新しました。` : "使用量はすべて 0 でした。");
    byId("pantry-title").tabIndex = -1;
    byId("pantry-title").focus();
  });
  return usageForm;
}

byId("close-detail").addEventListener("click", () => detail.close());
detail.addEventListener("close", () => {
  if (detailOpener?.isConnected) detailOpener.focus();
});

try {
  pantry = loadPantry();
} catch {
  notify("保存済みの食材メモを読み込めませんでした。", true);
}
renderPantry();
renderRecipes();

window.addEventListener("storage", (event) => {
  if (event.key !== storageKey && event.key !== null) return;
  try {
    pantry = loadPantry();
    if (editingId && !pantry.some(({ id }) => id === editingId)) resetForm();
    renderPantry();
    renderRecipes();
  } catch {
    notify("保存済みの食材メモを読み込めませんでした。", true);
  }
});
