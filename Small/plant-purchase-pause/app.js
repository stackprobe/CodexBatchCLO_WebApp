"use strict";

const storageKey = "happa-shopping-wait-v1";
const waitTime = 24 * 60 * 60 * 1000;
const timestampFormat = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric", month: "numeric", day: "numeric",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
});
const statusLabels = {
  pending: "保留中",
  ready: "見直し可能",
  bought: "購入",
  skipped: "見送り"
};

const form = document.querySelector("#candidate-form");
const list = document.querySelector("#candidate-list");
const template = document.querySelector("#candidate-template");
const count = document.querySelector("#candidate-count");
const storageError = document.querySelector("#storage-error");
const announcement = document.querySelector("#announcement");
const monthTitle = document.querySelector("#month-title");
const calendarDays = document.querySelector("#calendar-days");
const recordToday = document.querySelector("#record-today");
const undoToday = document.querySelector("#undo-today");

let state = { candidates: [], observations: [] };
let storageReadFailed = false;
let today = new Date();
let visibleMonth = firstOfMonth(today);
const candidateViews = [];

try {
  const saved = localStorage.getItem(storageKey);
  if (saved !== null) {
    const restored = JSON.parse(saved);
    if (!Array.isArray(restored?.candidates) || !restored.candidates.every(isSavedCandidate) ||
        !Array.isArray(restored?.observations)) {
      throw new Error("Invalid saved data");
    }
    state = restored;
  }
} catch {
  storageReadFailed = true;
  showStorageError("保存した記録を読み込めませんでした。ブラウザーの保存設定を確認し、ページを再読み込みしてください。");
}

function isSavedCandidate(candidate) {
  return candidate !== null && typeof candidate === "object" &&
    typeof candidate.plant === "string" && typeof candidate.reason === "string" &&
    typeof candidate.price === "string" && /^[1-9][0-9]*$/.test(candidate.price) &&
    isSavedTimestamp(candidate.reviewAt) &&
    (candidate.result === undefined ||
      ((candidate.result === "bought" || candidate.result === "skipped") &&
        isSavedTimestamp(candidate.decidedAt)));
}

function isSavedTimestamp(timestamp) {
  return Number.isFinite(timestamp) && Number.isFinite(new Date(timestamp).getTime());
}

function showStorageError(message) {
  storageError.textContent = message;
  storageError.hidden = false;
}

function save(nextState) {
  try {
    if (storageReadFailed) throw new Error("Saved data could not be read");
    localStorage.setItem(storageKey, JSON.stringify(nextState));
  } catch {
    showStorageError("変更を保存できませんでした。ブラウザーの保存設定や空き容量を確認してください。");
    storageError.scrollIntoView({ block: "nearest" });
    return false;
  }
  state = nextState;
  storageError.hidden = true;
  return true;
}

function setFieldError(field, message) {
  const error = document.getElementById(field.id + "-error");
  error.textContent = message;
  error.hidden = !message;
  if (message) field.setAttribute("aria-invalid", "true");
  else field.removeAttribute("aria-invalid");
}

function announce(message) {
  announcement.textContent = message;
}

form.addEventListener("input", (event) => {
  if (event.target.hasAttribute("aria-invalid")) setFieldError(event.target, "");
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const plantField = form.elements.namedItem("plant");
  const priceField = form.elements.namedItem("price");
  const reasonField = form.elements.namedItem("reason");
  const plant = plantField.value.trim();
  const price = priceField.value.trim().replace(/[０-９]/g, (digit) =>
    String(digit.charCodeAt(0) - "０".charCodeAt(0))
  ).replace(/^0+/, "");
  const reason = reasonField.value.trim();
  const checks = [
    [plantField, plant ? "" : "植物名を入力してください。"],
    [priceField, /^[0-9]+$/.test(price) ? "" : "価格は1円以上の整数で入力してください。"],
    [reasonField, reason ? "" : "欲しくなった理由を入力してください。"]
  ];
  for (const [field, message] of checks) setFieldError(field, message);
  const firstError = checks.find(([, message]) => message);
  if (firstError) {
    firstError[0].focus();
    return;
  }

  const createdAt = Date.now();
  const candidate = { plant, price, reason, createdAt, reviewAt: createdAt + waitTime };
  if (!save({ ...state, candidates: [candidate, ...state.candidates] })) return;

  list.querySelector(".empty-list")?.remove();
  list.prepend(createCandidateView(candidate));
  updateCount();
  form.reset();
  announce(plant + "を購入候補に登録しました。");
});

function setTime(element, timestamp) {
  const date = new Date(timestamp);
  element.dateTime = date.toISOString();
  element.textContent = timestampFormat.format(date);
}

