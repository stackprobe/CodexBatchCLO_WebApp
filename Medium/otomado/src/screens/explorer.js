import { hasRecordingAudio, initialCardDraft, initialRange, isValidRange, newCardDraftKey } from "../model.js";
import { formatTime, minRangeWidth, moveRange, rangeCenter, rangeStepMs, resizeRange } from "../range.js";

function paintWaveform(canvas, waveform) {
  const bounds = canvas.getBoundingClientRect();
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(bounds.width * scale);
  canvas.height = Math.round(bounds.height * scale);
  const context = canvas.getContext("2d");
  if (!context) return;
  const { width, height } = canvas;
  context.strokeStyle = "#435c54";
  context.beginPath();
  context.moveTo(0, height / 2);
  context.lineTo(width, height / 2);
  context.stroke();
  const binWidth = width / waveform.length;
  const amplitudeY = (value) => (1 - Math.max(-1, Math.min(1, value))) * height / 2;
  context.strokeStyle = "#a4d4c2";
  context.lineWidth = Math.max(1, binWidth * 0.65);
  context.beginPath();
  waveform.forEach(({ min, max }, index) => {
    const x = (index + 0.5) * binWidth;
    const top = amplitudeY(max);
    context.moveTo(x, top);
    context.lineTo(x, Math.max(top + 1, amplitudeY(min)));
  });
  context.stroke();
}

function configureKnob(element, read, change) {
  let drag;

  element.addEventListener("keydown", (event) => {
    const { value, min, max } = read();
    const keys = {
      ArrowUp: value + rangeStepMs, ArrowRight: value + rangeStepMs,
      ArrowDown: value - rangeStepMs, ArrowLeft: value - rangeStepMs,
      PageUp: value + 1000, PageDown: value - 1000, Home: min, End: max,
    };
    if (!Object.hasOwn(keys, event.key) || min === max) return;
    event.preventDefault();
    change(keys[event.key]);
  });
  element.addEventListener("pointerdown", (event) => {
    const { value, min, max } = read();
    if (drag || event.button !== 0 || min === max) return;
    event.preventDefault();
    element.focus({ preventScroll: true });
    element.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, value, span: max - min };
  });
  element.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    const travel = (event.clientX - drag.x) + (drag.y - event.clientY);
    const steps = Math.round(travel * Math.max(drag.span, rangeStepMs) / (240 * rangeStepMs));
    change(drag.value + steps * rangeStepMs);
  });
  element.addEventListener("lostpointercapture", (event) => {
    if (drag?.id === event.pointerId) drag = undefined;
  });

  return () => {
    const { value, min, max } = read();
    element.setAttribute("aria-valuemin", String(min));
    element.setAttribute("aria-valuemax", String(max));
    element.setAttribute("aria-valuenow", String(value));
    element.setAttribute("aria-valuetext", formatTime(value));
    element.setAttribute("aria-disabled", String(min === max));
    element.style.setProperty("--angle", `${min === max ? 0 : (value - min) / (max - min) * 270 - 135}deg`);
    element.parentElement.querySelector("output").textContent = formatTime(value);
  };
}

