"use strict";

const recipes = [
  {
    name: "ツナとキャベツの卵とじ",
    ingredients: ["キャベツ", "卵", "ツナ缶"],
    seasonings: ["油", "塩"],
    steps: [
      "キャベツを油で炒める。",
      "ツナを加えて混ぜる。",
      "溶き卵を回し入れ、火が通ったら塩で味を調える。",
    ],
  },
  {
    name: "キャベツの塩炒め",
    ingredients: ["キャベツ"],
    seasonings: ["油", "塩", "こしょう"],
    steps: ["キャベツを食べやすい大きさに切る。", "油で炒め、しんなりしたら塩とこしょうで味を調える。"],
  },
  {
    name: "ふんわり塩炒り卵",
    ingredients: ["卵"],
    seasonings: ["油", "塩"],
    steps: ["卵を溶き、塩を混ぜる。", "油を熱したフライパンに流し入れ、混ぜながら火を通す。"],
  },
  {
    name: "ツナの温かいスープ",
    ingredients: ["ツナ缶"],
    seasonings: ["水", "塩", "こしょう"],
    steps: ["鍋に水と汁気を切ったツナを入れ、ほぐしながら温める。", "ひと煮立ちさせ、塩とこしょうで味を調える。"],
  },
  {
    name: "キャベツとツナの蒸し煮",
    ingredients: ["キャベツ", "ツナ缶"],
    seasonings: ["水", "塩"],
    steps: ["ざく切りにしたキャベツとツナを鍋に入れ、水を少量加える。", "ふたをしてキャベツがやわらかくなるまで蒸し、塩で味を調える。"],
  },
  {
    name: "ツナ卵チャーハン",
    ingredients: ["ご飯", "卵", "ツナ缶"],
    seasonings: ["油", "塩", "こしょう"],
    steps: ["油を熱し、溶き卵とご飯を入れてほぐしながら炒める。", "汁気を切ったツナを加え、全体に火が通ったら塩とこしょうで味を調える。"],
  },
  {
    name: "じゃがいもの塩焼き",
    ingredients: ["じゃがいも"],
    seasonings: ["油", "塩"],
    steps: ["じゃがいもの皮をむいて薄切りにする。", "油を熱したフライパンで両面を焼き、中まで火が通ったら塩を振る。"],
  },
  {
    name: "コーンと卵のスープ",
    ingredients: ["コーン缶", "卵"],
    seasonings: ["水", "塩"],
    steps: ["鍋に水と汁気を切ったコーンを入れて煮立たせる。", "溶き卵を回し入れ、卵に火が通ったら塩で味を調える。"],
  },
  {
    name: "トマトと豆のスープ",
    ingredients: ["トマト缶", "ミックスビーンズ缶"],
    seasonings: ["水", "塩", "こしょう"],
    steps: ["トマト缶と汁気を切った豆、水を鍋に入れる。", "トマトをつぶして煮込み、塩とこしょうで味を調える。"],
  },
  {
    name: "さばと玉ねぎの蒸し煮",
    ingredients: ["さば水煮缶", "玉ねぎ"],
    seasonings: ["水", "こしょう"],
    steps: ["薄切りの玉ねぎとさば缶を鍋に入れ、水を少量加える。", "ふたをして玉ねぎがやわらかくなるまで煮て、こしょうを振る。"],
  },
];

const aliases = new Map(Object.entries({
  "たまご": "卵", "タマゴ": "卵", "玉子": "卵", "鶏卵": "卵",
  "きゃべつ": "キャベツ",
  "つな缶": "ツナ缶", "ツナ": "ツナ缶", "ツナの缶詰": "ツナ缶", "ツナ缶詰": "ツナ缶",
  "ごはん": "ご飯", "御飯": "ご飯", "白ごはん": "ご飯", "パックご飯": "ご飯", "パックごはん": "ご飯",
  "ジャガイモ": "じゃがいも", "じゃが芋": "じゃがいも", "馬鈴薯": "じゃがいも",
  "こーん缶": "コーン缶", "コーンの缶詰": "コーン缶", "缶詰コーン": "コーン缶",
  "とまと缶": "トマト缶", "トマトの缶詰": "トマト缶", "カットトマト缶": "トマト缶",
  "ミックスビーンズの缶詰": "ミックスビーンズ缶",
  "サバ水煮缶": "さば水煮缶", "鯖水煮缶": "さば水煮缶", "さば缶（水煮）": "さば水煮缶",
  "たまねぎ": "玉ねぎ", "タマネギ": "玉ねぎ", "玉葱": "玉ねぎ",
}).map(([alias, canonical]) => [alias.normalize("NFKC"), canonical]));

const form = document.querySelector("#ingredients-form");
const fridge = document.querySelector("#fridge");
const pantry = document.querySelector("#pantry");
const result = document.querySelector("#result");
const redraw = document.querySelector("#redraw");
const emptyMessage = "抽選すると、ここに献立が表示されます。";
let candidates = [];
let currentRecipe = null;

function parseIngredients(...values) {
  return new Set(values.join("\n").normalize("NFKC").split(/[、,\r\n]/u)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => aliases.get(item) ?? item));
}

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function showMessage(message, type) {
  result.replaceChildren(element("p", message, `result-message ${type}`));
  redraw.hidden = true;
}

function draw(pool) {
  currentRecipe = pool[Math.floor(Math.random() * pool.length)];
  const { name, ingredients, seasonings, steps } = currentRecipe;
  const dish = element("article", "", "dish");
  const stepList = element("ol");
  stepList.append(...steps.map((step) => element("li", step)));
  dish.append(
    element("h3", name),
    element("h4", "材料"),
    element("p", [...ingredients, ...seasonings].join("、")),
    element("h4", "作り方"),
    stepList,
  );
  if (candidates.length === 1) {
    dish.append(element("p", "作れる献立は1品です", "count"));
  }
  result.replaceChildren(dish);
  redraw.hidden = candidates.length <= 1;
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const ingredients = parseIngredients(fridge.value, pantry.value);
  candidates = recipes.filter((recipe) => recipe.ingredients.every((item) => ingredients.has(item)));
  currentRecipe = null;
  if (ingredients.size === 0) {
    showMessage("食材を1つ以上入力してください", "notice");
  } else if (candidates.length === 0) {
    showMessage("入力した食材で作れる献立が見つかりません。食材を追加してもう一度お試しください", "notice");
  } else {
    draw(candidates);
  }
});

form.addEventListener("input", () => {
  if (result.firstElementChild?.classList.contains("empty")) return;
  candidates = [];
  currentRecipe = null;
  showMessage(emptyMessage, "empty");
});

redraw.addEventListener("click", () => {
  if (candidates.length > 1) {
    draw(candidates.filter((recipe) => recipe !== currentRecipe));
  }
});
