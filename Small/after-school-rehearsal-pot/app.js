"use strict";

const STORAGE_KEY = "rehearsal-pot-v1";
const ROOM = "room";
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const example = {
  duration: "30",
  students: [
    { id: "s1", name: "青木 ひなた" },
    { id: "s2", name: "佐藤 湊" },
    { id: "s3", name: "田中 凛" },
  ],
  days: [
    {
      id: "d1", date: "2026-12-16",
      rows: {
        room: [["15:00", "17:00"], ["17:35", "18:45"]],
        s1: [["15:40", "17:05"], ["17:30", "18:40"]],
        s2: [["16:10", "17:25"], ["17:55", "18:45"]],
        s3: [["15:30", "16:50"], ["17:40", "18:30"]],
      },
    },
    {
      id: "d2", date: "2026-12-18",
      rows: {
        room: [["15:00", "18:30"]],
        s1: [["15:30", "17:40"]],
        s2: [["16:00", "18:15"]],
        s3: [["16:20", "18:00"]],
      },
    },
  ],
};

const $ = (selector) => document.querySelector(selector);
const durationInput = $("#duration");
const daysView = $("#days");
const dateInput = $("#new-date");
const dateForm = $("#date-form");
const dialog = $("#interval-dialog");
const intervalFields = $("#interval-fields");
const notice = $("#notice-content");
const copyStatus = $("#copy-status");
let usingExample = true;
let state = readState();
let selection = null;
let editor = null;
let editorTrigger = null;
let latestCandidates = [];
let duration = null;

function storageStatus(failed) {
  const status = $("#storage-status");
  status.classList.toggle("failed", failed);
  status.lastChild.textContent = failed ? "ブラウザに保存できません" : "このブラウザに保存";
}

function readState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      usingExample = false;
      return saved;
    }
  } catch {
    storageStatus(true);
  }
  return JSON.parse(JSON.stringify(example));
}

function save() {
  usingExample = false;
  $("#clear-example").hidden = true;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    storageStatus(false);
  } catch {
    storageStatus(true);
  }
}

function escape(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function clock(minutes) {
  return [Math.floor(minutes / 60), minutes % 60].map((value) => String(value).padStart(2, "0")).join(":");
}

function minute(value, allowEndOfDay = false) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minutes = Number(match[2]);
  if (allowEndOfDay && hour === 24 && minutes === 0) return 1440;
  return hour < 24 && minutes < 60 ? hour * 60 + minutes : null;
}

function dateParts(value) {
  const [year, month, date] = value.split("-").map(Number);
  const weekday = WEEKDAYS[new Date(value + "T00:00:00Z").getUTCDay()];
  return { date, long: `${year}年${month}月${date}日（${weekday}）` };
}

function updateError(element, message) {
  element.textContent = message;
  element.hidden = !message;
}

function intervalError([start, end]) {
  if (!start.trim() && !end.trim()) return "";
  if (!start.trim() || !end.trim()) return "開始と終了の両方を入力してください。";
  const from = minute(start);
  const to = minute(end, true);
  if (from === null || to === null) return "時刻は 00:00〜23:59 で入力してください。終了のみ 24:00 を指定できます。";
  return to <= from ? "終了は開始より後の時刻を入力してください。" : "";
}

function merge(intervals) {
  const result = [];
  for (const [from, to] of intervals.slice().sort((a, b) => a[0] - b[0])) {
    const previous = result.at(-1);
    if (previous && previous[1] >= from) previous[1] = Math.max(previous[1], to);
    else result.push([from, to]);
  }
  return result;
}

function intersect(left, right) {
  const result = [];
  let first = 0;
  let second = 0;
  while (first < left.length && second < right.length) {
    const [leftStart, leftEnd] = left[first];
    const [rightStart, rightEnd] = right[second];
    const start = Math.max(leftStart, rightStart);
    const end = Math.min(leftEnd, rightEnd);
    if (start < end) result.push([start, end]);
    if (leftEnd <= rightEnd) first++;
    if (rightEnd <= leftEnd) second++;
  }
  return result;
}

function readDuration() {
  const value = durationInput.value;
  const number = Number(value);
  const invalid = value !== "" && (!/^\d+$/.test(value) || !Number.isInteger(number) || number < 1 || number > 1440);
  durationInput.setAttribute("aria-invalid", String(invalid));
  updateError($("#duration-error"), invalid ? "1〜1,440分の整数を入力してください。" : "");
  return invalid ? undefined : value === "" ? null : number;
}