function createCandidateView(candidate) {
  const card = template.content.firstElementChild.cloneNode(true);
  const status = card.querySelector(".candidate-status");
  const actions = card.querySelector(".candidate-actions");
  const buy = card.querySelector(".buy");
  const skip = card.querySelector(".skip");
  card.querySelector(".candidate-name").textContent = candidate.plant;
  card.querySelector(".candidate-price").textContent = BigInt(candidate.price).toLocaleString("ja-JP") + " 円";
  card.querySelector(".candidate-reason").textContent = candidate.reason;
  setTime(card.querySelector(".review-time"), candidate.reviewAt);

  const view = { candidate, status, actions, buy, skip };
  candidateViews.push(view);
  updateCandidate(view, Date.now());
  if (candidate.result) showDecision(card, candidate.decidedAt);

  buy.addEventListener("click", () => decide("bought"));
  skip.addEventListener("click", () => decide("skipped"));
  return card;

  function decide(result) {
    const decidedAt = Date.now();
    const current = view.candidate;
    if (current.result || decidedAt < current.reviewAt) return;
    const updated = { ...current, result, decidedAt };
    const candidates = state.candidates.map((item) => item === current ? updated : item);
    if (!save({ ...state, candidates })) return;

    const moveFocus = actions.contains(document.activeElement);
    view.candidate = updated;
    updateCandidate(view, decidedAt);
    showDecision(card, decidedAt);
    if (moveFocus) {
      status.tabIndex = -1;
      status.focus();
    }
    announce(current.plant + "の判断を「" + statusLabels[result] + "」として記録しました。");
  }
}

function showDecision(card, decidedAt) {
  setTime(card.querySelector(".decision-time"), decidedAt);
  card.querySelector(".decision-date").hidden = false;
}

function updateCandidate(view, now) {
  const { candidate, status, actions, buy, skip } = view;
  const next = candidate.result || (now >= candidate.reviewAt ? "ready" : "pending");
  if (status.dataset.state === next) return;
  const previous = status.dataset.state;
  status.dataset.state = next;
  status.textContent = statusLabels[next];
  actions.hidden = Boolean(candidate.result);
  buy.disabled = skip.disabled = next !== "ready";
  if (previous === "pending" && next === "ready") {
    announce(candidate.plant + "の見直しが可能になりました。");
  }
}

function updateCount() {
  count.textContent = state.candidates.length + "件";
}

function dayKey(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-");
}

function firstOfMonth(date, offset = 0) {
  const first = new Date(date);
  first.setDate(1);
  first.setMonth(first.getMonth() + offset);
  return first;
}

function renderCalendar() {
  const currentKey = dayKey(today);
  const recorded = new Set(state.observations);
  const hasToday = recorded.has(currentKey);
  recordToday.hidden = hasToday;
  undoToday.hidden = !hasToday;

  monthTitle.textContent = visibleMonth.getFullYear() + "年 " + (visibleMonth.getMonth() + 1) + "月";
  const firstWeekday = visibleMonth.getDay();
  const end = firstOfMonth(visibleMonth, 1);
  end.setDate(0);
  const dayCount = end.getDate();
  const weeks = Math.ceil((firstWeekday + dayCount) / 7);
  const rows = document.createDocumentFragment();

  for (let week = 0; week < weeks; week += 1) {
    const row = document.createElement("tr");
    for (let weekday = 0; weekday < 7; weekday += 1) {
      const cell = document.createElement("td");
      const day = week * 7 + weekday - firstWeekday + 1;
      if (day >= 1 && day <= dayCount) {
        const date = new Date(visibleMonth);
        date.setDate(day);
        const key = dayKey(date);
        const number = document.createElement("span");
        number.className = "day-number";
        number.textContent = day;
        if (key === currentKey) number.setAttribute("aria-current", "date");
        cell.append(number);

        if (recorded.has(key)) {
          cell.classList.add("is-observed");
          const mark = document.createElement("span");
          mark.className = "day-mark";
          mark.innerHTML = '<span class="leaf" aria-hidden="true"></span><span class="sr-only">観察済み</span>';
          cell.append(mark);
        }
      }
      row.append(cell);
    }
    rows.append(row);
  }
  calendarDays.replaceChildren(rows);
}

function changeObservation(record) {
  refreshClock();
  const key = dayKey(today);
  const observations = new Set(state.observations);
  if (observations.has(key) === record) return;
  if (record) observations.add(key);
  else observations.delete(key);
  if (!save({ ...state, observations: [...observations] })) return;

  const moveFocus = document.activeElement === (record ? recordToday : undoToday);
  visibleMonth = firstOfMonth(today);
  renderCalendar();
  if (moveFocus) (record ? undoToday : recordToday).focus();
  announce(record ? "今日の観察を記録しました。" : "今日の観察記録を取り消しました。");
}

function shiftMonth(offset) {
  refreshClock();
  visibleMonth = firstOfMonth(visibleMonth, offset);
  renderCalendar();
}

function refreshClock() {
  const now = new Date();
  if (dayKey(now) !== dayKey(today)) {
    if (dayKey(visibleMonth) === dayKey(firstOfMonth(today))) {
      visibleMonth = firstOfMonth(now);
    }
    today = now;
    renderCalendar();
  }
  for (const view of candidateViews) {
    if (!view.candidate.result) updateCandidate(view, now.getTime());
  }
}

if (state.candidates.length) {
  list.append(...state.candidates.map(createCandidateView));
} else {
  const empty = document.createElement("p");
  empty.className = "empty-list";
  empty.innerHTML = '<span class="leaf" aria-hidden="true"></span>まだ購入候補がありません。';
  list.append(empty);
}
updateCount();
renderCalendar();

document.querySelector("#previous-month").addEventListener("click", () => shiftMonth(-1));
document.querySelector("#next-month").addEventListener("click", () => shiftMonth(1));
recordToday.addEventListener("click", () => changeObservation(true));
undoToday.addEventListener("click", () => changeObservation(false));
document.addEventListener("visibilitychange", refreshClock);
window.addEventListener("focus", refreshClock);
setInterval(refreshClock, 1000);
