"use strict";

const find = (id) => document.getElementById(id);
const board = find("board");
const list = find("furniture-list");
const positionForm = find("position-form");
const editForm = find("edit-form");
const furniture = [];
const views = new Map();
const sides = [
  ["left", "左"],
  ["right", "右"],
  ["back", "奥"],
  ["front", "手前"],
];

// Keep measurements as integer tenths so touching edges compare exactly.
const measurementLimit = Math.floor(Number.MAX_SAFE_INTEGER / 8);
let room = null;
let selected = null;
let nextNumber = 1;
let drawing = null;
let drag = null;

function cm(value) {
  const digits = String(Math.abs(value)).padStart(2, "0");
  const whole = digits.slice(0, -1);
  const fraction = digits.endsWith("0") ? "" : "." + digits.slice(-1);
  return (value < 0 ? "-" : "") + whole + fraction;
}

function withUnit(value) {
  return cm(value).replace(/^-/, "−") + " cm";
}

function showError(input, message = "") {
  find(input.id + "-error").textContent = message;
  if (message) {
    input.setAttribute("aria-invalid", "true");
  } else {
    input.removeAttribute("aria-invalid");
  }
}

function measurement(input, isPosition = false) {
  const value = input.value.normalize("NFKC").trim().replace(/^−/, "-");
  const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(value);
  let message = "";
  let units;

  if (!value) {
    message = "値を入力してください。";
  } else if (!match || !(match[2] || match[3])) {
    message = "数値を入力してください。";
  } else if (/[1-9]/.test((match[3] || "").slice(1))) {
    message = "0.1 cm 単位で入力してください。";
  } else {
    units = Number((match[2] || "0") + (match[3]?.[0] || "0"));
    if (match[1] === "-") units = -units;
    if (Math.abs(units) > measurementLimit) {
      message = "入力できる範囲を超えています。";
    } else if (!isPosition && units <= 0) {
      message = "0.1 cm 以上を入力してください。";
    }
  }

  showError(input, message);
  return message ? null : units;
}

function readSize(prefix) {
  const widthInput = find(prefix + "-width");
  const depthInput = find(prefix + "-depth");
  const width = measurement(widthInput);
  const depth = measurement(depthInput);
  if (width === null || depth === null) {
    (width === null ? widthInput : depthInput).focus();
    return null;
  }
  return { width, depth };
}

function dimensions(item) {
  return item.rotated
    ? { width: item.depth, depth: item.width }
    : { width: item.width, depth: item.depth };
}

function inspectLayout() {
  const records = furniture.map((item) => {
    const { width, depth } = dimensions(item);
    const margins = {
      left: item.x,
      right: room.width - item.x - width,
      back: item.y,
      front: room.depth - item.y - depth,
    };
    return {
      item,
      width,
      depth,
      margins,
      outside: sides.filter(([side]) => margins[side] < 0),
      overlaps: [],
    };
  });
  const pairs = [];
  for (let i = 0; i < records.length; i += 1) {
    const a = records[i];
    for (let j = i + 1; j < records.length; j += 1) {
      const b = records[j];
      if (a.item.x < b.item.x + b.width && b.item.x < a.item.x + a.width &&
          a.item.y < b.item.y + b.depth && b.item.y < a.item.y + a.depth) {
        a.overlaps.push(b.item);
        b.overlaps.push(a.item);
        pairs.push([a.item, b.item]);
      }
    }
  }
  return { records, pairs };
}

function createView(item) {
  const row = document.createElement("li");
  const listButton = document.createElement("button");
  listButton.type = "button";
  const name = document.createElement("span");
  const size = document.createElement("small");
  const issues = document.createElement("small");
  issues.className = "item-issues";
  listButton.append(name, size, issues);
  listButton.addEventListener("click", () => select(item));
  row.append(listButton);
  list.append(row);

  const piece = document.createElement("button");
  piece.type = "button";
  piece.className = "piece";
  const pieceName = document.createElement("span");
  piece.append(pieceName);
  piece.addEventListener("click", () => select(item));
  piece.addEventListener("pointerdown", (event) => startDrag(event, item));
  piece.addEventListener("pointermove", moveDrag);
  piece.addEventListener("pointerup", endDrag);
  piece.addEventListener("pointercancel", endDrag);
  piece.addEventListener("lostpointercapture", endDrag);
  find("furniture-layer").append(piece);

  views.set(item, { row, listButton, name, size, issues, piece, pieceName });
}

