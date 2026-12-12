export function makeBirdPairKey(birdIds) {
  return JSON.stringify([...birdIds].sort());
}

function compareText(first, second) {
  if (first < second) return -1;
  if (first > second) return 1;
  return 0;
}

export function makeSourcePairKey(sources) {
  return JSON.stringify(sources
    .map(({ kind, id }) => ({ kind, id }))
    .sort((first, second) => compareText(first.kind, second.kind) || compareText(first.id, second.id)));
}

export function toLocalDateTime(value = new Date()) {
  if (value === null || value === "") return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";

  const pad = (number, width = 2) => String(number).padStart(width, "0");
  const day = [pad(date.getFullYear(), 4), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
  const time = [pad(date.getHours()), pad(date.getMinutes())].join(":");
  return `${day}T${time}`;
}

export function localDateTimeToUtc(value) {
  if (typeof value !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(value)) {
    return null;
  }

  const date = new Date(value);
  // The round trip catches invalid calendar dates and skipped local times.
  if (toLocalDateTime(date) !== value.slice(0, 16)) return null;
  return date.toISOString();
}
