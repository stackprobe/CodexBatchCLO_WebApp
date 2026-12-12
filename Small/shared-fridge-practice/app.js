"use strict";

const exercise = {
  date: "2026-12-12",
  foods: [
    { id: "egg", name: "卵", icon: "🥚", stock: 3, unit: "個", date: "2026-12-12", reserve: 1, owner: "翌朝の当番" },
    { id: "rice", name: "ごはん", icon: "🍚", stock: 450, unit: "g", date: "2026-12-13", reserve: 0 },
    { id: "tofu", name: "豆腐", icon: "◻️", stock: 150, unit: "g", date: "2026-12-13", reserve: 150, owner: "翌朝の当番" },
    { id: "carrot", name: "にんじん", icon: "🥕", stock: 180, unit: "g", date: "2026-12-14", reserve: 60, owner: "夕食の当番" },
    { id: "cabbage", name: "キャベツ", icon: "🥬", stock: 300, unit: "g", date: "2026-12-15", reserve: 0 },
    { id: "onion", name: "玉ねぎ", icon: "🧅", stock: 2, unit: "個", date: "2026-12-17", reserve: 0 },
  ],
  meals: [
    { name: "卵とにんじんの炒飯", ingredients: { egg: 2, rice: 150, carrot: 30 } },
    { name: "キャベツの混ぜごはん", ingredients: { rice: 150, cabbage: 60, carrot: 30 } },
    { name: "豆腐と玉ねぎのスープ", ingredients: { tofu: 75, onion: 1 } },
  ],
};

const byId = (id) => document.getElementById(id);
const foodById = new Map(exercise.foods.map((food) => [food.id, food]));
const mealOptions = byId("meal-options");
const servingsField = byId("servings-field");
const servings = byId("servings");
const confirm = byId("confirm");
const estimate = byId("estimate");
const remaining = byId("remaining");
const shortage = byId("shortage");
const result = byId("result");
let selectedMeal = null;

function available(food) {
  return food.stock - food.reserve;
}

function quantity(food, amount) {
  return `${amount}${food.unit}`;
}

function daysUntil(date) {
  return (Date.parse(date) - Date.parse(exercise.date)) / 86_400_000;
}

function deadline(date) {
  const days = daysUntil(date);
  if (days === 0) return { label: "今日", style: "today" };
  if (days === 1) return { label: "明日", style: "tomorrow" };
  if (days === 2) return { label: "明後日", style: "" };
  return { label: days > 0 ? `${days}日後` : `${-days}日前`, style: "" };
}

function maximumServings(meal) {
  return Math.min(...Object.entries(meal.ingredients).map(([id, amount]) => {
    return Math.floor(available(foodById.get(id)) / amount);
  }));
}

function consumption(food, meal, count) {
  return (meal.ingredients[food.id] ?? 0) * count;
}

const [year, month, day] = exercise.date.split("-").map(Number);
byId("exercise-date").dateTime = exercise.date;
byId("exercise-date").textContent = `${year}年${month}月${day}日`;

byId("stock-list").innerHTML = exercise.foods.map((food) => {
  const due = deadline(food.date);
  const reserveText = food.reserve ? `取り置き ${quantity(food, food.reserve)}（${food.owner}）` : "取り置きなし";
  return `<article class="stock-card">
    <div class="stock-top"><span class="food-icon" aria-hidden="true">${food.icon}</span>
      <time class="deadline ${due.style}" datetime="${food.date}" aria-label="使い切りたい日 ${due.label}">${due.label}</time></div>
    <h3>${food.name}</h3>
    <p class="quantity">残量 <strong>${quantity(food, food.stock)}</strong></p>
    <p class="reserve">${reserveText}</p>
    <p class="available">使える量 <strong>${quantity(food, available(food))}</strong></p>
  </article>`;
}).join("");

mealOptions.insertAdjacentHTML("beforeend", exercise.meals.map((meal, index) => {
  const ingredients = Object.entries(meal.ingredients).map(([id, amount]) => {
    const food = foodById.get(id);
    return `${food.name} ${quantity(food, amount)}`;
  }).join(" ・ ");
  return `<label class="meal-option"><input type="radio" name="meal" value="${index}">
    <span><span class="meal-name">${meal.name}</span><span class="meal-ingredients">${ingredients}</span></span>
  </label>`;
}).join(""));

