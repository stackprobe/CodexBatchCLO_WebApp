import { describeStorageError } from "../db.js";
import { cardPlaybackIssue, createRecord, initialCardDraft, limits, validateCard } from "../model.js";
import { formatTime } from "../range.js";

export function renderCardForm(container, {
  workState, audio, navigate, refresh, notify, recording, card, draftKey, getRange, focusRange, setRangeLocked,
}) {
  container.innerHTML = `
    <section class="panel card-panel" aria-labelledby="card-form-title">
      <h2 id="card-form-title"></h2>
      <form class="card-form" novalidate>
        <fieldset>
          <label for="card-name">カード名</label>
          <input id="card-name" name="name" aria-describedby="card-name-error" required>
          <p id="card-name-error" class="field-error" hidden></p>
          <label for="card-tags">タグ</label>
          <input id="card-tags" name="tags" aria-describedby="card-tags-help card-tags-error">
          <p id="card-tags-help" class="muted">読点またはカンマで区切ります。</p>
          <p id="card-tags-error" class="field-error" hidden></p>
          <label for="card-memo">メモ</label>
          <textarea id="card-memo" name="memo" rows="3" aria-describedby="card-memo-error"></textarea>
          <p id="card-memo-error" class="field-error" hidden></p>
          <p class="field-error" data-range-error tabindex="-1" role="alert" hidden></p>
          <div class="screen-actions">
            <button type="submit" class="primary">保存</button>
            <button type="button" data-discard>変更を破棄</button>
          </div>
        </fieldset>
      </form>
    </section>`;
  container.querySelector("h2").textContent = card ? "カードを編集" : "新しいカード";
  const form = container.querySelector("form");
  const fieldset = form.querySelector("fieldset");
  const rangeError = form.querySelector("[data-range-error]");
  const fields = ["name", "tags", "memo"].map((name) => form.elements.namedItem(name));
  const initial = card ?? initialCardDraft(recording.id, getRange());
  const draft = workState.read().drafts.cards[draftKey];
  for (const field of fields) {
    const value = draft?.[field.name] ?? initial[field.name];
    field.value = Array.isArray(value) ? value.join("、") : value;
  }

  const readInput = () => ({
    ...Object.fromEntries(fields.map(({ name, value }) => [name, value])),
    recordingId: recording.id,
    ...getRange(),
  });

  function setFieldError(field, message = "") {
    const error = form.querySelector(`#${field.id}-error`);
    error.textContent = message;
    error.hidden = !message;
    if (message) field.setAttribute("aria-invalid", "true");
    else field.removeAttribute("aria-invalid");
  }

  function showErrors(errors = {}) {
    for (const field of fields) setFieldError(field, errors[field.name]);
    rangeError.textContent = errors.range ?? errors.recordingId ?? "";
    rangeError.hidden = !rangeError.textContent;
    const first = fields.find((field) => errors[field.name]);
    if (first) first.focus();
    else if (errors.range) focusRange();
    else if (errors.recordingId) rangeError.focus();
  }

  async function changeCard(operation, failure) {
    if (fieldset.disabled) return;
    notify();
    fieldset.disabled = true;
    setRangeLocked(true);
    try {
      await operation();
    } catch (error) {
      if (container.isConnected) {
        fieldset.disabled = false;
        setRangeLocked(false);
        if (error.errors) showErrors(error.errors);
        notify(`${failure} ${describeStorageError(error)}`, { error: true });
      }
    } finally {
      fieldset.disabled = false;
      setRangeLocked(false);
    }
  }

  form.addEventListener("input", ({ target }) => {
    workState.setDraft("cards", draftKey, readInput());
    setFieldError(target);
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (fieldset.disabled) return;
    const input = readInput();
    const result = validateCard(input, recording);
    showErrors(result.errors);
    workState.setDraft("cards", draftKey, input);
    if (!result.ok) return;
    changeCard(async () => {
      const value = card ? { ...result.value, id: card.id } : createRecord(result.value);
      await workState.confirm([{ type: card ? "update" : "put", store: "cards", value }],
        { store: "cards", key: draftKey });
      if (!container.isConnected) return;
      if (card) {
        audio.stop();
        await refresh({ focus: true });
      } else {
        await navigate("explorer", { recordingId: recording.id, cardId: value.id });
      }
      if (workState.read().selection.cardId === value.id) notify(`「${value.name}」を保存しました。`);
    }, `「${result.value.name}」を保存できませんでした。`);
  });
  form.querySelector("[data-discard]").addEventListener("click", () => changeCard(async () => {
    await workState.discardDraft("cards", draftKey, { resetRangeFor: card ? undefined : recording.id });
    if (!container.isConnected) return;
    audio.stop();
    notify("カードの変更を破棄しました。");
    await refresh({ focus: true });
  }, "カードの下書きを破棄できませんでした。"));
}