function duplicateDate() {
  if (dateForm.hidden || !dateInput.value) return "";
  return state.days.some((day) => day.date === dateInput.value) ? dateInput.value : "";
}

function calculateDay(day) {
  const rows = [{ id: ROOM, name: "音楽室" }, ...state.students].map((person, index) => {
    const entries = day.rows[person.id] || [];
    const bars = entries.filter((entry) => entry[0].trim() && entry[1].trim() && !intervalError(entry))
      .map(([start, end]) => [minute(start), minute(end, true)]);
    return {
      ...person, tone: (index + 2) % 3,
      invalid: entries.some(intervalError),
      bars, intervals: merge(bars),
    };
  });
  let message = "";
  if (!state.students.length) message = "参加者を登録すると、練習候補を表示できます。";
  else if (duration === undefined) message = "練習時間の入力を修正してください。";
  else if (rows.some((row) => row.invalid)) message = "空き時間の入力を修正してください。";
  else if (rows.some((row) => !row.intervals.length)) message = "音楽室と参加者全員の空き時間を入力してください。";
  if (message) return { rows, candidates: [], message };

  const common = rows.slice(1).reduce((available, row) => intersect(available, row.intervals), rows[0].intervals);
  const candidates = common.filter(([start, end]) => end - start >= (duration ?? 1)).map(([start, end]) =>
    ({ key: `${day.id}-${start}-${end}`, start, end, date: day.date }));
  return { rows, candidates, message: candidates.length ? "" : "条件に合う練習候補はありません。" };
}

function renderStudents() {
  $("#student-count").textContent = `${state.students.length}人`;
  $("#students").innerHTML = state.students.map((student, index) => `
    <div class="student-row" data-student="${escape(student.id)}">
      <span class="avatar" data-tone="${index % 3}" aria-hidden="true">${escape(Array.from(student.name.trim())[0] || "・")}</span>
      <input value="${escape(student.name)}" aria-label="生徒 ${index + 1} の名前">
      <button type="button" class="icon-button" data-remove-student aria-label="生徒 ${index + 1} を削除" title="生徒を削除">×</button>
  </div>`).join("") || '<p class="hint">参加者を登録してください。</p>';
}

function timelineScale(rows) {
  const intervals = rows.flatMap((row) => row.intervals);
  const start = intervals.reduce((earliest, interval) => Math.min(earliest, Math.floor(interval[0] / 60) * 60), 840);
  const end = intervals.reduce((latest, interval) => Math.max(latest, Math.ceil(interval[1] / 60) * 60), 1140);
  const step = end - start <= 420 ? 60 : (end - start <= 840 ? 120 : 240);
  const left = Math.floor(start / step) * step;
  const right = Math.ceil(end / step) * step;
  const ticks = Array.from({ length: (right - left) / step + 1 }, (_, i) => left + i * step);
  return { percent: (value) => (value - left) / (right - left) * 100, ticks, grid: 100 / (ticks.length - 1) };
}

