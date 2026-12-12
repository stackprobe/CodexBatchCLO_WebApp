"use strict";

const form = document.querySelector("#meal-form");
const template = document.querySelector("#ingredient-template");
const containers = {
  stock: document.querySelector("#stock-rows"),
  recipe: document.querySelector("#recipe-rows"),
};
const labels = { stock: "手持ちの食材", recipe: "献立に必要な材料" };
const status = document.querySelector("#status");
const leftovers = document.querySelector("#leftovers");
const shortages = document.querySelector("#shortages");
const timing = document.querySelector("#timing");
const recipeError = document.querySelector("#recipe-error");
const estimate = document.querySelector("#estimate");
const limit = document.querySelector("#limit");
const zero = { digits: 0n, scale: 0 };
let nextRowId = 0;

function labelRows(kind) {
  Array.from(containers[kind].children).forEach((row, index) => {
    const label = `${labels[kind]} ${index + 1}行目`;
    row.querySelector("legend").textContent = label;
    row.querySelector("[data-remove]").setAttribute("aria-label", `${label}を削除`);
  });
}

function addRow(kind, focus = false) {
  const row = template.content.firstElementChild.cloneNode(true);
  const rowId = ++nextRowId;
  const amount = row.querySelector('[data-field="amount"]');

  row.classList.add(kind);
  if (kind === "recipe") {
    row.querySelector(".use-up").remove();
  }

  row.querySelectorAll("[data-label]").forEach((label) => {
    const field = label.dataset.label;
    const input = row.querySelector(`[data-field="${field}"]`);
    const error = row.querySelector(`[data-error="${field}"]`);
    input.id = `row-${rowId}-${field}`;
    error.id = `${input.id}-error`;
    label.htmlFor = input.id;
    input.setAttribute("aria-describedby", error.id);
  });
  row.querySelector('[data-label="amount"]').textContent = kind === "stock" ? "手持ち量" : "必要量";
  amount.placeholder = kind === "stock" ? "例 150" : "例 100";
  if (kind === "stock") amount.min = "0";

  containers[kind].append(row);
  labelRows(kind);
  if (focus) row.querySelector("[data-field]").focus();
}

function showError(input, message) {
  const error = document.getElementById(input.getAttribute("aria-describedby"));
  input.setAttribute("aria-invalid", "true");
  error.textContent = message;
  error.hidden = false;
}

function clearErrors() {
  form.querySelectorAll('[aria-invalid="true"]').forEach((input) => input.removeAttribute("aria-invalid"));
  form.querySelectorAll(".error:not([hidden])").forEach((error) => {
    error.hidden = true;
    error.textContent = "";
  });
}

function resetResults(message) {
  [leftovers, shortages, timing].forEach((result) => {
    result.textContent = "—";
    delete result.dataset.state;
  });
  status.textContent = message;
}

function handleEdit() {
  clearErrors();
  resetResults("入力を変更しました。献立を点検してください。");
}

// Keep base-10 quantities exact when summing duplicate rows and subtracting totals.
function readDecimal(input) {
  const numeric = input.valueAsNumber;
  if (!Number.isFinite(numeric)) return null;

  const [mantissa, exponent = "0"] = input.value.toLowerCase().split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  const coefficient = (whole + fraction).replace(/0+$/, "");
  if (numeric === 0) return /[1-9]/.test(coefficient) ? null : zero;

  const trailingZeros = whole.length + fraction.length - coefficient.length;
  const scale = fraction.length - Number(exponent) - trailingZeros;
  const digits = BigInt(coefficient);
  return scale < 0 ? { digits: digits * 10n ** BigInt(-scale), scale: 0 } : { digits, scale };
}

function combine(first, second, subtract = false) {
  const scale = Math.max(first.scale, second.scale);
  const left = first.digits * 10n ** BigInt(scale - first.scale);
  const right = second.digits * 10n ** BigInt(scale - second.scale);
  return { digits: subtract ? left - right : left + right, scale };
}

function formatDecimal({ digits, scale }) {
  const text = digits.toString();
  if (!scale) return text;
  const padded = text.padStart(scale + 1, "0");
  const fraction = padded.slice(-scale).replace(/0+$/, "");
  return fraction ? `${padded.slice(0, -scale)}.${fraction}` : padded.slice(0, -scale);
}

function readIngredients(kind) {
  const rows = [];
  for (const row of containers[kind].children) {
    const nameInput = row.querySelector('[data-field="name"]');
    const unitInput = row.querySelector('[data-field="unit"]');
    const amountInput = row.querySelector('[data-field="amount"]');
    const name = nameInput.value.trim();
    const unit = unitInput.value.trim();
    const useUp = row.querySelector('[data-field="use-up"]')?.checked ?? false;

    if (!name && !unit && !amountInput.value && !amountInput.validity.badInput && !useUp) continue;

    const quantity = readDecimal(amountInput);
    if (!name) showError(nameInput, "食材名を入力してください。");
    if (!unit) showError(unitInput, "単位を入力してください。");
    if (!quantity || quantity.digits < 0n || (kind === "recipe" && quantity.digits === 0n)) {
      const range = kind === "stock" ? "0以上" : "0より大きい";
      showError(amountInput, `${range}の数値を入力してください。`);
    }
    rows.push({ name, unit, quantity, useUp, unitInput });
  }
  return rows;
}

