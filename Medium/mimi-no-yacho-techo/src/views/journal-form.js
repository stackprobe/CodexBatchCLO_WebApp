import { getBird, listBirds } from "../catalog-data.js";
import { localDateTimeToUtc, toLocalDateTime } from "../model.js";
import { createObservation, updateObservation } from "../storage.js";
import { createAudioInput } from "./journal-audio.js";
import { button, element } from "./ui.js";

function field(id, label, input) {
  const root = element("div", "journal-field");
  const caption = element("label", "", label);
  caption.htmlFor = input.id = `journal-${id}`;
  const error = element("p", "field-error");
  error.id = `${input.id}-error`;
  error.setAttribute("role", "status");
  input.setAttribute("aria-describedby", error.id);
  root.append(caption, input, error);
  return { root, input, error, control: input };
}

function candidates(initialIds, suggestedBirdId) {
  const root = element("fieldset");
  const choices = element("div", "journal-candidates");
  const controls = [];
  for (const { birdId, nameJa } of listBirds()) add(birdId, nameJa);
  for (const id of initialIds) {
    if (!getBird(id)) add(id, `図鑑にない候補（${id}）`);
  }
  function add(id, name) {
    const label = element("label", "journal-candidate");
    const control = element("input");
    control.type = "checkbox";
    control.value = id;
    control.checked = initialIds.includes(id);
    label.append(control, element("span", "", name));
    choices.append(label);
    controls.push(control);
  }
  const error = element("p", "field-error");
  error.id = "journal-candidates-error";
  error.setAttribute("role", "status");
  root.setAttribute("aria-describedby", error.id);
  root.append(element("legend", "", "候補の鳥"), choices, error);
  const suggested = controls.find((control) => control.value === suggestedBirdId);
  const bird = getBird(suggestedBirdId);
  if (bird && suggested && !suggested.checked) {
    const addSuggestion = button(`「${bird.nameJa}」を候補に追加`);
    const proposal = element("div", "journal-proposal");
    proposal.append(element("p", "", "聞き比べで選んだ鳥"), addSuggestion);
    root.insertBefore(proposal, choices);
    addSuggestion.addEventListener("click", () => {
      suggested.checked = true;
      suggested.dispatchEvent(new Event("change", { bubbles: true }));
      suggested.focus();
    });
    suggested.addEventListener("change", () => { proposal.hidden = suggested.checked; });
  }
  return {
    root, input: root, error, control: controls.find((control) => !getBird(control.value)) ?? controls[0],
    values: () => controls.filter(({ checked }) => checked).map(({ value }) => value),
  };
}

export function createJournalForm({ observation, context, navigate, detailHash }) {
  const form = element("form", "journal-form");
  form.noValidate = true;
  const details = element("fieldset", "journal-fields");
  const datetime = field("date", "観察日時（必須）", element("input"));
  datetime.input.type = "datetime-local";
  datetime.input.required = true;
  datetime.input.value = observation ? toLocalDateTime(observation.observedAt) : toLocalDateTime();
  const location = field("location", "場所のメモ（120文字まで）", element("input"));
  location.input.type = "text";
  location.input.value = observation?.location ?? "";
  const features = field("features", "聞き取った特徴（1,000文字まで）", element("textarea"));
  features.input.rows = 4;
  features.input.value = observation?.features ?? "";
  const birds = candidates([...new Set(observation?.candidateBirdIds ?? context?.candidateBirdIds ?? [])],
    context?.suggestedBirdId);
  details.append(element("legend", "", "観察内容"), datetime.root, location.root, birds.root, features.root);

  const actions = element("div", "sample-actions");
  const submit = button("観察を保存", "button");
  submit.type = "submit";
  const cancel = button("取消");
  const result = element("p", "note-status");
  result.setAttribute("role", "status");
  actions.append(submit, cancel);

  let audioInput;
  let saving = false;
  let saved = false;
  let disposed = false;
  if (!observation) {
    audioInput = createAudioInput(updateControls);
    form.append(audioInput.root);
  }
  form.append(details, actions, result);

  function values() {
    return {
      observedAt: datetime.input.value,
      location: location.input.value,
      candidateBirdIds: birds.values(),
      features: features.input.value,
    };
  }
  const initial = values();

  function updateControls() {
    submit.disabled = saving || Boolean(audioInput?.busy());
    details.disabled = saving;
    cancel.disabled = saving;
    if (audioInput) {
      audioInput.root.inert = saving;
      if (audioInput.audio()) audioInput.clearError();
    }
  }

  function showError(field, message) {
    field.error.textContent = message;
    if (message) field.input.setAttribute("aria-invalid", "true");
    else field.input.removeAttribute("aria-invalid");
  }

  for (const entry of [datetime, location, birds, features]) {
    entry.root.addEventListener("input", () => showError(entry, ""));
    entry.root.addEventListener("change", () => showError(entry, ""));
  }

  function validate(draft) {
    const date = localDateTimeToUtc(draft.observedAt);
    const invalid = [
      [datetime, date ? "" : "有効な観察日時を入力してください。"],
      [location, draft.location.trim().length > 120 ? "場所は120文字以内で入力してください。" : ""],
      [birds, draft.candidateBirdIds.every(getBird) ? "" : "図鑑にない候補の選択を解除してください。"],
      [features, draft.features.trim().length > 1000 ? "特徴は1,000文字以内で入力してください。" : ""],
    ];
    for (const [entry, message] of invalid) showError(entry, message);
    const first = invalid.find(([, message]) => message);
    if (first) {
      first[0].control.focus();
      return null;
    }
    return observation && draft.observedAt === initial.observedAt ? observation.observedAt : date;
  }

  cancel.addEventListener("click", () => navigate(context?.returnHash ?? detailHash ?? "#/journal", context?.returnContext));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled || saved) return;
    const draft = values();
    const observedAt = validate(draft);
    if (!observedAt) return;
    const audio = audioInput?.audio();
    if (audioInput && !audio) {
      audioInput.missing();
      return;
    }
    saving = true;
    delete result.dataset.error;
    result.textContent = "観察を保存中です。";
    updateControls();
    try {
      const fields = { ...draft, observedAt };
      if (observation) await updateObservation({ ...fields, observationId: observation.observationId });
      const id = observation?.observationId ?? (await createObservation(fields, audio)).observationId;
      saved = true;
      saving = false;
      if (!disposed) navigate(`#/journal/${encodeURIComponent(id)}`, { saved: true });
    } catch {
      if (!disposed) {
        result.dataset.error = "true";
        result.textContent = "観察を保存できませんでした。入力を保持しています。もう一度保存してください。";
      }
    } finally {
      saving = false;
      if (!disposed) updateControls();
    }
  });

  return {
    root: form,
    canLeave() {
      if (saving) return false;
      const dirty = audioInput?.busy() || audioInput?.audio() || JSON.stringify(values()) !== JSON.stringify(initial);
      return saved || !dirty || window.confirm("未保存の観察内容または音声があります。移動しますか？");
    },
    dispose() {
      disposed = true;
      audioInput?.dispose();
    },
  };
}
