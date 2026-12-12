import { limits } from "./model.js";

export const rangeStepMs = 100;

export function rangeCenter(range) {
  return (range.startMs + range.endMs) / 2;
}

export function minRangeWidth(durationMs) {
  return Math.min(durationMs, limits.minRangeMs);
}

export function moveRange(range, centerMs, durationMs) {
  const widthMs = range.endMs - range.startMs;
  const startMs = Math.max(0, Math.min(durationMs - widthMs, Math.round(centerMs - widthMs / 2)));
  return { startMs, endMs: startMs + widthMs };
}

export function resizeRange(range, widthMs, durationMs) {
  const width = Math.max(minRangeWidth(durationMs), Math.min(durationMs, Math.round(widthMs)));
  return moveRange({ startMs: 0, endMs: width }, rangeCenter(range), durationMs);
}

export function buildWaveform(buffer) {
  const count = Math.min(2048, buffer.length);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  return Array.from({ length: count }, (_, index) => {
    const start = Math.floor(index * buffer.length / count);
    const end = Math.floor((index + 1) * buffer.length / count);
    let min = Infinity;
    let max = -Infinity;
    for (const channel of channels) {
      for (let frame = start; frame < end; frame++) {
        const sample = channel[frame];
        if (sample < min) min = sample;
        if (sample > max) max = sample;
      }
    }
    return { min, max };
  });
}

export function formatTime(milliseconds) {
  const ms = Math.round(milliseconds);
  const minutes = String(Math.floor(ms / 60_000)).padStart(2, "0");
  const seconds = String(Math.floor(ms / 1000) % 60).padStart(2, "0");
  return `${minutes}:${seconds}.${String(ms % 1000).padStart(3, "0")}`;
}