function readTime(input) {
  const number = readDecimal(input);
  if (!number || number.scale !== 0 || number.digits < 1n) {
    showError(input, "1以上の整数を入力してください。");
    return null;
  }
  return number.digits;
}

function groupIngredients(rows) {
  const groups = new Map();
  for (const { name, unit, quantity, useUp } of rows) {
    if (!groups.has(name)) groups.set(name, new Map());
    const units = groups.get(name);
    const previous = units.get(unit);
    units.set(unit, {
      quantity: combine(previous?.quantity ?? zero, quantity),
      useUp: Boolean(previous?.useUp || useUp),
    });
  }
  return groups;
}

function markUnitMismatches(rows, otherGroups) {
  for (const { name, unit, unitInput } of rows) {
    const otherUnits = otherGroups.get(name);
    if (otherUnits && !otherUnits.has(unit)) {
      showError(unitInput, "同じ食材の単位を両方の欄でそろえてください。");
    }
  }
}

function findDifferences(first, second, onlyUseUp = false) {
  const differences = [];
  for (const [name, units] of first) {
    for (const [unit, { quantity, useUp }] of units) {
      if (onlyUseUp && !useUp) continue;
      const other = second.get(name)?.get(unit)?.quantity ?? zero;
      const difference = combine(quantity, other, true);
      if (difference.digits > 0n) differences.push({ name, unit, difference });
    }
  }
  return differences;
}

function showDifferences(result, differences, emptyMessage) {
  result.dataset.state = differences.length ? "attention" : "ok";
  if (!differences.length) {
    result.textContent = emptyMessage;
    return;
  }

  const list = document.createElement("ul");
  for (const { name, unit, difference } of differences) {
    const item = document.createElement("li");
    const nameText = document.createElement("span");
    const amountText = document.createElement("span");
    nameText.textContent = name;
    amountText.textContent = `${formatDecimal(difference)} ${unit}`;
    item.append(nameText, amountText);
    list.append(item);
  }
  result.replaceChildren(list);
}

function showInvalid(message, firstField) {
  resetResults(message);
  firstField.focus();
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  clearErrors();
  const stockRows = readIngredients("stock");
  const recipeRows = readIngredients("recipe");
  const estimatedMinutes = readTime(estimate);
  const limitMinutes = readTime(limit);

  if (!recipeRows.length) {
    const message = "献立に必要な材料を1行以上入力してください。";
    const recipeName = containers.recipe.querySelector('[data-field="name"]');
    if (recipeName) {
      showError(recipeName, message);
    } else {
      recipeError.textContent = message;
      recipeError.hidden = false;
    }
  }

  const firstInvalid = form.querySelector('[aria-invalid="true"], #recipe-error:not([hidden])');
  if (firstInvalid) {
    const firstField = firstInvalid === recipeError
      ? form.querySelector('[data-add="recipe"]')
      : firstInvalid;
    showInvalid("入力欄の案内を確認してください。", firstField);
    return;
  }

  const stock = groupIngredients(stockRows);
  const recipe = groupIngredients(recipeRows);
  markUnitMismatches(stockRows, recipe);
  markUnitMismatches(recipeRows, stock);
  const mismatchedUnit = form.querySelector('[aria-invalid="true"]');
  if (mismatchedUnit) {
    showInvalid("食材の単位をそろえてから、再点検してください。", mismatchedUnit);
    return;
  }

  const remaining = findDifferences(stock, recipe, true);
  const missing = findDifferences(recipe, stock);
  const overtime = estimatedMinutes - limitMinutes;
  showDifferences(leftovers, remaining, "使い残しなし");
  showDifferences(shortages, missing, "不足なし");
  timing.textContent = overtime > 0n ? `上限を${overtime}分超過` : "上限以内";
  timing.dataset.state = overtime > 0n ? "attention" : "ok";
  status.textContent = "点検が完了しました。";
});

form.addEventListener("input", handleEdit);
form.addEventListener("click", (event) => {
  const addButton = event.target.closest("[data-add]");
  if (addButton) {
    addRow(addButton.dataset.add, true);
    handleEdit();
    return;
  }

  const removeButton = event.target.closest("[data-remove]");
  if (removeButton) {
    const row = removeButton.closest(".ingredient-row");
    const kind = row.classList.contains("stock") ? "stock" : "recipe";
    const neighbor = row.nextElementSibling ?? row.previousElementSibling;
    row.remove();
    labelRows(kind);
    handleEdit();
    const nextFocus = neighbor?.querySelector("[data-remove]") ?? form.querySelector(`[data-add="${kind}"]`);
    nextFocus.focus();
  }
});

addRow("stock");
addRow("stock");
addRow("recipe");
