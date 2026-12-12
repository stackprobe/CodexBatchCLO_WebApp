import { inspectSource, play, resolveSampleSource, seek, setPlaybackLoop, sourceFromBlob, stop } from "../audio.js";
import { listSamples } from "../catalog-data.js";
import { getObservation, getObservationAudio } from "../storage.js";
import { describeSource } from "./notes.js";
import { button, element } from "./ui.js";

function timeField(key, name, label) {
  const root = element("div", "time-field");
  const id = `compare-${key}-${name}`;
  const caption = element("label", "", label);
  caption.htmlFor = id;
  const number = element("input");
  number.id = id;
  number.type = "number";
  number.min = "0";
  number.step = "any";
  number.inputMode = "decimal";
  number.addEventListener("keydown", (event) => {
    if (event.key === "Enter") number.blur();
  });
  const range = element("input");
  range.type = "range";
  range.min = "0";
  range.step = "any";
  range.setAttribute("aria-label", `${key.toUpperCase()}${label}のタイムライン`);
  root.append(caption, number, range);
  return { root, number, range };
}

export function createTrack(key, { activate, selectSample, onAvailability, onMissing, onRetry }) {
  const owner = Symbol(key);
  const label = key.toUpperCase();
  const root = element("section", "compare-track");
  const heading = element("h2", "", label);
  heading.id = `compare-track-${key}`;
  root.setAttribute("aria-labelledby", heading.id);
  const select = element("select");
  select.id = `compare-source-${key}`;
  const selectLabel = element("label", "", `${label}の音源`);
  selectLabel.htmlFor = select.id;
  select.addEventListener("change", () => selectSample(key, select.value));

  const playbackButton = button(`${label}を再生`, "button");
  const retry = button("音源を再読み込み");
  const status = element("p", "audio-status");
  status.setAttribute("role", "status");
  const actions = element("div", "sample-actions");
  actions.append(playbackButton, retry);
  const controls = element("div", "timeline");
  const total = element("p", "track-duration");
  const positionField = timeField(key, "position", "再生位置（秒）");
  const startField = timeField(key, "start", "区間の開始（秒）");
  const endField = timeField(key, "end", "区間の終了（秒）");
  const positionError = element("p", "field-error");
  const loopError = element("p", "field-error");
  positionError.id = `compare-${key}-position-error`;
  loopError.id = `compare-${key}-loop-error`;
  for (const [field, error] of [[positionField, positionError], [startField, loopError], [endField, loopError]]) {
    field.number.setAttribute("aria-describedby", error.id);
    field.range.setAttribute("aria-describedby", error.id);
    error.setAttribute("role", "status");
  }
  const loopLabel = element("label", "loop-toggle");
  const loopToggle = element("input");
  loopToggle.type = "checkbox";
  const loopText = element("span");
  loopLabel.append(loopToggle, loopText);
  controls.append(total, positionField.root, positionError, startField.root, endField.root, loopError, loopLabel);
  root.append(heading, selectLabel, select, status, actions, controls);

  let ref;
  let otherRef;
  let preferredBirdIds = [];
  let optionsKey;
  let probe;
  let loadedBlob;
  let playing = false;
  let duration = 0;
  let position = 0;
  let start = 0;
  let end = 0;
  let looping = false;

  function report(message, error = false) {
    status.textContent = message;
    status.dataset.error = String(error);
  }

  function showAvailability(ready, retryable = false) {
    actions.hidden = !ready && !retryable;
    playbackButton.hidden = !ready;
    retry.hidden = !retryable;
    controls.hidden = !ready;
    onAvailability();
  }

  function updatePosition(value) {
    position = Math.max(0, Math.min(value, duration));
    positionField.range.value = position;
    if (document.activeElement !== positionField.number && !positionError.textContent) {
      positionField.number.value = position === duration ? duration : Math.min(Number(position.toFixed(3)), duration);
    }
  }

  function updateInterval() {
    startField.range.value = startField.number.value = start;
    endField.range.value = endField.number.value = end;
    loopText.textContent = looping ? "区間ループ 有効" : "区間ループ 無効";
  }

  function stopPlayback() {
    stop(owner);
  }

  async function load() {
    probe?.abort();
    loadedBlob = undefined;
    duration = 0;
    showAvailability(false);
    if (!ref) {
      report("見本音を選んでください。");
      return;
    }
    const controller = new AbortController();
    probe = controller;
    report("音源を読み込み中です。");
    let source;
    try {
      if (ref.kind === "observation") {
        const [observation, recording] = await Promise.all([
          getObservation(ref.id), getObservationAudio(ref.id),
        ]);
        if (controller.signal.aborted) return;
        if (!observation || !recording) {
          onMissing(key);
          return;
        }
        source = sourceFromBlob(recording.blob);
        loadedBlob = recording.blob;
      } else {
        source = resolveSampleSource(ref.id);
      }
      const length = await inspectSource(source, controller.signal);
      if (controller.signal.aborted) return;
      duration = length;
      position = start = 0;
      end = duration;
      looping = loopToggle.checked = false;
      positionError.textContent = loopError.textContent = "";
      for (const field of [positionField, startField, endField]) {
        field.range.max = field.number.max = duration;
        field.number.removeAttribute("aria-invalid");
      }
      total.textContent = `全長 ${Number(duration.toFixed(3))} 秒`;
      updatePosition(0);
      positionField.number.value = 0;
      updateInterval();
      report("試聴できます。");
      showAvailability(true);
    } catch {
      if (!controller.signal.aborted) {
        report("音源を読み込めませんでした。再読み込みするか、別の音源を選んでください。", true);
        showAvailability(false, true);
      }
    } finally {
      source?.release?.();
    }
  }

  function syncSelection() {
    select.value = ref?.kind === "observation" ? `observation:${ref.id}` : ref?.id ?? "";
  }

  function showOptions() {
    const nextKey = JSON.stringify([ref, otherRef, preferredBirdIds]);
    if (optionsKey !== nextKey) {
      optionsKey = nextKey;
      const unselected = new Option("見本音を選ぶ", "");
      select.replaceChildren(unselected);
      if (ref?.kind === "observation") {
        select.append(new Option("観察音声", `observation:${ref.id}`));
      }
      const preferred = element("optgroup");
      preferred.label = "観察の候補";
      const remaining = element("optgroup");
      remaining.label = "図鑑のその他の鳥";
      for (const { sampleId, birdId } of listSamples()) {
        const option = new Option(describeSource({ kind: "sample", id: sampleId }), sampleId);
        option.disabled = otherRef?.kind === "sample" && sampleId === otherRef.id;
        (preferredBirdIds.includes(birdId) ? preferred : remaining).append(option);
      }
      if (preferred.childElementCount) {
        select.append(preferred);
        if (remaining.childElementCount) select.append(remaining);
      } else {
        select.append(...remaining.children);
      }
    }
    syncSelection();
  }

  function setSource(next, other) {
    const changed = !optionsKey || ref?.kind !== next?.kind || ref?.id !== next?.id;
    ref = next;
    otherRef = other;
    showOptions();
    if (changed) {
      stopPlayback();
      load();
    }
  }

  function setPreferredBirds(ids) {
    preferredBirdIds = ids;
    showOptions();
  }

  function loop() {
    return looping ? { start, end } : null;
  }

  function playbackPosition(value) {
    if (looping) return value < start || value >= end ? start : value;
    return value >= duration ? 0 : value;
  }

  function playbackError() {
    playing = false;
    duration = 0;
    playbackButton.textContent = `${label}を再生`;
    report("音源を再生できませんでした。再読み込みするか、別の音源を選んでください。", true);
    showAvailability(false, true);
  }

  const track = { root, select, setSource, setPreferredBirds, syncSelection, stopPlayback, ready: () => duration > 0, dispose() {
    probe?.abort();
    loadedBlob = undefined;
    stopPlayback();
  } };

  playbackButton.addEventListener("click", () => {
    if (playing) {
      stopPlayback();
      return;
    }
    activate(track);
    playing = true;
    playbackButton.textContent = `${label}を停止`;
    report("再生を準備中です。");
    try {
      const source = loadedBlob ? sourceFromBlob(loadedBlob) : resolveSampleSource(ref.id);
      updatePosition(playbackPosition(position));
      play(owner, source, { startSec: position, loop: loop(), onStatus({ state, position: value }) {
        if (state === "error") {
          playbackError();
          return;
        }
        updatePosition(state === "ended" ? duration : value);
        if (state === "loading") report("再生を準備中です。");
        if (state === "playing") report("再生中です。");
        if (state === "ended" || state === "stopped") {
          playing = false;
          playbackButton.textContent = `${label}を再生`;
          report(state === "ended" ? "再生が終了しました。" : "停止しました。");
        }
      } });
    } catch {
      playbackError();
    }
  });
  retry.addEventListener("click", () => {
    if (ref?.kind === "observation") onRetry();
    load();
  });

  function changePosition(value) {
    const valid = Number.isFinite(value) && value >= 0 && value <= duration;
    positionField.number.setAttribute("aria-invalid", String(!valid));
    positionError.textContent = valid ? "" : "再生位置は0秒から全長までで指定してください。";
    if (!valid) return;
    const next = playing && looping ? playbackPosition(value) : value;
    updatePosition(next);
    positionField.number.value = next;
    seek(owner, next);
  }

  positionField.range.addEventListener("input", () => changePosition(positionField.range.valueAsNumber));
  positionField.number.addEventListener("change", () => changePosition(positionField.number.valueAsNumber));
  positionField.number.addEventListener("blur", () => updatePosition(position));

  function applyLoop() {
    setPlaybackLoop(owner, loop());
    if (playing && looping) {
      const next = playbackPosition(position);
      if (next !== position) {
        updatePosition(next);
        seek(owner, next);
      }
    }
  }

  function changeInterval(nextStart, nextEnd, invalidField) {
    const valid = 0 <= nextStart && nextStart < nextEnd && nextEnd <= duration;
    loopError.textContent = valid ? "" :
      `区間は 0秒以上の開始 < 終了 ≤ 全長 にしてください。有効な区間は ${start}〜${end} 秒です。`;
    for (const field of [startField, endField]) {
      field.number.setAttribute("aria-invalid", String(!valid && field === invalidField));
    }
    if (!valid) {
      startField.range.value = start;
      endField.range.value = end;
      return;
    }
    start = nextStart;
    end = nextEnd;
    updateInterval();
    applyLoop();
  }

  startField.range.addEventListener("input", () => changeInterval(startField.range.valueAsNumber, end, startField));
  endField.range.addEventListener("input", () => changeInterval(start, endField.range.valueAsNumber, endField));
  for (const field of [startField, endField]) {
    field.number.addEventListener("change", () =>
      changeInterval(startField.number.valueAsNumber, endField.number.valueAsNumber, field));
  }
  loopToggle.addEventListener("change", () => {
    looping = loopToggle.checked;
    loopText.textContent = looping ? "区間ループ 有効" : "区間ループ 無効";
    applyLoop();
  });
  return track;
}