function place(element, x, y, width, height) {
  element.style.left = x + "px";
  element.style.top = y + "px";
  element.style.width = width + "px";
  element.style.height = height + "px";
}

function draw() {
  if (!room) return;
  if (!drag) {
    let left = 0;
    let top = 0;
    let right = room.width;
    let bottom = room.depth;
    for (const item of furniture) {
      const { width, depth } = dimensions(item);
      left = Math.min(left, item.x);
      top = Math.min(top, item.y);
      right = Math.max(right, item.x + width);
      bottom = Math.max(bottom, item.y + depth);
    }
    const scale = Math.min(
      Math.max(1, board.clientWidth - 82) / (right - left),
      Math.max(1, board.clientHeight - 100) / (bottom - top),
    );
    drawing = {
      scale,
      x: (board.clientWidth - (right - left) * scale) / 2 - left * scale,
      y: (board.clientHeight - (bottom - top) * scale) / 2 - top * scale,
    };
  }

  const { x, y, scale } = drawing;
  place(find("room-shape"), x, y, room.width * scale, room.depth * scale);
  const widthLabel = find("axis-width");
  widthLabel.textContent = withUnit(room.width);
  widthLabel.style.left = x + room.width * scale / 2 + "px";
  widthLabel.style.top = y - 3 + "px";
  const depthLabel = find("axis-depth");
  depthLabel.textContent = withUnit(room.depth);
  depthLabel.style.left = x - 13 + "px";
  depthLabel.style.top = y + room.depth * scale / 2 + "px";

  for (const item of furniture) {
    const { width, depth } = dimensions(item);
    const view = views.get(item);
    place(view.piece, x + item.x * scale, y + item.y * scale, width * scale, depth * scale);
    view.pieceName.hidden = width * scale < 26 || depth * scale < 17;
  }
}

function render() {
  const { records, pairs } = inspectLayout();
  const warnings = [];
  for (const { item, width, depth, margins, outside, overlaps } of records) {
    const view = views.get(item);
    const issueTypes = [];
    if (outside.length) {
      issueTypes.push("はみ出し");
      const edges = outside.map(([side, label]) => label + " " + withUnit(margins[side]));
      warnings.push("はみ出し　" + item.name + "（" + edges.join("、") + "）");
    }
    if (overlaps.length) issueTypes.push("重なり");
    const issueText = issueTypes.join("・");
    view.name.textContent = item.name;
    view.size.textContent = cm(width) + " × " + cm(depth) + " cm";
    view.issues.textContent = issueText;
    view.issues.hidden = !issueText;
    view.pieceName.textContent = item.name;
    view.piece.setAttribute("aria-label", issueText ? item.name + "、" + issueText : item.name);
    view.piece.classList.toggle("problem", Boolean(issueText));
    view.piece.setAttribute("aria-pressed", String(item === selected));
    view.listButton.setAttribute("aria-pressed", String(item === selected));
  }
  for (const [a, b] of pairs) warnings.push("重なり　" + a.name + " と " + b.name);

  const verdict = find("verdict");
  const piecesFit = Boolean(furniture.length && !warnings.length);
  verdict.classList.toggle("ok", piecesFit);
  verdict.classList.toggle("warning", Boolean(warnings.length));
  const verdictText = !furniture.length ? "家具を追加してください"
    : piecesFit ? "配置できます" : "配置に問題があります";
  if (find("verdict-text").textContent !== verdictText) {
    find("verdict-text").textContent = verdictText;
    find("verdict-icon").textContent = !furniture.length ? "i" : piecesFit ? "✓" : "!";
  }
  const issueList = find("issues");
  issueList.hidden = !warnings.length;
  issueList.replaceChildren(...warnings.map((warning) => {
    const issue = document.createElement("li");
    issue.textContent = warning;
    return issue;
  }));

  const record = records.find(({ item }) => item === selected);
  for (const [side] of sides) {
    const output = find("margin-" + side);
    output.textContent = record ? withUnit(record.margins[side]) : "—";
    output.classList.toggle("negative", Boolean(record && record.margins[side] < 0));
  }
  find("margin-selection").textContent = selected?.name || "家具を選択すると表示されます";
  find("count").textContent = furniture.length + " 点";
  list.hidden = !furniture.length;
  find("list-actions").hidden = !selected;
  find("rotate").disabled = !selected;
  positionForm.hidden = !selected;
  find("empty-plan").hidden = Boolean(furniture.length);
  draw();
}