function renderDay(day, result) {
  const { rows, candidates, message } = result;
  const { date, long } = dateParts(day.date);
  const { percent, ticks, grid } = timelineScale(rows);
  const spanStyle = (start, end) => `left:${percent(start)}%;width:${percent(end) - percent(start)}%`;
  const lanes = [];
  const markers = candidates.map((candidate) => {
    const left = percent(candidate.start);
    const alignEnd = left > 74;
    const length = candidate.end - candidate.start;
    const space = length > 99 ? 28 : 25;
    const labelStart = alignEnd ? left - space : left;
    let lane = lanes.findIndex((end) => labelStart >= end);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = labelStart + space;
    return { candidate, alignEnd, lane, length };
  });
  return `<article class="card day" data-day="${escape(day.id)}">
    <div class="day-header">
      <span class="date-tile" aria-hidden="true">${date}</span>
      <div class="day-heading"><h3>${long}</h3><p>${candidates.length}件の練習候補</p></div>
      <button class="icon-button" type="button" data-remove-day aria-label="${long}を削除" title="日付を削除">×</button>
    </div>
    <div class="timeline-scroll" tabindex="0" role="region" aria-label="${long}の時間軸">
      <div class="timeline" style="--grid:${grid}%">
        <div class="timeline-row" aria-hidden="true">
          <div></div><div class="axis">${ticks.map((tick) => `<span style="left:${percent(tick)}%">${clock(tick)}</span>`).join("")}</div>
        </div>
        ${rows.map((row) => {
          const name = row.name.trim() || "名前未入力";
          return `<div class="timeline-row">
            <div class="timeline-label"><span title="${escape(name)}">${escape(name)}</span>
              <button type="button" class="icon-button ${row.invalid ? "row-error" : ""}" data-edit-row="${escape(row.id)}" aria-label="${escape(name)}の空き時間を編集${row.invalid ? "（入力エラー）" : ""}" title="${row.invalid ? "空き時間に入力エラーがあります" : "空き時間を編集"}">${row.invalid ? "!" : "✎"}</button></div>
            <div class="track" aria-label="${row.intervals.length ? row.intervals.map(([start, end]) => `${clock(start)}〜${clock(end)}`).join("、") : "空き時間未登録"}">
              ${row.bars.map(([start, end]) => `<span aria-hidden="true" class="bar ${row.id === ROOM ? "room" : ""}" data-tone="${row.id === ROOM ? "" : row.tone}" style="${spanStyle(start, end)}" title="${clock(start)}〜${clock(end)}"></span>`).join("")}
            </div>
          </div>`;
        }).join("")}
        <div class="timeline-row">
          <div class="timeline-label match-label"><i class="sprout" aria-hidden="true"></i>練習候補</div>
          <div class="track match-track" style="min-height:${Math.max(40, lanes.length * 27 + 10)}px">
            ${candidates.map((candidate) => `<span class="match-band${selection?.key === candidate.key ? " active" : ""}" style="${spanStyle(candidate.start, candidate.end)}"></span>`).join("")}
            ${markers.map(({ candidate, alignEnd, lane, length }) => `<button type="button" class="match-marker${alignEnd ? " align-end" : ""}${selection?.key === candidate.key ? " active" : ""}" data-candidate="${candidate.key}" aria-pressed="${selection?.key === candidate.key}" style="left:${percent(candidate.start)}%;top:${7 + lane * 27}px"><i class="sprout" aria-hidden="true"></i><span>${clock(candidate.start)}から${length}分</span></button>`).join("")}
          </div>
        </div>
      </div>
    </div>
    <div class="matches">
      <strong>候補一覧</strong>
      ${message ? `<p>${message}</p>` : candidates.map((candidate) =>
        `<button type="button" class="button match-option${selection?.key === candidate.key ? " active" : ""}" data-candidate="${candidate.key}" aria-pressed="${selection?.key === candidate.key}">${clock(candidate.start)}〜${clock(candidate.end)} ・ ${candidate.end - candidate.start}分</button>`).join("")}
    </div>
  </article>`;
}

function calculate() {
  duration = readDuration();
  const duplicate = duplicateDate();
  dateInput.setAttribute("aria-invalid", String(Boolean(duplicate)));
  updateError($("#date-error"), duplicate ? "この日付はすでに追加されています。" : "");
  const scrolls = new Map(Array.from(daysView.querySelectorAll(".day"), (day) =>
    [day.dataset.day, day.querySelector(".timeline-scroll").scrollLeft]));
  const results = state.days.slice().sort((a, b) => a.date.localeCompare(b.date)).map((day) =>
    ({ day, result: calculateDay(day) }));
  latestCandidates = results.flatMap(({ result }) => result.candidates);
  if (selection) {
    const selected = latestCandidates.find((candidate) => candidate.key === selection.key);
    if (selected) {
      const length = duration ?? selected.end - selected.start;
      const start = Math.min(selection.start, selected.end - length);
      if (start !== selection.start || selected.end - length === selected.start) {
        selection = { key: selected.key, start, input: clock(start) };
      }
    } else {
      selection = null;
    }
  }
  daysView.innerHTML = results.length ? results.map(({ day, result }) => renderDay(day, result)).join("") :
    '<p class="card empty-card">日付を追加して、空き時間を入力してください。</p>';
  daysView.querySelectorAll(".day").forEach((day) => {
    day.querySelector(".timeline-scroll").scrollLeft = scrolls.get(day.dataset.day) || 0;
  });
  renderNotice();
}