function showRemaining() {
  const count = Number(servings.value);
  remaining.innerHTML = exercise.foods.map((food) => {
    const left = food.stock - consumption(food, selectedMeal, count);
    return `<div><dt>${food.name}</dt><dd>${quantity(food, left)}（取り置き${quantity(food, food.reserve)}）</dd></div>`;
  }).join("");
}

mealOptions.addEventListener("change", (event) => {
  selectedMeal = exercise.meals[Number(event.target.value)];
  const max = maximumServings(selectedMeal);
  estimate.hidden = false;
  byId("capacity").textContent = `最大${max}人前`;
  servingsField.hidden = max === 0;
  shortage.hidden = max > 0;
  confirm.disabled = max === 0;
  servings.innerHTML = Array.from({ length: max }, (_, index) => {
    const count = index + 1;
    return `<option value="${count}">${count}人前</option>`;
  }).join("");
  if (max > 0) {
    shortage.textContent = "";
    showRemaining();
    return;
  }
  remaining.replaceChildren();
  const missing = Object.entries(selectedMeal.ingredients).flatMap(([id, amount]) => {
    const food = foodById.get(id);
    const shortBy = amount - available(food);
    return shortBy > 0 ? [`${food.name}が${quantity(food, shortBy)}`] : [];
  });
  shortage.textContent = `1人前を作るには、${missing.join("、")}不足しています。`;
});

servings.addEventListener("change", showRemaining);

function usageStatus(usable, used) {
  if (usable === 0) return "使える分なし";
  if (used === 0) return "使わなかった";
  if (used === usable) return "使い切った";
  return "一部使った";
}

confirm.addEventListener("click", () => {
  const count = Number(servings.value);
  if (!selectedMeal || !Number.isInteger(count) || count < 1 || count > maximumServings(selectedMeal)) return;

  byId("result-meal").textContent = `${selectedMeal.name}を${count}人前作りました。`;
  const urgent = exercise.foods.filter((food) => [0, 1].includes(daysUntil(food.date)));
  byId("urgent-result").innerHTML = urgent.map((food) => {
    const usable = available(food);
    const used = consumption(food, selectedMeal, count);
    return `<li><strong>${food.name}（${deadline(food.date).label}）</strong> ${usageStatus(usable, used)}
      <span>使用量 ${quantity(food, used)} ・ 使える残り ${quantity(food, usable - used)}</span></li>`;
  }).join("");
  const reserved = exercise.foods.filter((food) => food.reserve > 0);
  byId("reserve-heading").textContent = "すべての取り置きを確保できました";
  byId("reserve-result").innerHTML = reserved.map((food) => {
    const left = food.stock - consumption(food, selectedMeal, count);
    return `<li><strong>${food.name} ${quantity(food, food.reserve)}を確保</strong>
      <span>${food.owner}の分 ・ 調理後の残量 ${quantity(food, left)}</span></li>`;
  }).join("");

  mealOptions.disabled = true;
  servings.disabled = true;
  confirm.disabled = true;
  result.hidden = false;
  byId("result-title").focus();
});

function resetExercise() {
  selectedMeal = null;
  mealOptions.disabled = false;
  for (const input of mealOptions.querySelectorAll("input")) input.checked = false;
  servings.disabled = false;
  servings.replaceChildren();
  confirm.disabled = true;
  estimate.hidden = true;
  byId("capacity").textContent = "";
  shortage.textContent = "";
  shortage.hidden = true;
  servingsField.hidden = true;
  remaining.replaceChildren();
  result.hidden = true;
  byId("result-meal").textContent = "";
  byId("reserve-heading").textContent = "取り置き";
  byId("urgent-result").replaceChildren();
  byId("reserve-result").replaceChildren();
}

byId("reset").addEventListener("click", () => {
  resetExercise();
  mealOptions.querySelector("input").focus();
});

window.addEventListener("pageshow", resetExercise);
