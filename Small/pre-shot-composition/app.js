"use strict";

const storageKey = "composition-check.candidates";
const byId = (id) => document.getElementById(id);
const editor = byId("editor");
const form = byId("candidate-form");
const subjectInput = byId("subject");
const lightInput = byId("light");
const backgroundInput = byId("background");
const preview = byId("preview");
const listError = byId("list-error");
const formError = byId("form-error");
const orientationInput = form.elements.namedItem("orientation");
const clamp = (value) => Math.min(1, Math.max(0, value));

let candidates = [];
let editingIndex = -1;
let draftPosition = null;

function setMessage(element, message = "") {
  element.textContent = message;
  element.hidden = !message;
}

function loadCandidates() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved !== null) {
      const parsed = JSON.parse(saved);
      if (!Array.isArray(parsed)) throw new TypeError("Invalid candidate list");
      candidates = parsed.filter((candidate) => typeof candidate?.subject === "string" && candidate.subject.trim());
      if (candidates.length !== parsed.length) {
        setMessage(listError, "一部の撮影候補を読み込めませんでした。");
      }
    }
  } catch {
    setMessage(listError, "保存した撮影候補を読み込めませんでした。ブラウザの保存設定を確認してください。");
  }
}

function saveCandidates(next, errorElement) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    setMessage(errorElement, "撮影候補を保存できませんでした。ブラウザの保存設定や空き容量を確認して、もう一度お試しください。");
    return false;
  }
  candidates = next;
  setMessage(errorElement);
  setMessage(listError);
  return true;
}

function readPosition(position) {
  if (!Number.isFinite(position?.x) || !Number.isFinite(position?.y)) return null;
  return { x: clamp(position.x), y: clamp(position.y) };
}

function drawFrame(frame, orientation, position) {
  frame.classList.toggle("portrait", orientation !== "landscape");
  frame.classList.toggle("landscape", orientation === "landscape");
  const marker = frame.querySelector(".marker");
  marker.hidden = !position;
  if (position) {
    marker.style.left = `${position.x * 100}%`;
    marker.style.top = `${position.y * 100}%`;
  }
}

function renderCandidates(focusIndex = -1, focusSelector = ".edit") {
  const wanted = byId("wanted");
  const taken = byId("taken");
  wanted.replaceChildren();
  taken.replaceChildren();
  let takenCount = 0;
  let focusTarget;

  candidates.forEach((candidate, index) => {
    const card = byId("candidate-template").content.firstElementChild.cloneNode(true);
    card.querySelector("h4").textContent = candidate.subject;
    const orientationLabel = candidate.orientation === "landscape" ? "横長" : "縦長";
    card.querySelector('[data-field="orientation"]').textContent = orientationLabel;
    card.querySelector('[data-field="light"]').textContent = candidate.light || "未指定";
    card.querySelector('[data-field="background"]').textContent = candidate.background || "未指定";
    const frame = card.querySelector(".frame");
    frame.setAttribute("role", "img");
    const position = readPosition(candidate.position);
    const positionLabel = position
      ? `左から ${Math.round(position.x * 100)}%、上から ${Math.round(position.y * 100)}%`
      : "位置は未指定";
    frame.setAttribute("aria-label", `構図プレビュー（${orientationLabel}、${positionLabel}）`);
    drawFrame(frame, candidate.orientation, position);

    const edit = card.querySelector(".edit");
    edit.addEventListener("click", () => openEditor(index));
    const state = card.querySelector(".state-button");
    state.textContent = candidate.taken ? "撮りたいに戻す" : "撮影済みにする";
    state.addEventListener("click", () => toggleState(index));

    if (candidate.taken) {
      taken.append(card);
      takenCount++;
    } else {
      wanted.append(card);
    }
    if (index === focusIndex) focusTarget = card.querySelector(focusSelector);
  });

  byId("wanted-count").textContent = `${candidates.length - takenCount} 件`;
  byId("taken-count").textContent = `${takenCount} 件`;
  byId("progress").textContent = `${candidates.length} 件中 ${takenCount} 件撮影済み`;
  byId("empty").hidden = candidates.length > 0;
  focusTarget?.focus();
}

function updatePreview() {
  drawFrame(preview, orientationInput.value, draftPosition);
  byId("position-status").textContent = draftPosition
    ? `左から ${Math.round(draftPosition.x * 100)}%、上から ${Math.round(draftPosition.y * 100)}%`
    : "未指定";
  byId("clear-position").disabled = !draftPosition;
}

function openEditor(index = -1) {
  editingIndex = index;
  const candidate = candidates[index];
  byId("editor-title").textContent = candidate ? "撮影候補を編集" : "撮影候補を追加";
  subjectInput.value = candidate?.subject ?? "";
  subjectInput.setCustomValidity("");
  lightInput.value = candidate?.light ?? "";
  backgroundInput.value = candidate?.background ?? "";
  orientationInput.value = candidate?.orientation === "landscape" ? "landscape" : "portrait";
  draftPosition = readPosition(candidate?.position);
  setMessage(formError);
  updatePreview();
  editor.showModal();
  editor.scrollTop = 0;
}

function toggleState(index) {
  const candidate = candidates[index];
  const next = candidates.slice();
  next[index] = { ...candidate, taken: !candidate.taken };
  if (saveCandidates(next, listError)) renderCandidates(index, ".state-button");
}

byId("add").addEventListener("click", () => openEditor());
byId("empty-add").addEventListener("click", () => openEditor());
byId("cancel").addEventListener("click", () => editor.close());
byId("close").addEventListener("click", () => editor.close());

subjectInput.addEventListener("input", () => subjectInput.setCustomValidity(""));
subjectInput.addEventListener("invalid", () => {
  if (!subjectInput.value.trim()) subjectInput.setCustomValidity("主役を入力してください。");
});
form.addEventListener("change", (event) => {
  if (event.target.name === "orientation") updatePreview();
});

preview.addEventListener("click", (event) => {
  if (event.detail === 0) {
    draftPosition ??= { x: 0.5, y: 0.5 };
  } else {
    const rect = preview.getBoundingClientRect();
    draftPosition = {
      x: clamp((event.clientX - rect.left) / rect.width),
      y: clamp((event.clientY - rect.top) / rect.height)
    };
  }
  updatePreview();
});

preview.addEventListener("keydown", (event) => {
  const directions = new Map([
    ["ArrowLeft", [-1, 0]], ["ArrowRight", [1, 0]],
    ["ArrowUp", [0, -1]], ["ArrowDown", [0, 1]]
  ]);
  const direction = directions.get(event.key);
  if (!direction) return;
  event.preventDefault();
  const { x, y } = draftPosition ?? { x: 0.5, y: 0.5 };
  draftPosition = { x: clamp(x + direction[0] * 0.05), y: clamp(y + direction[1] * 0.05) };
  updatePreview();
});

byId("clear-position").addEventListener("click", () => {
  draftPosition = null;
  preview.focus();
  updatePreview();
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const subject = subjectInput.value.trim();
  if (!subject) {
    subjectInput.setCustomValidity("主役を入力してください。");
    subjectInput.reportValidity();
    return;
  }

  const candidate = {
    subject,
    orientation: orientationInput.value,
    light: lightInput.value.trim(),
    background: backgroundInput.value.trim(),
    position: draftPosition,
    taken: candidates[editingIndex]?.taken ?? false
  };
  const index = editingIndex < 0 ? candidates.length : editingIndex;
  const next = candidates.slice();
  next[index] = candidate;
  if (saveCandidates(next, formError)) {
    editor.close();
    renderCandidates(index);
  }
});

loadCandidates();
renderCandidates();
