import { describeStorageError } from "../db.js";
import {
  cardPlaybackIssue, createRecord, createWalkRow, initialWalkDraft, isValidRange, isValidWalkGap,
  newWalkDraftKey, validateWalk, walkGapError,
} from "../model.js";
import { formatTime } from "../range.js";

function readGap(value) {
  const text = value.trim();
  return /^(?:\d+(?:\.\d?0*)?|\.\d0*)$/.test(text) ? Math.round(Number(text) * 10) * 100 : NaN;
}

export async function renderWalks(container, { db, workState, audio, navigate, refresh, notify }) {
  const [walks, cards, recordings] = await Promise.all([
    db.list("walks"), db.list("cards"), db.list("recordings"),
  ]);
  if (!container.isConnected) return;
  const { selection, drafts } = workState.read();
  const walk = walks.find(({ id }) => id === selection.walkId);
  const draftKey = walk?.id ?? newWalkDraftKey;
  const savedDraft = drafts.walks[draftKey];
  const editing = walk || (!selection.walkId && savedDraft);
  const draft = editing ? savedDraft ?? { name: walk.name, rows: walk.rows } : null;
  const cardsById = new Map(cards.map((card) => [card.id, card]));
  const recordingsById = new Map(recordings.map((recording) => [recording.id, recording]));
  const cardRecording = (card) => recordingsById.get(card?.recordingId);
  const canPick = cards.some((card) => !cardPlaybackIssue(card, cardRecording(card)));
  let selectedRowId = draft?.rows.some(({ id }) => id === selection.rowId) ? selection.rowId : null;

  function saveDraft() {
    workState.setDraft("walks", draftKey, draft);
  }

  function selectRow(rowId, clearCard = false) {
    selectedRowId = rowId;
    const current = workState.read().selection;
    if (rowId !== current.rowId || clearCard) {
      workState.update({ selection: { ...current, rowId, cardId: null } });
    }
  }

  if (selection.cardId) {
    const card = cardsById.get(selection.cardId);
    const issue = cardPlaybackIssue(card, cardRecording(card));
    if (draft && !issue && (!selection.rowId || selectedRowId)) {
      audio.stop();
      if (selectedRowId) {
        const row = draft.rows.find(({ id }) => id === selectedRowId);
        row.cardId = card.id;
      } else {
        const row = createWalkRow(card.id);
        draft.rows.push(row);
        selectedRowId = row.id;
      }
      saveDraft();
    } else {
      notify(issue ? `カードを適用できませんでした。 ${issue}`
        : "カードの追加・差し替え先が見つかりません。", { error: true });
    }
    selectRow(selectedRowId, true);
  } else if (selection.rowId !== selectedRowId) {
    selectRow(selectedRowId);
  }

  container.innerHTML = `
    <div class="split-layout">
      <section class="panel" aria-labelledby="walk-list-title">
        <h2 id="walk-list-title">保存済みの作品</h2>
        <button class="primary" type="button" data-new>新規作成</button>
        <p class="muted" data-empty-list hidden>保存済みの作品はありません。</p>
        <ul class="shelf-list walk-shelf" data-walk-list></ul>
      </section>
      <section class="panel" aria-labelledby="walk-editor-title">
        <h2 id="walk-editor-title">作品の編集</h2>
        <p class="muted" data-empty-editor>作品を選ぶか、新規作成してください。</p>
        <form class="walk-form" novalidate hidden>
          <fieldset>
            <label for="walk-name">作品名</label>
            <input id="walk-name" name="name" type="text" required aria-describedby="walk-name-error">
            <p id="walk-name-error" class="field-error" hidden></p>
            <p class="walk-summary time" data-summary></p>
            <div class="screen-actions">
              <button type="button" data-add>カードを追加</button>
              <button type="button" data-play-all>通し試聴</button>
              <button type="button" data-stop disabled>停止</button>
            </div>
            <p class="muted" data-add-hint hidden>カード棚に追加できるカードがありません。</p>
            <p role="status" data-play-status></p>
            <p class="muted" data-empty-rows hidden>カードを追加して散歩を作れます。</p>
            <ol class="walk-rows" data-rows></ol>
            <div class="screen-actions">
              <button type="submit" class="primary">保存</button>
              <button type="button" data-discard>変更を破棄</button>
              <button type="button" data-delete hidden>作品を削除</button>
            </div>
          </fieldset>
        </form>
      </section>
    </div>`;
  const query = (name) => container.querySelector(`[data-${name}]`);
  query("new").addEventListener("click", () => {
    if (!workState.read().drafts.walks[newWalkDraftKey]) {
      workState.setDraft("walks", newWalkDraftKey, initialWalkDraft());
    }
    navigate("walks");
  });
  query("empty-list").hidden = walks.length > 0;
  for (const item of walks) {
    const entry = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "shelf-item";
    button.textContent = item.name;
    button.setAttribute("aria-pressed", String(item.id === walk?.id));
    button.addEventListener("click", () => navigate("walks", { walkId: item.id }));
    entry.append(button);
    query("walk-list").append(entry);
  }
  if (!draft) return;

  query("empty-editor").hidden = true;
  query("add-hint").hidden = canPick;
  const form = container.querySelector("form");
  const fields = form.querySelector("fieldset");
  const name = form.querySelector("#walk-name");
  const nameError = form.querySelector("#walk-name-error");
  const rowList = query("rows");
  const add = query("add");
  const playAll = query("play-all");
  const stop = query("stop");
  const playStatus = query("play-status");
  const removeWalk = query("delete");
  const rowElements = new Map();
  let activeRow;
  let audition = "";
  let playbackError;
  form.hidden = false;
  name.value = draft.name;
  if (!selectedRowId) name.setAttribute("data-screen-focus", "");
  add.disabled = !canPick;
  removeWalk.hidden = !walk;

  function updateSummary() {
    let total = 0;
    let complete = true;
    let playable = draft.rows.length > 0;
    draft.rows.forEach((row, index) => {
      const card = cardsById.get(row.cardId);
      const recording = cardRecording(card);
      const gapMs = index < draft.rows.length - 1 ? row.gapMs : 0;
      if (isValidRange(card, recording?.durationMs) && isValidWalkGap(gapMs)) {
        total += card.endMs - card.startMs + gapMs;
      } else {
        complete = false;
      }
      if (cardPlaybackIssue(card, recording) || !isValidWalkGap(gapMs)) playable = false;
    });
    const duration = complete ? formatTime(total) : "—";
    query("summary").textContent = `カード ${draft.rows.length}件　合計 ${duration}`;
    query("empty-rows").hidden = draft.rows.length > 0;
    playAll.disabled = !playable;
  }

  function openPicker(mode, rowId = selectedRowId) {
    navigate("cards", {}, { cardPicker: { mode, walkId: walk?.id ?? null, rowId } });
  }

  function changeRowSelection(rowId) {
    selectRow(rowId);
    for (const [id, entry] of rowElements) {
      if (id === rowId) entry.element.setAttribute("aria-current", "true");
      else entry.element.removeAttribute("aria-current");
    }
  }

  function clearPlaybackError() {
    if (!playbackError) return;
    playbackError.textContent = "";
    playbackError.hidden = true;
    playbackError = undefined;
  }

  function startAudition(mode, rows) {
    clearPlaybackError();
    audition = mode;
    const reads = { cards: new Map(), recordings: new Map() };
    function latest(store, id) {
      if (!reads[store].has(id)) {
        reads[store].set(id, db.get(store, id).catch((error) => {
          throw new Error(`この行の参照先を読み込めませんでした。 ${describeStorageError(error)}`);
        }));
      }
      return reads[store].get(id);
    }
    const segments = rows.map(({ id, cardId, gapMs }) => ({ rowId: id, cardId, gapMs }));
    audio.playWalk(segments, {
      async resolveSegment({ cardId }) {
        const card = await latest("cards", cardId);
        const recording = card && await latest("recordings", card.recordingId);
        const issue = cardPlaybackIssue(card, recording);
        if (issue) throw new Error(issue);
        return { recording, startMs: card.startMs, endMs: card.endMs };
      },
    });
  }

  function changeRows(change, rowId, action) {
    audio.stop();
    clearPlaybackError();
    change();
    selectRow(rowId);
    saveDraft();
    renderRows();
    const entry = rowElements.get(rowId);
    const button = entry?.query(action);
    (button && !button.disabled ? button : entry?.query("title") ?? (canPick ? add : name)).focus();
  }

  function setFieldError(field, output, message) {
    output.textContent = message;
    output.hidden = !message;
    if (message) field.setAttribute("aria-invalid", "true");
    else field.removeAttribute("aria-invalid");
  }

  function renderRows() {
    rowList.replaceChildren();
    rowElements.clear();
    for (const [index, row] of draft.rows.entries()) {
      const card = cardsById.get(row.cardId);
      const recording = cardRecording(card);
      const issue = cardPlaybackIssue(card, recording);
      const element = document.createElement("li");
      element.className = "walk-row";
      element.innerHTML = `
        <h3 tabindex="-1" data-title></h3>
        <p class="muted time" data-detail></p>
        <p class="field-error" data-reference-error hidden></p>
        <label data-gap-label>直後の間（秒）</label>
        <input type="text" inputmode="decimal" data-gap>
        <p class="muted" data-last-gap hidden>末尾行の間は、末尾以外に移動すると適用されます。</p>
        <p class="field-error" data-gap-error hidden></p>
        <div class="screen-actions">
          <button type="button" data-up>上へ</button>
          <button type="button" data-down>下へ</button>
          <button type="button" data-play>単体試聴</button>
          <button type="button" data-edit>区間を編集</button>
          <button type="button" data-replace>カードを差し替え</button>
          <button type="button" data-remove>取り外す</button>
        </div>
        <p class="walk-row-status" data-row-status hidden></p>
        <p role="alert" class="field-error" data-audio-error hidden></p>`;
      const rowQuery = (key) => element.querySelector(`[data-${key}]`);
      rowElements.set(row.id, { element, query: rowQuery });
      const title = rowQuery("title");
      title.textContent = `${index + 1}. ${card?.name ?? "参照できないカード"}`;
      if (row.id === selectedRowId) {
        element.setAttribute("aria-current", "true");
        title.setAttribute("data-screen-focus", "");
      }
      if (recording) {
        rowQuery("detail").textContent = isValidRange(card, recording.durationMs)
          ? `${recording.name}　${formatTime(card.startMs)}〜${formatTime(card.endMs)}（${formatTime(card.endMs - card.startMs)}）`
          : recording.name;
      } else {
        rowQuery("detail").hidden = true;
      }
      rowQuery("reference-error").textContent = issue;
      rowQuery("reference-error").hidden = !issue;
      const gap = rowQuery("gap");
      gap.id = `walk-gap-${index}`;
      rowQuery("gap-label").htmlFor = gap.id;
      const gapError = rowQuery("gap-error");
      const lastGap = rowQuery("last-gap");
      gapError.id = `${gap.id}-error`;
      lastGap.id = `${gap.id}-hint`;
      lastGap.hidden = index !== draft.rows.length - 1;
      gap.setAttribute("aria-describedby", lastGap.hidden ? gapError.id : `${gapError.id} ${lastGap.id}`);
      gap.value = row.gapInput ?? (Number.isFinite(row.gapMs) ? String(row.gapMs / 1000) : "");
      gap.addEventListener("input", () => {
        audio.stop();
        clearPlaybackError();
        row.gapInput = gap.value;
        row.gapMs = readGap(gap.value);
        setFieldError(gap, gapError, "");
        saveDraft();
        updateSummary();
      });
      gap.addEventListener("focus", () => changeRowSelection(row.id));
      gap.addEventListener("blur", () => {
        if (!isValidWalkGap(row.gapMs)) setFieldError(gap, gapError, walkGapError);
      });
      rowQuery("up").disabled = index === 0;
      rowQuery("down").disabled = index === draft.rows.length - 1;
      rowQuery("play").disabled = Boolean(issue);
      rowQuery("edit").disabled = !recording;
      rowQuery("replace").disabled = !canPick;
      function move(offset, action) {
        changeRows(() => {
          draft.rows.splice(index, 1);
          draft.rows.splice(index + offset, 0, row);
        }, row.id, action);
      }
      const actions = {
        up: () => move(-1, "up"),
        down: () => move(1, "down"),
        play: () => {
          changeRowSelection(row.id);
          startAudition("single", [row]);
        },
        edit: () => {
          changeRowSelection(row.id);
          navigate("explorer", { recordingId: card.recordingId, cardId: card.id });
        },
        replace: () => openPicker("replace", row.id),
        remove: () => changeRows(() => draft.rows.splice(index, 1),
          (draft.rows[index + 1] ?? draft.rows[index - 1])?.id ?? null, "remove"),
      };
      for (const [key, action] of Object.entries(actions)) {
        const button = rowQuery(key);
        button.setAttribute("aria-label", `${title.textContent}　${button.textContent}`);
        button.addEventListener("click", action);
      }
      rowList.append(element);
    }
    updateSummary();
  }

  function showErrors(errors) {
    setFieldError(name, nameError, errors.name ?? "");
    let first = errors.name ? name : null;
    for (const [index, row] of draft.rows.entries()) {
      const entry = rowElements.get(row.id);
      const prefix = `rows.${index}.`;
      const gapError = errors[`${prefix}gapMs`] ?? "";
      const rowError = errors[`${prefix}cardId`] ?? errors[`${prefix}id`];
      setFieldError(entry.query("gap"), entry.query("gap-error"), gapError);
      if (rowError) {
        entry.query("reference-error").hidden = false;
        entry.query("reference-error").textContent = rowError;
        first ??= entry.query("title");
      }
      if (gapError) first ??= entry.query("gap");
    }
    first?.focus();
  }

  async function persist(operation, failure) {
    if (fields.disabled) return;
    audio.stop();
    fields.disabled = true;
    notify();
    let errors;
    try {
      await operation();
    } catch (error) {
      if (!container.isConnected) return;
      errors = error.errors;
      notify(`${failure} ${describeStorageError(error)}`, { error: true });
    } finally {
      fields.disabled = false;
    }
    if (errors) showErrors(errors);
  }

  const unsubscribe = audio.subscribe((event) => {
    if (!audition) return;
    if (activeRow) {
      activeRow.element.removeAttribute("data-audible");
      activeRow.query("row-status").hidden = true;
      activeRow = undefined;
    }
    switch (event.status) {
      case "preparing":
        playStatus.textContent = "試聴を準備しています。";
        stop.disabled = false;
        break;
      case "playing":
        activeRow = rowElements.get(event.rowId);
        if (activeRow) {
          activeRow.element.setAttribute("data-audible", event.gap ? "gap" : "playing");
          activeRow.query("row-status").textContent = event.gap ? "この行の後の間（無音）" : "再生中";
          activeRow.query("row-status").hidden = false;
        }
        playStatus.textContent = audition === "single" ? "単体試聴中" : "通し試聴中";
        break;
      case "error":
        playbackError = rowElements.get(event.rowId)?.query("audio-error");
        if (playbackError) {
          playbackError.textContent = event.message;
          playbackError.hidden = false;
        }
        playStatus.textContent = "試聴を開始できませんでした。";
        stop.disabled = true;
        audition = "";
        break;
      case "stopped":
        playStatus.textContent = event.completed ? "試聴が完了しました。" : "試聴を停止しました。";
        stop.disabled = true;
        audition = "";
        break;
    }
  });
  name.addEventListener("input", () => {
    draft.name = name.value;
    setFieldError(name, nameError, "");
    saveDraft();
  });
  add.addEventListener("click", () => openPicker("add"));
  playAll.addEventListener("click", () => startAudition("walk", draft.rows));
  stop.addEventListener("click", () => audio.stop());
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const result = validateWalk(draft);
    if (!result.ok) {
      showErrors(result.errors);
      return;
    }
    showErrors({});
    persist(async () => {
      const value = walk ? { ...result.value, id: walk.id } : createRecord(result.value);
      await workState.confirm([{ type: walk ? "update" : "put", store: "walks", value }],
        { store: "walks", key: draftKey });
      if (!container.isConnected) return;
      if (walk) await refresh({ focus: true });
      else await navigate("walks", { walkId: value.id, rowId: selectedRowId });
      if (workState.read().selection.walkId === value.id && workState.read().view === "walks") notify("作品を保存しました。");
    }, `「${result.value.name}」を保存できませんでした。`);
  });
  query("discard").addEventListener("click", () => persist(async () => {
    await workState.discardDraft("walks", draftKey);
    if (!container.isConnected) return;
    if (!walk) workState.setDraft("walks", newWalkDraftKey, initialWalkDraft());
    if (!walk?.rows.some(({ id }) => id === selectedRowId)) selectRow(null);
    await refresh({ focus: true });
  }, "作品の変更を破棄できませんでした。"));

  removeWalk.addEventListener("click", () => {
    if (!walk || !globalThis.confirm(`作品「${walk.name}」を削除しますか？`)) return;
    persist(async () => {
      await workState.deleteWalk(walk.id);
      if (!container.isConnected) return;
      await refresh({ focus: true });
      if (workState.read().view === "walks") notify("作品を削除しました。");
    }, "作品を削除できませんでした。");
  });
  renderRows();
  return unsubscribe;
}
