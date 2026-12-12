import { hasRecordingAudio, isValidRange, isValidWalkGap, walkGapError } from "./model.js";

export function createAudioService() {
  const listeners = new Set();
  const buffers = new Map();
  let context;
  let active;

  function getContext() {
    const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AudioContext) throw new Error("このブラウザでは音声を扱えません。");
    return context ??= new AudioContext();
  }

  function publish(state) {
    for (const listener of listeners) listener(state);
  }

  async function decode(blob) {
    if (!(blob instanceof Blob) || !blob.size) throw new Error("音声データがありません。");
    const audio = getContext();
    return audio.decodeAudioData(await blob.arrayBuffer());
  }

  function rememberBuffer(recordingId, buffer) {
    buffers.delete(recordingId);
    buffers.set(recordingId, buffer);
    if (buffers.size > 4) buffers.delete(buffers.keys().next().value);
  }

  function getBuffer(recording) {
    if (!hasRecordingAudio(recording)) {
      return Promise.reject(new Error("保存された音声データが見つかりません。"));
    }
    if (buffers.has(recording.id)) {
      const buffer = buffers.get(recording.id);
      rememberBuffer(recording.id, buffer);
      return Promise.resolve(buffer);
    }
    const pending = decode(recording.blob).catch((error) => {
      if (buffers.get(recording.id) === pending) buffers.delete(recording.id);
      throw error;
    });
    rememberBuffer(recording.id, pending);
    return pending;
  }

  function release() {
    const operation = active;
    active = undefined;
    if (!operation) return;
    if (operation.frame !== undefined) cancelAnimationFrame(operation.frame);
    for (const source of operation.sources) {
      source.onended = null;
      try {
        source.stop();
      } catch (error) {
        if (error.name !== "InvalidStateError") throw error;
      } finally {
        source.disconnect();
      }
    }
  }

  function stop() {
    release();
    publish({ status: "stopped" });
  }

  async function playSegment(recording, range, { loop = false } = {}) {
    release();
    const operation = { sources: [] };
    active = operation;
    publish({ status: "preparing", recordingId: recording.id });
    try {
      if (active !== operation) return;
      if (!isValidRange(range, recording.durationMs)) throw new Error("再生する範囲が無効です。");
      const audio = getContext();
      const [buffer] = await Promise.all([getBuffer(recording), audio.resume()]);
      if (active !== operation) return;
      const start = range.startMs / 1000;
      const end = Math.min(range.endMs / 1000, buffer.duration);
      const length = end - start;
      if (!(length > 0)) throw new Error("再生する範囲に音声がありません。");
      const source = audio.createBufferSource();
      operation.sources.push(source);
      source.buffer = buffer;
      source.connect(audio.destination);
      source.onended = () => {
        if (active === operation) stop();
      };
      const startedAt = audio.currentTime;
      if (loop) {
        source.loop = true;
        source.loopStart = start;
        source.loopEnd = end;
        source.start(startedAt, start);
      } else {
        source.start(startedAt, start, length);
      }
      function updatePosition() {
        if (active !== operation) return;
        const elapsed = Math.max(0, audio.currentTime - startedAt);
        const offset = loop ? elapsed % length : Math.min(length, elapsed);
        publish({ status: "playing", recordingId: recording.id, positionMs: (start + offset) * 1000 });
        if (active === operation) operation.frame = requestAnimationFrame(updatePosition);
      }
      updatePosition();
    } catch {
      if (active !== operation) return;
      release();
      const reason = hasRecordingAudio(recording) ? "音声を再生できませんでした。" : "保存された音声が見つかりません。";
      publish({ status: "error", recordingId: recording.id, message: `「${recording.name}」の${reason}` });
    }
  }

  async function playWalk(segments, { resolveSegment } = {}) {
    release();
    if (!segments.length) {
      publish({ status: "stopped" });
      return;
    }
    const operation = { sources: [] };
    active = operation;
    publish({ status: "preparing" });
    let failedRowId = segments[0].rowId;
    try {
      if (active !== operation) return;
      const audio = getContext();
      const recordings = new Map();
      const prepare = async (segment, index) => {
        const { gapMs, rowId } = segment;
        const rowError = (message, cause) => Object.assign(new Error(message, { cause }), { rowId });
        let resolved;
        try {
          resolved = resolveSegment ? await resolveSegment(segment) : segment;
        } catch (error) {
          throw rowError(error.message || "この行の参照先を読み込めませんでした。", error);
        }
        if (active !== operation) return;
        const { recording, startMs, endMs } = resolved;
        if (!recording || !isValidRange(resolved, recording.durationMs)) {
          throw rowError("再生する区間が見つかりません。");
        }
        const gap = index < segments.length - 1 ? gapMs : 0;
        if (!isValidWalkGap(gap)) throw rowError(walkGapError);
        let buffer;
        try {
          if (!recordings.has(recording.id)) recordings.set(recording.id, getBuffer(recording));
          buffer = await recordings.get(recording.id);
        } catch (error) {
          throw rowError(hasRecordingAudio(recording)
            ? "この行の音声を準備できませんでした。"
            : "この行の保存された音声が見つかりません。", error);
        }
        const offset = startMs / 1000;
        const length = Math.min(endMs / 1000, buffer.duration) - offset;
        if (!(length > 0)) throw rowError("再生する範囲に音声がありません。");
        return { rowId, buffer, offset, length, gap: gap / 1000 };
      };
      const [prepared] = await Promise.all([Promise.all(segments.map(prepare)), audio.resume()]);
      if (active !== operation) return;

      const timeline = prepared.map(({ rowId, buffer, offset, length, gap }) => {
        failedRowId = rowId;
        const source = audio.createBufferSource();
        operation.sources.push(source);
        source.buffer = buffer;
        source.connect(audio.destination);
        return { rowId, source, offset, length, gap };
      });
      timeline.at(-1).source.onended = () => {
        if (active !== operation) return;
        release();
        publish({ status: "stopped", completed: true });
      };
      let nextStart = audio.currentTime + 0.05;
      for (const entry of timeline) {
        failedRowId = entry.rowId;
        entry.start = nextStart;
        entry.end = entry.start + entry.length;
        entry.source.start(entry.start, entry.offset, entry.length);
        nextStart = entry.end + entry.gap;
      }
      let index = 0;
      let previousRowId;
      let previousGap;
      function updateRow() {
        if (active !== operation) return;
        const now = audio.currentTime;
        while (index < timeline.length - 1 && now >= timeline[index + 1].start) index++;
        const { rowId, start, end } = timeline[index];
        const gap = now >= end;
        if (now >= start && now < nextStart && (rowId !== previousRowId || gap !== previousGap)) {
          previousRowId = rowId;
          previousGap = gap;
          publish({ status: "playing", rowId, gap });
        }
        if (active === operation) operation.frame = requestAnimationFrame(updateRow);
      }
      updateRow();
    } catch (error) {
      if (active !== operation) return;
      release();
      publish({
        status: "error",
        rowId: error.rowId ?? failedRowId,
        message: error.rowId ? error.message : "この行の音声を再生できませんでした。",
      });
    }
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return {
    decode, getBuffer, rememberBuffer, playSegment, playWalk, stop, subscribe,
    forgetBuffer: (recordingId) => buffers.delete(recordingId),
  };
}