export async function renderCards(container, { db, workState, audio, navigate, refresh, notify }) {
  const { selection, cardPicker } = workState.read();
  const [cards, recordings] = await Promise.all([db.list("cards"), db.list("recordings")]);
  if (!container.isConnected) return;
  const recordingsById = new Map(recordings.map((recording) => [recording.id, recording]));
  let selectedId = selection.cardId;
  let busy = false;
  let playing;

  container.innerHTML = `
    <div class="screen-actions" data-picker hidden>
      <button type="button" class="primary" data-choose disabled></button>
      <button type="button" data-cancel>キャンセル</button>
    </div>
    <div data-empty class="panel" hidden></div>
    <ul class="shelf-list" data-card-list></ul>`;
  const choose = container.querySelector("[data-choose]");
  const list = container.querySelector("[data-card-list]");
  const choices = new Map();
  const issueFor = (card) => cardPlaybackIssue(card, recordingsById.get(card.recordingId));
  const selectedCard = () => cards.find((card) => card.id === selectedId && !issueFor(card));

  function selectCard(cardId) {
    selectedId = cardId;
    workState.update({ selection: { ...workState.read().selection, cardId } });
    if (cardPicker) {
      choose.disabled = !selectedCard();
    } else {
      for (const [id, button] of choices) button.setAttribute("aria-pressed", String(id === cardId));
    }
  }

  if (cardPicker) {
    const { walkId, mode } = cardPicker;
    const { rowId } = cardPicker;
    container.querySelector("[data-picker]").hidden = false;
    choose.textContent = mode === "replace" ? "選んだカードに差し替える" : "選んだカードを追加";
    choose.disabled = !selectedCard();
    choose.addEventListener("click", () => {
      const card = selectedCard();
      if (card) navigate("walks", { walkId, rowId: mode === "replace" ? rowId : null, cardId: card.id });
    });
    container.querySelector("[data-cancel]").addEventListener("click", () => navigate("walks", { walkId, rowId }));
  }
  if (!cards.length) {
    const empty = container.querySelector("[data-empty]");
    empty.hidden = false;
    empty.textContent = "保存済みのカードはありません。";
    const open = document.createElement("button");
    open.type = "button";
    open.textContent = "録音棚を開く";
    open.addEventListener("click", () => navigate("recordings"));
    const actions = document.createElement("div");
    actions.className = "screen-actions";
    actions.append(open);
    empty.append(actions);
    return;
  }

  function openCard(card) {
    return navigate("explorer", { recordingId: card.recordingId, cardId: card.id });
  }

  async function changeShelf(operation, failure, button) {
    if (busy) return;
    notify();
    busy = true;
    button.disabled = true;
    try {
      await operation();
    } catch (error) {
      if (container.isConnected) notify(`${failure} ${describeStorageError(error)}`, { error: true });
    } finally {
      busy = false;
      button.disabled = false;
    }
  }

  function resetPlayback() {
    if (!playing) return;
    playing.stop.disabled = true;
    playing.status.textContent = "";
    playing = undefined;
  }

  const unsubscribe = audio.subscribe((event) => {
    if (!playing || (event.recordingId && event.recordingId !== playing.recordingId)) return;
    const status = { preparing: "試聴を準備しています。", playing: "試聴中", stopped: "試聴が停止しました。" }[event.status] ?? "";
    if (playing.status.textContent !== status) playing.status.textContent = status;
    if (event.status === "stopped" || event.status === "error") {
      playing.error.textContent = event.message ? `カード「${playing.name}」の試聴に失敗しました。 ${event.message}` : "";
      playing.error.hidden = !event.message;
      playing.stop.disabled = true;
      playing = undefined;
    }
  });

  for (const card of cards) {
    const recording = recordingsById.get(card.recordingId);
    const issue = issueFor(card);
    const row = document.createElement("li");
    row.className = "panel card-entry";
    row.innerHTML = `
      <div data-card-heading></div>
      <dl class="card-details">
        <div><dt>録音</dt><dd data-recording></dd></div>
        <div><dt>タグ</dt><dd data-tags></dd></div>
        <div><dt>メモ</dt><dd class="shelf-memo" data-memo></dd></div>
        <div><dt>開始</dt><dd class="time" data-start></dd></div>
        <div><dt>終了</dt><dd class="time" data-end></dd></div>
        <div><dt>長さ</dt><dd class="time" data-length></dd></div>
      </dl>
      <p class="field-error" data-reference-error hidden></p>
      <div class="screen-actions">
        <button type="button" data-play>試聴</button>
        <button type="button" data-stop disabled>停止</button>
        <button type="button" data-edit>編集</button>
        <button type="button" data-copy>複製</button>
        <button type="button" data-delete>削除</button>
        <span role="status" data-playback-status></span>
      </div>
      <p role="alert" class="field-error" data-playback-error hidden></p>`;
    const query = (name) => row.querySelector(`[data-${name}]`);
    const heading = query("card-heading");
    if (cardPicker) {
      const label = document.createElement("label");
      label.className = "card-choice";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "card-candidate";
      radio.disabled = Boolean(issue);
      radio.checked = !radio.disabled && card.id === selectedId;
      radio.addEventListener("change", () => selectCard(card.id));
      radio.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && radio.checked && !choose.disabled) {
          event.preventDefault();
          choose.click();
        }
      });
      label.append(radio, card.name);
      heading.append(label);
    } else {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "shelf-item";
      button.textContent = card.name;
      button.setAttribute("aria-pressed", String(card.id === selectedId));
      if (card.id === selectedId) button.setAttribute("data-screen-focus", "");
      button.addEventListener("click", () => selectCard(card.id));
      choices.set(card.id, button);
      heading.append(button);
    }
    query("recording").textContent = recording?.name ?? "—";
    query("reference-error").textContent = issue;
    query("reference-error").hidden = !issue;
    query("tags").textContent = card.tags.join("、") || "なし";
    query("memo").textContent = card.memo || "なし";
    query("start").textContent = formatTime(card.startMs);
    query("end").textContent = formatTime(card.endMs);
    query("length").textContent = formatTime(card.endMs - card.startMs);
    const play = query("play");
    const stop = query("stop");
    const edit = query("edit");
    const copy = query("copy");
    const remove = query("delete");
    const error = query("playback-error");
    play.disabled = Boolean(issue);
    edit.disabled = !recording;
    copy.disabled = !recording;
    edit.hidden = copy.hidden = remove.hidden = Boolean(cardPicker);
    for (const button of [play, stop, edit, copy, remove]) {
      button.setAttribute("aria-label", `${card.name}の${button.textContent}`);
    }
    play.addEventListener("click", () => {
      resetPlayback();
      error.hidden = true;
      error.textContent = "";
      stop.disabled = false;
      playing = { name: card.name, recordingId: recording.id, stop, status: query("playback-status"), error };
      audio.playSegment(recording, card, { loop: false });
    });
    stop.addEventListener("click", () => audio.stop());
    edit.addEventListener("click", () => {
      if (busy) return;
      openCard(card);
    });
    copy.addEventListener("click", () => changeShelf(async () => {
      const suffix = "のコピー";
      const name = [...card.name].slice(0, limits.name - [...suffix].length).join("") + suffix;
      const { recordingId, tags, memo, startMs, endMs } = card;
      const value = createRecord({ name, recordingId, tags, memo, startMs, endMs });
      await workState.confirm([{ type: "put", store: "cards", value }]);
      if (!container.isConnected) return;
      await openCard(value);
      if (workState.read().selection.cardId === value.id) notify(`「${value.name}」を作成しました。`);
    }, `「${card.name}」を複製できませんでした。`, copy));
    remove.addEventListener("click", () => changeShelf(async () => {
      const showReferences = ({ walkNames }) => {
        notify(`「${card.name}」は${walkNames.length}件の作品（「${walkNames.join("」「")}」）が参照しているため削除できません。`, { error: true });
      };
      const references = await db.getCardReferences(card.id);
      if (!container.isConnected) return;
      if (references) {
        showReferences(references);
        return;
      }
      if (!window.confirm(`「${card.name}」を削除しますか？`)) return;
      const result = await workState.deleteCard(card.id);
      if (!container.isConnected) return;
      if (!result.ok) {
        showReferences(result);
        return;
      }
      audio.stop();
      notify(`「${card.name}」を削除しました。`);
      await refresh({ focus: true });
    }, `「${card.name}」を削除できませんでした。`, remove));
    list.append(row);
  }
  return unsubscribe;
}
