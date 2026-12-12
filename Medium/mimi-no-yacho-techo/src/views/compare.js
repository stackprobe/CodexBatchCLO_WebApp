import { getSample } from "../catalog-data.js";
import { getSlots, setSlots } from "../compare-state.js";
import { makeSourcePairKey } from "../model.js";
import { getObservation, saveNote } from "../storage.js";
import { createTrack } from "./compare-track.js";
import { createNotesList } from "./notes.js";
import { button, element } from "./ui.js";

export function mount(container, context, navigate) {
  let slots = getSlots();
  let activeTrack;
  let pairKey;
  let saving = false;
  let disposed = false;
  let observationGuide;

  const heading = element("div", "page-heading");
  heading.append(
    element("h1", "", "聞き比べ"),
    element("p", "", "AとBを切り替えて、鳴く間隔や音の上がり下がりを聞いてみましょう。"),
  );
  const navigation = element("div", "compare-bar");
  const catalog = element("a", "button button-secondary", "図鑑を開く");
  catalog.href = "#/catalog";
  const swap = button("AとBを入れ替え");
  const review = button("候補を見直す");
  review.hidden = true;
  const quiz = button("この組み合わせでクイズ");
  quiz.hidden = true;
  navigation.append(catalog, swap, review, quiz);

  const workspace = element("div", "compare-layout");
  const notes = element("section", "compare-notes");
  const notesContainer = element("div");
  const notesList = createNotesList(notesContainer);
  const form = element("form", "note-form");
  const label = element("label", "", "聞き取れた手がかり（1,000文字まで）");
  label.htmlFor = "listening-note";
  const body = element("textarea");
  body.id = label.htmlFor;
  body.rows = 4;
  body.maxLength = 1000;
  body.setAttribute("aria-describedby", "note-availability note-result");
  const availability = element("p", "note-status");
  availability.id = "note-availability";
  const result = element("p", "note-status");
  result.id = "note-result";
  result.setAttribute("role", "status");
  const submit = button("メモを保存", "button");
  submit.type = "submit";
  form.append(label, body, submit, availability, result);
  notes.append(element("h2", "", "聞き分けメモ"), form, notesContainer);

  const tracks = {};
  for (const key of ["a", "b"]) {
    tracks[key] = createTrack(key, {
      activate(track) {
        activeTrack?.stopPlayback();
        activeTrack = track;
      },
      selectSample,
      onAvailability: updateControls,
      onRetry: () => refreshObservationGuide(true),
      onMissing(key) {
        slots = setSlots({ ...slots, [key]: null });
        showSlots();
      },
    });
    workspace.append(tracks[key].root);
  }

  function updateControls() {
    const ready = tracks.a.ready() && tracks.b.ready();
    body.disabled = !pairKey;
    body.readOnly = saving;
    submit.disabled = saving || !ready;
    swap.disabled = saving || !pairKey;
    review.disabled = saving;
    quiz.disabled = saving;
    tracks.a.select.disabled = tracks.b.select.disabled = saving;
    availability.textContent = ready ? "" : "二つの音源が試聴できるとメモを保存できます。";
  }

  function showSlots() {
    const [first, second] = [slots.a, slots.b].map((ref) =>
      ref?.kind === "sample" ? getSample(ref.id) : undefined);
    quiz.hidden = !(first && second && first.birdId !== second.birdId);
    const nextKey = slots.a && slots.b ? makeSourcePairKey([slots.a, slots.b]) : null;
    if (nextKey !== pairKey) {
      pairKey = nextKey;
      notesList.load(pairKey && { pairKey });
    }
    tracks.a.setSource(slots.a, slots.b);
    tracks.b.setSource(slots.b, slots.a);
    refreshObservationGuide();
    updateControls();
  }

  function refreshObservationGuide(retry = false) {
    const ref = [slots.a, slots.b].find((source) => source?.kind === "observation");
    const id = ref?.id ?? context?.observationId;
    const target = slots.b?.kind === "observation" ? "a" : "b";
    const previous = observationGuide;
    if (!retry && previous?.id === id && previous?.target === target) return;
    const guide = { id, target };
    observationGuide = guide;
    review.hidden = true;
    tracks.a.setPreferredBirds([]);
    tracks.b.setPreferredBirds([]);
    if (!id) return;

    getObservation(id).then((observation) => {
      if (disposed || observationGuide !== guide || !observation) return;
      tracks[target].setPreferredBirds(observation.candidateBirdIds);
      review.hidden = false;
    }).catch(() => {
      // The source controls provide the load error and retry.
    });
  }

  function canLeave() {
    return !saving && (!body.value || window.confirm("入力中の聞き分けメモがあります。移動しますか？"));
  }

  function selectSample(key, id) {
    if (!canLeave()) {
      tracks[key].syncSelection();
      return;
    }
    body.value = "";
    clearResult();
    slots = setSlots({ ...slots, [key]: id ? { kind: "sample", id } : null });
    showSlots();
  }

  function clearResult() {
    result.textContent = "";
    result.removeAttribute("data-error");
    body.removeAttribute("aria-invalid");
  }

  swap.addEventListener("click", () => {
    slots = setSlots({ a: slots.b, b: slots.a });
    showSlots();
  });
  quiz.addEventListener("click", () => {
    if (!quiz.hidden) navigate("#/quiz", { sampleIds: [slots.a.id, slots.b.id] });
  });
  review.addEventListener("click", () => {
    const { id, target } = observationGuide;
    const sample = slots[target];
    navigate(`#/journal/${encodeURIComponent(id)}/edit`, {
      suggestedBirdId: sample?.kind === "sample" ? getSample(sample.id)?.birdId : undefined,
      returnHash: "#/compare",
      returnContext: { observationId: id },
    });
  });
  body.addEventListener("input", clearResult);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const text = body.value.trim();
    if (!text || text.length > 1000) {
      result.dataset.error = "true";
      result.textContent = "メモは空白を除いて1〜1,000文字で入力してください。";
      body.setAttribute("aria-invalid", "true");
      body.focus();
      return;
    }
    clearResult();
    saving = true;
    result.textContent = "メモを保存中です。";
    updateControls();
    try {
      await saveNote({ sources: [slots.a, slots.b], body: text });
      if (!disposed) {
        body.value = "";
        result.textContent = "メモを保存しました。";
        notesList.load({ pairKey });
      }
    } catch {
      if (!disposed) {
        result.dataset.error = "true";
        result.textContent = "メモを保存できませんでした。もう一度保存してください。";
      }
    } finally {
      saving = false;
      if (!disposed) updateControls();
    }
  });

  container.replaceChildren(heading, navigation, workspace, notes);
  showSlots();
  return { canLeave, dispose() {
    disposed = true;
    tracks.a.dispose();
    tracks.b.dispose();
    notesList.load(null);
  } };
}