function renderNotice() {
  copyStatus.textContent = "";
  const candidate = latestCandidates.find((item) => item.key === selection?.key);
  if (!candidate) {
    notice.innerHTML = '<p class="notice-empty">時間軸または候補一覧で練習候補を選んでください。</p><button type="button" class="button primary" disabled>案内文をコピー</button>';
    return;
  }
  const length = duration ?? candidate.end - candidate.start;
  const maxStart = candidate.end - length;
  notice.innerHTML = `<div class="notice-controls">
    <label class="field-label" for="practice-start">練習の開始時刻</label>
    <input id="practice-start" value="${escape(selection.input)}" placeholder="16:10" aria-describedby="start-hint start-error" ${maxStart === candidate.start ? "readonly" : ""}>
    <p class="hint" id="start-hint">${maxStart === candidate.start ? `開始時刻は ${clock(candidate.start)} です。` : `${clock(candidate.start)}〜${clock(maxStart)} の範囲で変更できます。`}</p>
    <p class="error" id="start-error" hidden></p>
    <textarea id="announcement" aria-label="生成された案内文" readonly></textarea>
    <button type="button" class="button primary" id="copy">案内文をコピー</button>
  </div>`;
  const startInput = $("#practice-start");
  const output = $("#announcement");
  const copy = $("#copy");

  function updateNotice() {
    selection.input = startInput.value;
    const start = minute(selection.input);
    const valid = start !== null && start >= candidate.start && start <= maxStart;
    startInput.setAttribute("aria-invalid", String(!valid));
    updateError($("#start-error"), valid ? "" : "候補に収まる開始時刻を入力してください。");
    copy.disabled = !valid;
    copyStatus.textContent = "";
    if (!valid) {
      output.value = "";
      return;
    }
    selection.start = start;
    output.value = `合奏練習のお知らせ\n${dateParts(candidate.date).long}${clock(start)}〜${clock(start + length)}（${length}分）\n場所：音楽室`;
  }

  startInput.addEventListener("input", updateNotice);
  copy.addEventListener("click", async () => {
    const value = output.value;
    let copied = false;
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(value);
        copied = true;
      }
    } catch {
      // Try the browser's selection-based clipboard operation below.
    }
    if (!notice.contains(output) || output.value !== value) return;
    if (!copied) {
      output.focus();
      output.select();
      try { copied = document.execCommand("copy"); } catch { /* Keep the text selected. */ }
      if (copied) copy.focus();
    }
    copyStatus.textContent = copied ? "案内文をコピーしました。" : "コピーできませんでした。選択した案内文を手動でコピーしてください。";
  });
  updateNotice();
}
function editorEntries() {
  return editor.day.rows[editor.row] ??= [];
}

function renderEditor() {
  const entries = editorEntries();
  intervalFields.innerHTML = entries.map(([from, to], index) => `
    <div class="interval-group" data-interval="${index}">
      <div class="interval-row">
        <label class="field-label">開始<input data-bound="0" placeholder="15:00" value="${escape(from)}" aria-describedby="interval-error-${index}"></label>
        <label class="field-label">終了<input data-bound="1" placeholder="17:00" value="${escape(to)}" aria-describedby="interval-error-${index}"></label>
        <button type="button" class="icon-button" data-remove-interval aria-label="時間帯 ${index + 1} を削除" title="時間帯を削除">×</button>
      </div>
      <p class="error" id="interval-error-${index}" aria-live="polite"></p>
    </div>`).join("");
  entries.forEach((entry, index) => updateIntervalError(intervalFields.children[index], entry));
}

function updateIntervalError(group, entry) {
  const error = intervalError(entry);
  updateError(group.querySelector(".error"), error);
  group.querySelectorAll("input").forEach((input) => input.setAttribute("aria-invalid", String(Boolean(error))));
}

$("#students").addEventListener("input", (event) => {
  if (!event.target.matches("input")) return;
  const row = event.target.closest(".student-row");
  const student = state.students.find((item) => item.id === row.dataset.student);
  student.name = event.target.value;
  row.querySelector(".avatar").textContent = Array.from(student.name.trim())[0] || "・";
  save();
  calculate();
});

$("#students").addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-student]");
  if (!button) return;
  const { student: id } = button.closest(".student-row").dataset;
  state.students = state.students.filter((student) => student.id !== id);
  state.days.forEach((day) => { delete day.rows[id]; });
  renderStudents();
  save();
  calculate();
  $("#student-name").focus();
});

