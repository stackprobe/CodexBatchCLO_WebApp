import { getSample } from "./catalog-data.js";
import { getObservation, getObservationAudio } from "./storage.js";

const storageKey = "bird-voice-notebook.compare";
let slots = restoreSlots();

function normalizeRef(ref) {
  if (ref?.kind === "sample" && getSample(ref.id)) return { kind: "sample", id: ref.id };
  if (ref?.kind === "observation" && typeof ref.id === "string" && ref.id) {
    return { kind: "observation", id: ref.id };
  }
  return null;
}

function normalizeSlots(value) {
  const a = normalizeRef(value?.a);
  const b = normalizeRef(value?.b);
  const duplicate = a && b && a.kind === b.kind && (a.id === b.id || a.kind === "observation");
  return { a, b: duplicate ? null : b };
}

function restoreSlots() {
  try {
    return normalizeSlots(JSON.parse(globalThis.localStorage.getItem(storageKey)));
  } catch {
    return normalizeSlots(null);
  }
}

export function getSlots() {
  return { a: slots.a && { ...slots.a }, b: slots.b && { ...slots.b } };
}

export function setSlots(value) {
  slots = normalizeSlots(value);
  try {
    globalThis.localStorage.setItem(storageKey, JSON.stringify(slots));
  } catch {
    // The open tab can still use the selected sources.
  }
  return getSlots();
}

export async function verifyObservationSlots() {
  const key = slots.a?.kind === "observation" ? "a" : "b";
  const ref = slots[key];
  if (ref?.kind !== "observation") return;
  try {
    const [observation, recording] = await Promise.all([getObservation(ref.id), getObservationAudio(ref.id)]);
    if ((!observation || !recording) && slots[key] === ref) setSlots({ ...slots, [key]: null });
  } catch {
    // A failed read can be retried when the source is opened.
  }
}

export function placeSample(sampleId, slot) {
  if (!getSample(sampleId) || (slot !== undefined && slot !== "a" && slot !== "b")) {
    return { status: "invalid" };
  }
  const existing = ["a", "b"].find((key) => slots[key]?.kind === "sample" && slots[key].id === sampleId);
  if (existing) return { status: "existing", slot: existing };
  const target = slot ?? ["a", "b"].find((key) => !slots[key]);
  if (!target) return { status: "choose-slot" };
  setSlots({ ...slots, [target]: { kind: "sample", id: sampleId } });
  return { status: "placed", slot: target };
}
