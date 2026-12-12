import { inspectSource, sourceFromBlob } from "./audio.js";

const maxFileSize = 25 * 1024 * 1024;
const maxRecordingSec = 300;

export const audioFileTypes = ".mp3,.wav,.m4a,.ogg,.webm,audio/mpeg,audio/wav,audio/mp4,audio/ogg,audio/webm";

async function detectAudioType(blob) {
  const bytes = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  const tag = (offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
  if (tag(0, 4) === "OggS") return "audio/ogg";
  if (tag(8, 4) === "WAVE" && ["RIFF", "RF64", "RIFX"].includes(tag(0, 4))) return "audio/wav";
  if (tag(4, 4) === "ftyp") return "audio/mp4";
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return "audio/webm";
  }
  const mpegFrame = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0;
  if (tag(0, 3) === "ID3" || mpegFrame) return "audio/mpeg";
  return null;
}

export async function prepareAudio(blob, origin, signal) {
  if (!blob.size) throw new Error("音声が空です。別のファイルを選ぶか、録り直してください。");
  if (origin === "imported" && blob.size > maxFileSize) {
    throw new Error("ファイルは25 MiB以下にしてください。");
  }
  const mimeType = origin === "recorded" ? "audio/wav" : await detectAudioType(blob);
  if (!mimeType) throw new Error("MP3、WAV、M4A、OGG、WebMの音声ファイルを選んでください。");
  signal.throwIfAborted();
  const media = blob.type === mimeType ? blob : blob.slice(0, blob.size, mimeType);
  const source = sourceFromBlob(media);
  try {
    const durationSec = await inspectSource(source, signal);
    return { blob: media, mimeType, durationSec, origin, originalFileName: blob.name ?? "" };
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error("再生できる音声として読み込めませんでした。破損や対応形式を確認してください。");
  } finally {
    source.release();
  }
}

export function canRecord() {
  return Boolean(globalThis.isSecureContext && navigator.mediaDevices?.getUserMedia &&
    globalThis.AudioContext && globalThis.AudioWorkletNode);
}

function makeWave(chunks, frames, rate) {
  const header = new DataView(new ArrayBuffer(44));
  const bytes = frames * 2;
  const tag = (offset, text) => {
    for (let index = 0; index < text.length; index++) header.setUint8(offset + index, text.charCodeAt(index));
  };
  tag(0, "RIFF");
  header.setUint32(4, 36 + bytes, true);
  tag(8, "WAVEfmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  tag(36, "data");
  header.setUint32(40, bytes, true);
  return new Blob([header.buffer, ...chunks], { type: "audio/wav" });
}

export async function recordMicrophone({ signal, stopSignal, onStart, onElapsed, onStop }) {
  if (!canRecord()) throw new Error("この環境では録音できません。音声ファイルを選んでください。");
  signal.throwIfAborted();
  const context = new AudioContext();
  let stream;
  let input;
  let recorder;
  let timer;
  let elapsedTimer;
  let finishTimer;
  const events = new AbortController();

  function releaseMicrophone() {
    for (const track of stream?.getTracks() ?? []) track.stop();
    stream = undefined;
  }

  function close() {
    releaseMicrophone();
    if (context.state !== "closed") context.close().catch(() => {});
  }

  signal.addEventListener("abort", close, { once: true, signal: events.signal });
  try {
    // Resume from the user's click before waiting for the permission prompt.
    const resumed = context.resume();
    resumed.catch(() => {});
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
    signal.throwIfAborted();
    if (!context.audioWorklet) throw new Error("この環境では録音を開始できません。");
    await Promise.all([
      resumed,
      context.audioWorklet.addModule(new URL("./recording-worklet.js", import.meta.url)),
    ]);
    signal.throwIfAborted();
    input = context.createMediaStreamSource(stream);
    recorder = new AudioWorkletNode(context, "journal-recorder", {
      channelCount: 1, channelCountMode: "explicit",
    });
    return await new Promise((resolve, reject) => {
      const chunks = [];
      let frames = 0;
      let stopping = false;
      const fail = () => reject(new Error("録音を完了できませんでした。"));
      const options = { signal: events.signal };
      signal.addEventListener("abort", () => reject(signal.reason), options);
      stopSignal.addEventListener("abort", finish, options);
      recorder.addEventListener("processorerror", fail, options);
      for (const track of stream.getAudioTracks()) {
        if (track.readyState === "ended") {
          fail();
          return;
        }
        track.addEventListener("ended", fail, options);
      }

      function stopCapture() {
        if (stopping) return;
        stopping = true;
        clearTimeout(timer);
        clearInterval(elapsedTimer);
        releaseMicrophone();
        onStop();
      }

      function finish() {
        stopCapture();
        recorder.port.postMessage("stop");
        finishTimer = setTimeout(fail, 5000);
      }

      recorder.port.onmessage = ({ data }) => {
        if (data.finished) {
          stopCapture();
          if (frames) resolve(makeWave(chunks, frames, context.sampleRate));
          else fail();
          return;
        }
        chunks.push(new Uint8Array(data.buffer, 0, data.length * 2));
        frames += data.length;
      };
      recorder.connect(context.destination);
      input.connect(recorder);
      const started = performance.now();
      onStart();
      elapsedTimer = setInterval(() => {
        onElapsed(Math.min(maxRecordingSec, Math.floor((performance.now() - started) / 1000)));
      }, 250);
      timer = setTimeout(finish, maxRecordingSec * 1000);
      if (stopSignal.aborted) finish();
    });
  } catch (error) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      throw new Error("マイクの使用が許可されませんでした。再試行するか、音声ファイルを選んでください。");
    }
    if (error.name === "NotFoundError") {
      throw new Error("使用できるマイクが見つかりません。音声ファイルを選んでください。");
    }
    throw error;
  } finally {
    events.abort();
    clearTimeout(timer);
    clearInterval(elapsedTimer);
    clearTimeout(finishTimer);
    recorder?.port.close();
    recorder?.disconnect();
    input?.disconnect();
    close();
  }
}