$("#student-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = $("#student-name");
  const name = input.value.trim();
  if (!name) return;
  state.students.push({ id: newId(), name });
  input.value = "";
  renderStudents();
  save();
  calculate();
  input.focus();
});

durationInput.addEventListener("input", () => {
  state.duration = durationInput.value;
  save();
  calculate();
});

function toggleDateForm(open) {
  dateForm.hidden = !open;
  $("#show-date").setAttribute("aria-expanded", String(open));
  if (open) dateInput.focus();
  else {
    dateInput.value = "";
    $("#show-date").focus();
  }
  calculate();
}

$("#show-date").addEventListener("click", () => toggleDateForm(dateForm.hidden));
$("#cancel-date").addEventListener("click", () => toggleDateForm(false));
dateInput.addEventListener("input", calculate);
dateForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!dateInput.value || duplicateDate()) return;
  state.days.push({ id: newId(), date: dateInput.value, rows: {} });
  save();
  toggleDateForm(false);
});

daysView.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const day = state.days.find((item) => item.id === button.closest(".day").dataset.day);
  if (button.matches("[data-remove-day]")) {
    state.days = state.days.filter((item) => item.id !== day.id);
    save();
    calculate();
    $("#show-date").focus();
  } else if (button.matches("[data-edit-row]")) {
    const row = button.dataset.editRow;
    editor = { day, row };
    editorTrigger = { day: day.id, row };
    const person = state.students.find((student) => student.id === row);
    $("#editor-context").textContent = `${dateParts(day.date).long} ・ ${row === ROOM ? "音楽室" : person.name.trim() || "名前未入力"}`;
    if (!editorEntries().length) editorEntries().push(["", ""]);
    renderEditor();
    dialog.showModal();
    intervalFields.querySelector("input")?.focus();
  } else if (button.matches("[data-candidate]")) {
    const candidate = latestCandidates.find((item) => item.key === button.dataset.candidate);
    if (!candidate) return;
    selection = { key: candidate.key, start: candidate.start, input: clock(candidate.start) };
    const fromTimeline = button.classList.contains("match-marker");
    calculate();
    daysView.querySelector(`.${fromTimeline ? "match-marker" : "match-option"}[data-candidate="${candidate.key}"]`)?.focus({ preventScroll: true });
  }
});

intervalFields.addEventListener("input", (event) => {
  const input = event.target.closest("[data-bound]");
  if (!input) return;
  const group = input.closest("[data-interval]");
  const entry = editorEntries()[Number(group.dataset.interval)];
  entry[Number(input.dataset.bound)] = input.value;
  updateIntervalError(group, entry);
  save();
  calculate();
});

intervalFields.addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-interval]");
  if (!button) return;
  const index = Number(button.closest("[data-interval]").dataset.interval);
  editorEntries().splice(index, 1);
  renderEditor();
  save();
  calculate();
  (intervalFields.children[index]?.querySelector("input") || $("#add-interval")).focus();
});

$("#add-interval").addEventListener("click", () => {
  editorEntries().push(["", ""]);
  renderEditor();
  save();
  intervalFields.lastElementChild.querySelector("input").focus();
});

$("#close-editor").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () => {
  const trigger = daysView.querySelector(`[data-day="${editorTrigger.day}"] [data-edit-row="${editorTrigger.row}"]`);
  trigger?.focus({ preventScroll: true });
  editor = null;
  editorTrigger = null;
});

$("#clear-example").addEventListener("click", () => {
  if (!usingExample) return;
  state = { duration: "", students: [], days: [] };
  durationInput.value = "";
  save();
  renderStudents();
  calculate();
  $("#student-name").focus();
});

durationInput.value = state.duration;
$("#clear-example").hidden = !usingExample;
renderStudents();
calculate();
drawBotanical();

