import { inspectSource, play, sourceFromBlob, stop } from "../audio.js";
import { audioFileTypes, canRecord, prepareAudio, recordMicrophone } from "../recording.js";
import { button, element } from "./ui.js";

export function createAudioPlayer() {
  const root = element("div", "sample-actions");
  const control = button("試聴する", "button");
  const status = element("span", "audio-status");
  status.setAttribute("role", "status");
  root.append(control, status);
  const owner = Symbol("journal-audio");
  let blob;
  let playing = false;

  function setAudio(nextBlob) {
    stop(owner);
    blob = nextBlob;
    root.hidden = !blob;
    control.textContent = "試聴する";
    status.textContent = "";
    delete status.dataset.error;
  }

  control.addEventListener("click", () => {
    if (playing) {
      stop(owner);
      return;
    }
    if (!blob) return;
    play(owner, sourceFromBlob(blob), { onStatus({ state }) {
      if (state === "position" || state === "ready") return;
      playing = state === "loading" || state === "playing";
      control.textContent = playing ? "停止する" : state === "error" ? "試聴を再試行" : "試聴する";
      status.dataset.error = String(state === "error");
      status.textContent = {
        loading: "試聴を準備中です。",
        playing: "再生中です。",
        stopped: "停止しました。",
        ended: "再生が終了しました。",
        error: "音声を再生できませんでした。",
      }[state];
    } });
  });
  setAudio();
  return { root, setAudio, stop: () => stop(owner) };
}

export function createAudioInput(onChange) {
  const root = element("section", "journal-audio");
  const player = createAudioPlayer();
  const record = button("録音を開始", "button record-button");
  const clock = element("span", "track-duration");
  const recordingControls = element("div", "sample-actions");
  recordingControls.append(record, clock);
  const file = element("input");
  file.type = "file";
  file.id = "journal-file";
  file.accept = audioFileTypes;
  file.setAttribute("aria-describedby", "journal-file-help journal-audio-status");
  const label = element("label", "", "音声ファイルを取り込む");
  label.htmlFor = file.id;
  const hint = element("p", "track-duration", "MP3、WAV、M4A、OGG、WebM（25 MiBまで）");
  hint.id = "journal-file-help";
  const status = element("p", "audio-status");
  status.id = "journal-audio-status";
  status.setAttribute("role", "status");
  const selected = element("p", "journal-audio-name");
  root.append(element("h2", "", "観察音声"), recordingControls, label, hint, file, status, selected, player.root);

  const supported = canRecord();
  const lifetime = new AbortController();
  let currentAudio;
  let operation;
  let stopRecording;
  let phase = "";

  function report(message, error = false) {
    status.textContent = message;
    status.dataset.error = String(error);
  }

  function setPhase(value) {
    phase = value;
    record.textContent = phase === "recording" ? "録音を停止" : "録音を開始";
    record.disabled = !supported || Boolean(phase && phase !== "recording");
    file.disabled = Boolean(stopRecording);
    player.root.hidden = !currentAudio || Boolean(stopRecording);
    onChange();
  }

  function showClock(seconds) {
    clock.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} / 5:00`;
  }

  if (!supported) report("この環境ではマイク録音を利用できません。音声ファイルを選んでください。");
  record.disabled = !supported;

  async function acquire(origin, getBlob) {
    operation?.abort();
    const controller = new AbortController();
    operation = controller;
    player.stop();
    setPhase(origin === "imported" ? "importing" : "permission");
    report(origin === "imported" ? "音声ファイルを確認中です。" : "マイクの使用を準備中です。");
    try {
      const blob = await getBlob(controller.signal);
      if (controller.signal.aborted) return;
      const audio = await prepareAudio(blob, origin, controller.signal);
      if (controller.signal.aborted) return;
      currentAudio = audio;
      const label = audio.originalFileName || "マイク録音";
      selected.textContent = `${label}（${Number(audio.durationSec.toFixed(2))}秒）`;
      player.setAudio(audio.blob);
      report("試聴できます。");
    } catch (error) {
      if (!controller.signal.aborted) {
        const fallback = origin === "imported" ? "音声を取り込めませんでした。" :
          "録音できませんでした。再試行するか、音声ファイルを選んでください。";
        const message = origin === "recorded" && error.name !== "Error" ? fallback : error.message || fallback;
        report(currentAudio ? `${message} 前の音声を引き続き試聴できます。` : message, true);
      }
    } finally {
      if (operation === controller) {
        operation = undefined;
        stopRecording = undefined;
        clock.textContent = "";
        setPhase("");
      }
    }
  }

  file.addEventListener("change", () => {
    const chosen = file.files[0];
    file.value = "";
    if (chosen) acquire("imported", () => chosen);
  });
  window.addEventListener("pagehide", () => {
    if (operation) {
      operation.abort();
      report(currentAudio ? "前の音声を引き続き試聴できます。" : "音声の取得を中止しました。");
    }
    player.stop();
  }, { signal: lifetime.signal });
  record.addEventListener("click", () => {
    if (phase === "recording") {
      stopRecording.abort();
      return;
    }
    stopRecording = new AbortController();
    acquire("recorded", (signal) => recordMicrophone({
      signal,
      stopSignal: stopRecording.signal,
      onStart() {
        player.stop();
        showClock(0);
        report("録音中です。");
        setPhase("recording");
      },
      onElapsed: showClock,
      onStop() {
        report("録音した音声を確認中です。");
        setPhase("checking");
      },
    }));
  });
  return {
    root, file,
    audio: () => currentAudio,
    busy: () => Boolean(operation),
    clearError() { file.removeAttribute("aria-invalid"); },
    missing() {
      report("音声を録音するか、試聴できるファイルを取り込んでください。", true);
      file.setAttribute("aria-invalid", "true");
      file.focus();
    },
    dispose() {
      lifetime.abort();
      const pending = operation;
      operation = undefined;
      pending?.abort();
      player.stop();
    },
  };
}

export async function checkStoredAudio(blob, signal) {
  if (!(blob instanceof Blob) || !blob.size) throw new Error("音声が見つかりません。");
  const source = sourceFromBlob(blob);
  try {
    return await inspectSource(source, signal);
  } finally {
    source.release();
  }
}
