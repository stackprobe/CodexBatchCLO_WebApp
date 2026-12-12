import { describeStorageError } from "../db.js";
import {
  createRecord, durationToMs, hasRecordingAudio, initialRecordingMetadata, initialSelection, validateRecordingMetadata,
} from "../model.js";
import { buildWaveform, formatTime } from "../range.js";

export async function renderRecordings(container, { db, workState, audio, navigate, refresh, notify }) {
  const [recordings, cards] = await Promise.all([db.list("recordings"), db.list("cards")]);
  if (!container.isConnected) return;
  const cardsByRecording = new Map();
  for (const card of cards) {
    if (!cardsByRecording.has(card.recordingId)) cardsByRecording.set(card.recordingId, []);
    cardsByRecording.get(card.recordingId).push(card);
  }
  const { selection, drafts } = workState.read();
  const selected = recordings.find(({ id }) => id === selection.recordingId);
  container.innerHTML = `
    <div class="screen-actions">
      <button type="button" class="primary" data-import>音声を取り込む</button>
      <input type="file" accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.opus,.flac,.webm,.mp4,.aif,.aiff" hidden>
      <button type="button" data-retry hidden>取り込みを再試行</button>
      <span class="muted" data-import-status role="status"></span>
    </div>
    <div data-shelf></div>`;
  const input = container.querySelector('input[type="file"]');
  const importButton = container.querySelector("[data-import]");
  const retry = container.querySelector("[data-retry]");
  const status = container.querySelector("[data-import-status]");
  const shelf = container.querySelector("[data-shelf]");
  let prepared;

  async function importRecording(file) {
    importButton.disabled = true;
    retry.hidden = true;
    notify();
    status.textContent = `「${file.name}」を取り込んでいます。`;
    try {
      if (!prepared) {
        let buffer;
        let durationMs;
        try {
          buffer = await audio.decode(file);
          durationMs = durationToMs(buffer.duration);
          if (!durationMs || !buffer.length || !buffer.numberOfChannels) throw new Error("Empty audio");
        } catch {
          if (container.isConnected) {
            notify(`「${file.name}」をこのブラウザで読み込めませんでした。別の音声を選んでください。`, { error: true });
          }
          return;
        }
        const recording = createRecord({
          ...initialRecordingMetadata(file.name),
          fileName: file.name, mimeType: file.type, blob: file,
          durationMs, waveform: buildWaveform(buffer),
        });
        prepared = { recording, buffer };
      }
      const { recording, buffer } = prepared;
      await workState.confirm([{ type: "put", store: "recordings", value: recording }]);
      audio.rememberBuffer(recording.id, buffer);
      prepared = undefined;
      if (workState.read().view === "recordings") {
        if (container.isConnected) {
          workState.update({ selection: { ...initialSelection(), recordingId: recording.id } });
        }
        notify(`「${recording.name}」を取り込みました。`);
        await refresh({ focus: true });
      }
    } catch (error) {
      if (container.isConnected) {
        retry.hidden = !prepared;
        notify(`「${file.name}」を取り込めませんでした。 ${describeStorageError(error)}`, { error: true });
      }
    } finally {
      importButton.disabled = false;
      status.textContent = "";
    }
  }

  importButton.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    prepared = undefined;
    importRecording(file);
  });
  retry.addEventListener("click", () => {
    if (prepared && !importButton.disabled) importRecording(prepared.recording.blob);
  });
  if (recordings.length === 0) {
    shelf.innerHTML = '<p class="panel muted">録音がありません。端末の音声ファイルを取り込んでください。</p>';
    return;
  }

  shelf.className = "split-layout";
  shelf.innerHTML = `
    <section class="panel" aria-labelledby="recordings-list-title">
      <h2 id="recordings-list-title">録音一覧</h2>
      <ul class="shelf-list" data-recordings></ul>
    </section>
    <section class="panel" aria-labelledby="recording-detail-title" data-detail>
      <h2 id="recording-detail-title">録音情報</h2>
      <p class="muted">一覧から録音を選んでください。</p>
    </section>`;
  const list = shelf.querySelector("[data-recordings]");
  for (const recording of recordings) {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.className = "shelf-item";
    button.type = "button";
    button.setAttribute("aria-pressed", String(recording.id === selected?.id));
    const name = document.createElement("strong");
    name.textContent = recording.name;
    const metrics = document.createElement("span");
    metrics.className = "muted time";
    metrics.textContent = `${formatTime(recording.durationMs)} ・ カード ${cardsByRecording.get(recording.id)?.length ?? 0}件`;
    button.append(name, metrics);
    for (const [value, className] of [[recording.location, "muted"], [recording.memo, "muted shelf-memo"]]) {
      if (!value) continue;
      const note = document.createElement("span");
      note.className = className;
      note.textContent = value;
      button.append(note);
    }
    button.addEventListener("click", () => navigate("recordings", { recordingId: recording.id }));
    row.append(button);
    list.append(row);
  }
  if (!selected) return;

  const recordingCards = cardsByRecording.get(selected.id) ?? [];
  const detail = shelf.querySelector("[data-detail]");
  detail.innerHTML = `
    <h2 id="recording-detail-title">録音情報</h2>
    <p data-file class="muted"></p>
    <p data-audio-error class="field-error" hidden>この録音の保存された音声が見つかりません。</p>
    <button type="button" class="primary" data-open data-screen-focus>区間を探す</button>
    <form class="recording-form" novalidate>
      <label for="recording-name">録音名</label>
      <input id="recording-name" name="name" aria-describedby="recording-name-error" required>
      <p id="recording-name-error" class="field-error" hidden></p>
      <label for="recording-location">場所</label>
      <input id="recording-location" name="location" aria-describedby="recording-location-error">
      <p id="recording-location-error" class="field-error" hidden></p>
      <label for="recording-memo">メモ</label>
      <textarea id="recording-memo" name="memo" rows="3" aria-describedby="recording-memo-error"></textarea>
      <p id="recording-memo-error" class="field-error" hidden></p>
      <div class="screen-actions">
        <button type="submit">保存</button>
        <button type="button" data-discard>変更を破棄</button>
      </div>
    </form>
    <h3 data-card-title></h3>
    <div data-cards></div>
    <div class="recording-delete">
      <button type="button" data-delete>録音を削除</button>
    </div>`;
  detail.querySelector("[data-file]").textContent = selected.fileName;
  detail.querySelector("[data-audio-error]").hidden = hasRecordingAudio(selected);
  detail.querySelector("[data-open]").addEventListener("click", () => {
    navigate("explorer", { recordingId: selected.id });
  });
  detail.querySelector("[data-card-title]").textContent = `保存済みカード（${recordingCards.length}件）`;
  const cardList = detail.querySelector("[data-cards]");
  if (!recordingCards.length) {
    cardList.innerHTML = '<p class="muted">保存済みのカードはありません。</p>';
  } else {
    const items = document.createElement("ul");
    items.className = "shelf-list";
    for (const card of recordingCards) {
      const row = document.createElement("li");
      const button = document.createElement("button");
      button.className = "shelf-item";
      button.type = "button";
      button.setAttribute("aria-pressed", String(card.id === selection.cardId));
      if (card.id === selection.cardId) {
        detail.querySelector("[data-open]").removeAttribute("data-screen-focus");
        button.setAttribute("data-screen-focus", "");
      }
      const name = document.createElement("strong");
      name.textContent = card.name;
      const times = document.createElement("span");
      times.className = "time muted";
      times.textContent = `${formatTime(card.startMs)} – ${formatTime(card.endMs)}`;
      button.append(name, times);
      button.addEventListener("click", () => {
        const target = { recordingId: selected.id, cardId: card.id };
        workState.update({ selection: { ...initialSelection(), ...target } });
        navigate("explorer", target);
      });
      row.append(button);
      items.append(row);
    }
    cardList.append(items);
  }

  const form = detail.querySelector("form");
  const discard = form.querySelector("[data-discard]");
  const remove = detail.querySelector("[data-delete]");
  const fields = ["name", "location", "memo"].map((key) => form.elements.namedItem(key));
  const formValue = () => Object.fromEntries(fields.map((field) => [field.name, field.value]));
  const draft = drafts.recordings[selected.id];
  for (const field of fields) field.value = draft?.[field.name] ?? selected[field.name];

  function showFieldErrors(errors = {}) {
    let first;
    for (const field of fields) {
      const message = form.querySelector(`#${field.id}-error`);
      message.textContent = errors[field.name] ?? "";
      message.hidden = !message.textContent;
      if (message.hidden) {
        field.removeAttribute("aria-invalid");
      } else {
        field.setAttribute("aria-invalid", "true");
        first ??= field;
      }
    }
    first?.focus();
  }

  async function changeRecording(operation, failure) {
    notify();
    const controls = [...detail.querySelectorAll("button, input, textarea")];
    controls.forEach((control) => { control.disabled = true; });
    try {
      await operation();
    } catch (error) {
      if (container.isConnected) notify(`${failure} ${describeStorageError(error)}`, { error: true });
    } finally {
      controls.forEach((control) => { control.disabled = false; });
    }
  }

  form.addEventListener("input", (event) => {
    workState.setDraft("recordings", selected.id, formValue());
    const field = event.target;
    field.removeAttribute("aria-invalid");
    const error = form.querySelector(`#${field.id}-error`);
    error.hidden = true;
    error.textContent = "";
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const result = validateRecordingMetadata(formValue());
    showFieldErrors(result.errors);
    if (!result.ok) return;
    changeRecording(async () => {
      await workState.confirm([{ type: "metadata", store: "recordings", id: selected.id, value: result.value }],
        { store: "recordings", key: selected.id });
      if (container.isConnected) {
        notify("録音情報を保存しました。");
        await refresh({ focus: true });
      }
    }, `録音「${selected.name}」の情報を保存できませんでした。`);
  });
  discard.addEventListener("click", () => changeRecording(async () => {
    await workState.discardDraft("recordings", selected.id);
    if (container.isConnected) {
      notify("録音情報の変更を破棄しました。");
      await refresh({ focus: true });
    }
  }, "録音情報の下書きを破棄できませんでした。"));
  remove.addEventListener("click", () => changeRecording(async () => {
    const references = (await db.list("cards")).filter((card) => card.recordingId === selected.id).length;
    if (!container.isConnected) return;
    const showReferences = (count) => notify(`「${selected.name}」は${count}件のカードが参照しているため削除できません。`, { error: true });
    if (references) {
      showReferences(references);
      return;
    }
    if (!window.confirm(`「${selected.name}」を削除しますか？`)) return;
    const result = await workState.deleteRecording(selected.id);
    if (result.ok) audio.forgetBuffer(selected.id);
    if (!container.isConnected) return;
    if (!result.ok) {
      showReferences(result.cardCount);
      return;
    }
    notify(`「${selected.name}」を削除しました。`);
    await refresh({ focus: true });
  }, `「${selected.name}」を削除できませんでした。`));
}