function updatePositionFields() {
  if (!selected) return;
  for (const direction of ["x", "y"]) {
    const input = find("position-" + direction);
    input.value = cm(selected[direction]);
    showError(input);
  }
}

function closeEdit() {
  editForm.hidden = true;
  find("edit-toggle").setAttribute("aria-expanded", "false");
}

function select(item) {
  if (item === selected) return;
  selected = item;
  closeEdit();
  updatePositionFields();
  render();
}

function startDrag(event, item) {
  if (event.button !== 0 || !event.isPrimary || drag) return;
  if (positionForm.contains(document.activeElement)) document.activeElement.blur();
  select(item);
  drag = {
    item,
    pointer: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    x: item.x,
    y: item.y,
  };
  event.currentTarget.setPointerCapture(event.pointerId);
}

function moveDrag(event) {
  if (!drag || event.pointerId !== drag.pointer) return;
  const x = drag.x + Math.round((event.clientX - drag.startX) / drawing.scale);
  const y = drag.y + Math.round((event.clientY - drag.startY) / drawing.scale);
  drag.item.x = Math.max(-measurementLimit, Math.min(measurementLimit, x));
  drag.item.y = Math.max(-measurementLimit, Math.min(measurementLimit, y));
  updatePositionFields();
  render();
}

function endDrag(event) {
  if (!drag || event.pointerId !== drag.pointer) return;
  drag = null;
  draw();
}

find("room-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const size = readSize("room");
  if (!size) return;
  room = size;
  find("room-width").value = cm(room.width);
  find("room-depth").value = cm(room.depth);
  const current = find("room-current");
  current.textContent = "設定済み　" + cm(room.width) + " × " + cm(room.depth) + " cm";
  current.hidden = false;
  find("add-fields").disabled = false;
  find("add-note").hidden = true;
  find("room-shape").hidden = false;
  find("axis-width").hidden = false;
  find("axis-depth").hidden = false;
  board.classList.add("has-room");
  find("empty-title").textContent = "家具を追加してください";
  find("empty-detail").textContent = "追加した家具は、設置範囲の左奥に表示されます。";
  render();
});

find("add-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!room) return;
  const size = readSize("add");
  if (!size) return;
  const number = nextNumber++;
  const name = find("add-name").value.trim() || "家具" + number;
  const item = { ...size, number, name, x: 0, y: 0, rotated: false };
  furniture.push(item);
  createView(item);
  select(item);
  event.currentTarget.reset();
});

find("edit-toggle").addEventListener("click", () => {
  if (!editForm.hidden) {
    closeEdit();
    return;
  }
  find("edit-name").value = selected.name;
  const { width, depth } = dimensions(selected);
  find("edit-width").value = cm(width);
  find("edit-depth").value = cm(depth);
  showError(find("edit-width"));
  showError(find("edit-depth"));
  editForm.hidden = false;
  find("edit-toggle").setAttribute("aria-expanded", "true");
  find("edit-name").focus();
});

editForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!selected) return;
  const size = readSize("edit");
  if (!size) return;
  const name = find("edit-name").value.trim() || "家具" + selected.number;
  selected.width = selected.rotated ? size.depth : size.width;
  selected.depth = selected.rotated ? size.width : size.depth;
  selected.name = name;
  closeEdit();
  render();
  find("edit-toggle").focus();
});

find("edit-cancel").addEventListener("click", () => {
  closeEdit();
  find("edit-toggle").focus();
});

find("delete").addEventListener("click", () => {
  const index = furniture.indexOf(selected);
  if (index < 0) return;
  const view = views.get(selected);
  view.row.remove();
  view.piece.remove();
  views.delete(selected);
  furniture.splice(index, 1);
  select(furniture[index] || furniture[index - 1] || null);
  if (selected) views.get(selected).listButton.focus();
  else find("add-name").focus();
});

find("rotate").addEventListener("click", () => {
  if (!selected) return;
  selected.rotated = !selected.rotated;
  render();
});

function updatePosition(input) {
  if (!selected) return;
  const value = measurement(input, true);
  if (value === null) return;
  const direction = input.id.slice(-1);
  selected[direction] = value;
  input.value = cm(value);
  render();
}

for (const direction of ["x", "y"]) {
  const input = find("position-" + direction);
  input.addEventListener("change", () => updatePosition(input));
  input.addEventListener("keydown", (event) => {
    if (event.isComposing || event.key !== "Enter") return;
    event.preventDefault();
    updatePosition(input);
  });
}
positionForm.addEventListener("submit", (event) => event.preventDefault());
new ResizeObserver(draw).observe(board);