function drawBotanical() {
  const ctx = $("#botanical").getContext("2d");
  if (!ctx) return;
  const ellipse = (x, y, width, height, color) => {
    ctx.beginPath();
    ctx.ellipse(x, y, width, height, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };
  const curve = (points, color, width) => {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    ctx.bezierCurveTo(...points[1], ...points[2], ...points[3]);
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.strokeStyle = color;
    ctx.stroke();
  };
  const leaf = (x, y, angle, length, width, color) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(length * .28, -width, length * .78, -width * .73, length, 0);
    ctx.bezierCurveTo(length * .7, width * .65, length * .3, width * .55, 0, 0);
    ctx.fillStyle = color;
    ctx.fill();
    curve([[1, 0], [length * .3, -2], [length * .67, 1], [length * .9, 0]], "#f4ede580", .7);
    ctx.restore();
  };

  ellipse(345, 129, 147, 103, "#e5e9dc");
  ellipse(335, 239, 143, 12, "#e4dbd5");
  ctx.strokeStyle = "#d8dfcf";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.ellipse(345, 128, 155, 111, 0, 0, Math.PI * 2);
  ctx.stroke();

  const stemColor = "#587453";
  curve([[339, 196], [328, 153], [321, 95], [347, 44]], stemColor, 2);
  curve([[332, 191], [306, 173], [284, 120], [238, 91]], stemColor, 2);
  curve([[344, 190], [376, 166], [392, 104], [432, 75]], stemColor, 2);
  curve([[333, 184], [307, 168], [270, 162], [228, 163]], stemColor, 1.6);
  curve([[350, 191], [381, 170], [410, 163], [447, 159]], stemColor, 1.6);
  [
    [345, 51, -1.25, 40, 14, "#779361"], [335, 75, -2.38, 43, 17, "#91a580"],
    [329, 95, -.85, 51, 17, "#64845e"], [327, 110, -2.65, 49, 17, "#a4b399"],
    [330, 135, -.55, 51, 17, "#789668"], [330, 153, -2.52, 52, 17, "#5e7c58"],
    [246, 97, -2.62, 47, 15, "#89a07c"], [266, 113, -1.72, 40, 13, "#769268"],
    [278, 127, 3.34, 53, 15, "#a1b394"], [291, 146, -.9, 39, 14, "#8ca47d"],
    [237, 163, -3.08, 46, 13, "#9caf8b"], [256, 163, -2.45, 45, 14, "#789467"],
    [274, 166, 2.83, 44, 14, "#8da680"], [300, 174, 2.75, 47, 15, "#a4b598"],
    [428, 79, -.6, 45, 15, "#88a179"], [411, 94, -1.42, 47, 16, "#a3b38d"],
    [398, 110, -.32, 59, 18, "#6c8a61"], [389, 125, -1.63, 41, 15, "#8ba47b"],
    [381, 145, -.22, 56, 16, "#8ba47b"], [367, 166, -1.36, 42, 13, "#5e7c58"],
    [439, 160, -.24, 41, 13, "#7e9b70"], [423, 163, -.83, 43, 15, "#a2b493"],
    [401, 169, .16, 49, 15, "#91a782"], [381, 177, .23, 36, 13, "#77936b"],
  ].forEach((spec) => leaf(...spec));

  ctx.beginPath();
  ctx.moveTo(299, 187);
  ctx.lineTo(382, 187);
  ctx.lineTo(370, 232);
  ctx.quadraticCurveTo(369, 241, 361, 242);
  ctx.lineTo(319, 242);
  ctx.quadraticCurveTo(310, 241, 309, 232);
  ctx.closePath();
  const pot = ctx.createLinearGradient(297, 0, 384, 0);
  pot.addColorStop(0, "#9b726f");
  pot.addColorStop(.46, "#b3857e");
  pot.addColorStop(1, "#986d70");
  ctx.fillStyle = pot;
  ctx.fill();
  ellipse(340, 188, 44, 9, "#a37776");
  ellipse(340, 187, 37, 5, "#71544e");
  curve([[333, 187], [331, 182], [331, 173], [330, 164]], stemColor, 2);
  curve([[344, 187], [353, 178], [360, 172], [367, 165]], stemColor, 2);
  curve([[305, 203], [326, 208], [352, 208], [377, 202]], "#ead2c188", 1);
  curve([[307, 209], [331, 213], [353, 213], [375, 208]], "#ead2c166", 1);

  ctx.font = '23px Georgia, serif';
  ctx.fillStyle = "#9c818c";
  ctx.fillText("♪", 181, 114);
  ctx.fillText("♫", 462, 63);
  ctx.font = '17px Georgia, serif';
  ctx.fillStyle = "#a39583";
  ctx.fillText("♪", 474, 138);
  [[195, 142], [480, 92], [251, 60], [456, 127], [221, 192]].forEach(([x, y]) => ellipse(x, y, 2, 2, "#b4a393"));
}