export async function renderExplorer(container, context, renderCardForm) {
  const { db, workState, audio, backFromExplorer } = context;
  const state = workState.read();
  const { recordingId, cardId } = state.selection;
  const [recording, card] = await Promise.all([
    recordingId && db.get("recordings", recordingId),
    cardId && db.get("cards", cardId),
  ]);
  if (!container.isConnected) return;
  container.innerHTML = '<button type="button" data-back data-screen-focus>戻る</button>';
  container.querySelector("[data-back]").addEventListener("click", backFromExplorer);
  if (!recording || (cardId && card?.recordingId !== recordingId)) {
    const error = document.createElement("p");
    error.className = "field-error";
    error.textContent = recording ? "選んだカードが見つかりません。" : "選んだ録音が見つかりません。";
    container.append(error);
    return;
  }

  const { durationMs } = recording;
  const draftKey = cardId ?? newCardDraftKey(recordingId);
  const cardDraft = state.drafts.cards[draftKey];
  const previous = isValidRange(cardDraft, durationMs)
    ? cardDraft : card ?? state.rangesByRecordingId[recordingId];
  let range = isValidRange(previous, durationMs)
    ? { startMs: previous.startMs, endMs: previous.endMs } : initialRange(durationMs);
  let playback = "stopped";
  let rangeLocked = false;

  container.insertAdjacentHTML("beforeend", `
    <section class="panel explorer-panel" aria-labelledby="explorer-recording">
      <h2 id="explorer-recording"></h2>
      <p class="muted explorer-hint" id="wave-hint">波形をクリックまたはタップすると、その位置に区間を移動できます。</p>
      <div class="waveform" data-wave>
        <canvas aria-hidden="true"></canvas>
        <div class="wave-selection" aria-hidden="true"></div>
        <div class="wave-playhead" aria-hidden="true" hidden></div>
      </div>
      <div class="wave-axis time muted"><span>00:00.000</span><span data-total></span></div>
      <p class="field-error" data-wave-error hidden>この録音の波形データが見つかりません。</p>
      <dl class="range-times">
        <div><dt>開始</dt><dd class="time" data-start></dd></div>
        <div><dt>終了</dt><dd class="time" data-end></dd></div>
        <div><dt>幅</dt><dd class="time" data-width></dd></div>
      </dl>
      <div class="knobs">
        <div class="knob-group">
          <span id="position-label">位置</span>
          <div class="knob" role="slider" tabindex="0" aria-labelledby="position-label" aria-describedby="knob-help" data-position></div>
          <output class="time" aria-hidden="true"></output>
        </div>
        <div class="knob-group">
          <span id="width-label">幅</span>
          <div class="knob" role="slider" tabindex="0" aria-labelledby="width-label" aria-describedby="knob-help" data-size></div>
          <output class="time" aria-hidden="true"></output>
        </div>
      </div>
      <p class="muted explorer-hint" id="knob-help">ドラッグまたは矢印キーで調整できます。Page Up／Page Downは1秒、Home／Endは最小・最大です。</p>
      <div class="screen-actions">
        <button type="button" class="primary" data-play>ループ再生</button>
        <button type="button" data-stop disabled>停止</button>
        <span role="status" data-playback-status></span>
        <span class="time" data-playback-time hidden></span>
      </div>
      <p class="field-error" role="alert" data-playback-error hidden></p>
    </section>
    <div data-card-form></div>`);
  const select = (selector) => container.querySelector(selector);
  select("#explorer-recording").textContent = card ? `${recording.name} ／ ${card.name}` : recording.name;
  select("[data-total]").textContent = formatTime(durationMs);
  const wave = select("[data-wave]");
  const canvas = select("canvas");
  const waveform = Array.isArray(recording.waveform) ? recording.waveform : [];
  select("[data-wave-error]").hidden = waveform.length > 0;
  const startTime = select("[data-start]");
  const endTime = select("[data-end]");
  const widthTime = select("[data-width]");
  const playhead = select(".wave-playhead");
  const stop = select("[data-stop]");
  const playbackStatus = select("[data-playback-status]");
  const playbackTime = select("[data-playback-time]");
  const playbackError = select("[data-playback-error]");
  const playButton = select("[data-play]");
  playButton.disabled = !hasRecordingAudio(recording);
  if (playButton.disabled) {
    playbackError.textContent = `録音「${recording.name}」の保存された音声が見つかりません。`;
    playbackError.hidden = false;
  }

  function updateRange(next) {
    if (rangeLocked || (next.startMs === range.startMs && next.endMs === range.endMs)) return;
    range = next;
    const draft = workState.read().drafts.cards[draftKey] ?? card ?? initialCardDraft(recordingId, range);
    const { name, tags, memo } = draft;
    workState.setDraft("cards", draftKey, { name, tags, memo, ...range, recordingId });
    if (!card) workState.setRange(recordingId, range);
    drawRange();
    if (playback === "playing" || playback === "preparing") play();
  }

  const width = () => range.endMs - range.startMs;
  const updatePosition = configureKnob(select("[data-position]"), () => ({
    value: rangeCenter(range), min: width() / 2, max: durationMs - width() / 2,
  }), (value) => updateRange(moveRange(range, value, durationMs)));
  const updateWidth = configureKnob(select("[data-size]"), () => ({
    value: width(), min: minRangeWidth(durationMs), max: durationMs,
  }), (value) => updateRange(resizeRange(range, value, durationMs)));

  function drawRange() {
    wave.style.setProperty("--range-start", `${range.startMs / durationMs * 100}%`);
    wave.style.setProperty("--range-width", `${width() / durationMs * 100}%`);
    startTime.textContent = formatTime(range.startMs);
    endTime.textContent = formatTime(range.endMs);
    widthTime.textContent = formatTime(width());
    updatePosition();
    updateWidth();
  }

  function play() {
    audio.playSegment(recording, range, { loop: true });
  }

  const unsubscribe = audio.subscribe((event) => {
    if (event.recordingId && event.recordingId !== recordingId) return;
    if (playback !== event.status) {
      playback = event.status;
      stop.disabled = playback !== "preparing" && playback !== "playing";
      playbackStatus.textContent = { preparing: "再生を準備しています。", playing: "ループ再生中", stopped: "停止中" }[playback] ?? "";
      playbackError.hidden = playback !== "error";
      playbackError.textContent = event.message ?? "";
    }
    playhead.hidden = playback !== "playing";
    playbackTime.hidden = playhead.hidden;
    if (!playhead.hidden) {
      playhead.style.left = `${event.positionMs / durationMs * 100}%`;
      playbackTime.textContent = `再生位置 ${formatTime(event.positionMs)}`;
    }
  });
  playButton.addEventListener("click", play);
  stop.addEventListener("click", () => audio.stop());
  wave.addEventListener("click", (event) => {
    const bounds = wave.getBoundingClientRect();
    if (!bounds.width) return;
    const center = (event.clientX - bounds.left) / bounds.width * durationMs;
    updateRange(moveRange(range, Math.round(center / rangeStepMs) * rangeStepMs, durationMs));
  });
  drawRange();
  paintWaveform(canvas, waveform);
  const observer = new ResizeObserver(() => paintWaveform(canvas, waveform));
  observer.observe(wave);
  renderCardForm?.(select("[data-card-form]"), {
    ...context, recording, card, draftKey,
    getRange: () => ({ ...range }),
    focusRange: () => select("[data-position]").focus(),
    setRangeLocked(locked) {
      rangeLocked = locked;
      for (const control of [wave, select("[data-position]"), select("[data-size]")]) {
        control.inert = locked;
      }
    },
  });
  return () => {
    observer.disconnect();
    unsubscribe();
  };
}
