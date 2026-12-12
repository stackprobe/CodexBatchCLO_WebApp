import { getSample } from "./catalog-data.js";

let activePlayback;

export function resolveSampleSource(sampleId) {
  const sample = getSample(sampleId);
  if (sample) return { url: new URL(sample.audioPath, new URL("../", import.meta.url)).href };
  throw new Error("音源が見つかりません。");
}

export function sourceFromBlob(blob) {
  const url = URL.createObjectURL(blob);
  return { url, release: () => URL.revokeObjectURL(url) };
}

export function inspectSource(source, signal) {
  return new Promise((resolve, reject) => {
    const audio = new Audio();
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let timeout;

    function finish(error, duration) {
      clearTimeout(timeout);
      listeners.abort();
      signal?.removeEventListener("abort", abort);
      audio.removeAttribute("src");
      audio.load();
      if (error) reject(error);
      else resolve(duration);
    }

    const abort = () => finish(new DOMException("読み込みを中止しました。", "AbortError"));
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener("abort", abort, { once: true });
    const fail = () => finish(new Error("音源を読み込めませんでした。"));
    audio.addEventListener("error", fail, options);
    function checkDuration() {
      if (audio.readyState >= 3 && Number.isFinite(audio.duration) && audio.duration > 0) {
        finish(null, audio.duration);
      }
    }
    audio.addEventListener("canplay", checkDuration, options);
    audio.addEventListener("durationchange", checkDuration, options);
    timeout = setTimeout(fail, 15000);
    audio.preload = "auto";
    audio.src = source.url;
    audio.load();
  });
}

function finish(playback, state) {
  if (activePlayback !== playback) return;
  activePlayback = undefined;
  const { audio, source, notify, listeners } = playback;
  const position = audio.readyState === 0 ? playback.startSec : audio.currentTime;
  const duration = Number.isFinite(audio.duration) ? audio.duration : null;
  clearInterval(playback.loopTimer);
  listeners.abort();
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  source.release?.();
  notify({ state, position, duration });
}

export function stop(owner) {
  if (activePlayback && (owner === undefined || activePlayback.owner === owner)) {
    finish(activePlayback, "stopped");
  }
}

export function seek(owner, position) {
  const playback = activePlayback;
  if (playback?.owner !== owner) return;
  playback.startSec = position;
  if (playback.audio.readyState > 0) playback.audio.currentTime = position;
}

export function setPlaybackLoop(owner, loop) {
  const playback = activePlayback;
  if (playback?.owner !== owner) return;
  playback.loop = loop;
  clearInterval(playback.loopTimer);
  if (loop) playback.loopTimer = setInterval(() => wrapLoop(playback), 20);
}

function wrapLoop({ audio, loop }) {
  if (loop && !audio.seeking && audio.currentTime >= loop.end) {
    audio.currentTime = loop.start;
    return true;
  }
  return false;
}

export function play(owner, source, { startSec = 0, loop = null, onStatus = () => {} } = {}) {
  stop();
  const audio = new Audio();
  const listeners = new AbortController();
  const playback = { owner, source, audio, listeners, startSec, notify: onStatus };
  activePlayback = playback;
  setPlaybackLoop(owner, loop);

  function notify(state) {
    if (activePlayback === playback) {
      onStatus({
        state,
        position: audio.readyState === 0 ? playback.startSec : audio.currentTime,
        duration: Number.isFinite(audio.duration) ? audio.duration : null,
      });
    }
  }

  const options = { signal: listeners.signal };
  audio.addEventListener("loadedmetadata", () => {
    if (Number.isFinite(playback.startSec) && playback.startSec > 0) {
      audio.currentTime = Math.min(playback.startSec, audio.duration);
    }
    notify("ready");
  }, options);
  audio.addEventListener("playing", () => notify("playing"), options);
  audio.addEventListener("waiting", () => notify("loading"), options);
  audio.addEventListener("timeupdate", () => {
    wrapLoop(playback);
    notify("position");
  }, options);
  audio.addEventListener("ended", () => {
    if (!playback.loop) {
      finish(playback, "ended");
      return;
    }
    if (audio.ended) audio.currentTime = playback.loop.start;
    audio.play().catch(() => finish(playback, "error"));
  }, options);
  audio.addEventListener("error", () => finish(playback, "error"), options);

  try {
    audio.src = source.url;
    notify("loading");
    if (activePlayback === playback) {
      audio.play().catch(() => finish(playback, "error"));
    }
  } catch {
    finish(playback, "error");
  }
}
