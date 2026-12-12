(() => {
  "use strict";

  const { app, model, schedule, session } = window.Dandori;
  const { cardTypes, createCardDefaults, createId, validateName, validateTime, validateMinutes,
    validateMemo, validatePrerequisites } = model;
  const { calculateSchedule, createSnapshot, hasDraftChanges } = schedule;
  const { createSession, getRehearsalHistory, getRehearsalComparison,
    formatRehearsalLabel, formatDuration, formatDifference } = session;
  const formatDate = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium", timeStyle: "short" });

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(label, action, { id, primary = false, disabled = false } = {}) {
    const node = element("button", label, primary ? "button" : "editor-button");
    node.type = "button";
    if (id) node.id = id;
    node.disabled = disabled;
    if (action) node.addEventListener("click", action);
    return node;
  }

  function panel(title, ...actions) {
    const section = element("section", undefined, "panel editor-panel");
    const header = element("div", undefined, "editor-bar");
    header.append(element("h2", title), ...actions);
    section.append(header);
    return section;
  }

  function field(name, label, control, validate) {
    const group = element("div", undefined, "editor-field");
    const caption = element("label", label);
    const error = element("p", "", "editor-error");
    control.id = `editor-field-${name}`;
    caption.htmlFor = control.id;
    error.id = `${control.id}-error`;
    error.hidden = true;
    control.setAttribute("aria-describedby", error.id);
    group.append(caption, control, error);
    return { name, group, control, error, read: () => validate(control.value) };
  }

  function input(name, label, value, validate, { multiline = false, inputMode } = {}) {
    const control = element(multiline ? "textarea" : "input");
    if (multiline) control.rows = 3;
    if (inputMode) control.inputMode = inputMode;
    control.value = value;
    return field(name, label, control, validate);
  }

  function select(name, label, value, choices, error) {
    const control = element("select");
    for (const [key, text] of choices) {
      const option = element("option", text);
      option.value = key;
      control.append(option);
    }
    control.value = value;
    return field(name, label, control, (selected) => choices.some(([key]) => key === selected)
      ? { value: selected } : { error });
  }

  function prerequisiteField(project, card) {
    const name = "prerequisiteIds";
    const group = element("fieldset", undefined, "editor-field editor-checklist");
    const error = element("p", "", "editor-error");
    error.id = "editor-prerequisites-error";
    error.hidden = true;
    group.tabIndex = -1;
    group.setAttribute("aria-describedby", error.id);
    group.append(element("legend", "先に済ませる準備カード"));
    const candidates = project.cards.filter((item) => item.type === "preparation" && item.id !== card.id);
    const choices = candidates.map((item) => {
      const label = element("label", undefined, "editor-check");
      const checkbox = element("input");
      checkbox.type = "checkbox";
      checkbox.value = item.id;
      checkbox.checked = card.prerequisiteIds.includes(item.id);
      const position = project.cards.indexOf(item) + 1;
      label.append(checkbox, element("span", `${position}. ${item.title}`));
      group.append(label);
      return checkbox;
    });
    if (!choices.length) group.append(element("p", "指定できる準備カードはありません。"));
    group.append(error);
    return { name, group, control: group, error, read: () => ({
      value: choices.filter((choice) => choice.checked).map((choice) => choice.value),
    }) };
  }

  function setError(field, message) {
    field.error.textContent = message ?? "";
    field.error.hidden = !message;
    if (message) field.control.setAttribute("aria-invalid", "true");
    else field.control.removeAttribute("aria-invalid");
  }

  function remainingLabel(minutes) {
    return minutes < 0 ? `${-minutes} 分超過` : `残り ${minutes} 分`;
  }

  function addDetail(list, label, value) {
    const detail = element("div");
    detail.append(element("dt", label), element("dd", value));
    list.append(detail);
  }

  function withoutReference(card, id) {
    return { ...card, prerequisiteIds: card.prerequisiteIds.filter((reference) => reference !== id) };
  }

  function bindDrag(list, handles, canDrag, move) {
    let drag = null;

    function clearMarker() {
      drag.marker?.removeAttribute("data-drop");
      drag.marker = null;
    }

    function updateTarget() {
      const candidates = handles.filter(({ row }) => row !== drag.source);
      const next = candidates.findIndex(({ row }) => {
        const bounds = row.getBoundingClientRect();
        return drag.y < bounds.top + bounds.height / 2;
      });
      const index = next < 0 ? candidates.length : next;
      if (index === drag.target) return;
      clearMarker();
      drag.target = index;
      if (index === drag.index) return;
      drag.marker = (candidates[index] ?? candidates.at(-1)).row;
      drag.marker.dataset.drop = next < 0 ? "after" : "before";
    }

    function scrollWhileDragging() {
      if (!list.isConnected) return;
      const edge = 64;
      const viewportHeight = document.documentElement.clientHeight;
      const amount = drag.y < edge ? Math.max(-18, (drag.y - edge) / 4)
        : drag.y > viewportHeight - edge ? Math.min(18, (drag.y - viewportHeight + edge) / 4) : 0;
      if (amount) {
        window.scrollBy(0, amount);
        updateTarget();
      }
      drag.frame = window.requestAnimationFrame(scrollWhileDragging);
    }

    function clearDrag() {
      if (!drag) return;
      const { source, frame, handle, id } = drag;
      clearMarker();
      source.removeAttribute("data-dragging");
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      drag = null;
      if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
    }

    handles.forEach(({ handle, row }, index) => {
      handle.addEventListener("pointerdown", (event) => {
        if (drag || event.button !== 0 || !event.isPrimary || handles.length < 2 || !canDrag()) return;
        handle.setPointerCapture(event.pointerId);
        drag = { id: event.pointerId, handle, source: row, index, target: index, y: event.clientY, origin: event.clientY };
        event.preventDefault();
      });
      handle.addEventListener("pointermove", (event) => {
        if (drag?.id !== event.pointerId) return;
        drag.y = event.clientY;
        if (!drag.active && Math.abs(drag.y - drag.origin) < 5) return;
        if (!drag.active) {
          drag.active = true;
          row.dataset.dragging = "";
          drag.frame = window.requestAnimationFrame(scrollWhileDragging);
        }
        updateTarget();
      });
      function finish(event) {
        if (drag?.id !== event.pointerId) return;
        if (event.type === "pointerup" && drag.active) {
          drag.y = event.clientY;
          updateTarget();
        }
        const { target } = drag;
        clearDrag();
        if (event.type === "pointerup" && target !== index && canDrag()) move(index, target);
      }
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) handle.addEventListener(type, finish);
    });
    return clearDrag;
  }

  function render(container, { state, hasSavedState }, dispatch) {
    const { project, adoptedPlan } = state;
    const { people, cards } = project;
    const peopleNames = new Map(people.map(({ id, name }) => [id, name]));
    const byId = new Map(cards.map((card) => [card.id, card]));
    const totals = calculateSchedule(project);
    const { records, selected } = getRehearsalHistory(state);
    const comparisons = new Map(selected
      ? getRehearsalComparison(selected).rows.map((row) => [row.card.id, row])
      : []);
    let editing = false;
    let cancelDrag;

    function commit(updates, focusId, message) {
      return dispatch({ type: "commit", nextState: { ...state, ...updates }, feedback: { focusId, message } });
    }

    function updateProject(updates, focusId, message) {
      return commit({ project: { ...project, ...updates } }, focusId, message);
    }

    function openForm(host, trigger, title, fields, save, validate = () => null) {
      dispatch({ type: "dismissSave" });
      cancelDrag?.();
      editing = true;
      const enabledControls = [...container.querySelectorAll("button:not(:disabled), select:not(:disabled)")];
      for (const control of enabledControls) control.disabled = true;
      const form = element("form", undefined, "editor-form");
      form.noValidate = true;
      form.append(element("h3", title), ...fields.map(({ group }) => group));
      const actions = element("div", undefined, "editor-actions");
      const submit = button("保存", null, { primary: true });
      submit.type = "submit";
      actions.append(submit, button("キャンセル", () => {
        dispatch({ type: "dismissSave" });
        form.remove();
        for (const control of enabledControls) control.disabled = false;
        editing = false;
        trigger.focus();
      }));
      form.append(actions);
      host.append(form);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        dispatch({ type: "dismissSave" });
        const values = {};
        let firstError;
        for (const item of fields) {
          const result = item.read();
          setError(item, result.error);
          if (result.error) firstError ??= item.control;
          else values[item.name] = result.value;
        }
        if (!firstError) {
          const issue = validate(values);
          if (issue) {
            setError(issue.field, issue.message);
            firstError = issue.field.control;
          }
        }
        if (firstError) firstError.focus();
        else save(values);
      });
      fields[0].control.focus();
    }

    const overview = element("section", undefined, "overview");
    overview.append(element("p", "進行表編集", "screen-label"), element("h1", project.title));
    const metrics = element("dl", undefined, "metrics");
    addDetail(metrics, "開始予定", project.startTime);
    addDetail(metrics, "開催枠", `${project.slotMinutes} 分`);
    addDetail(metrics, "進行カード", `${cards.length} 枚`);
    overview.append(metrics);

    const editSettings = button("企画設定を編集", () => {
      openForm(settings, editSettings, "企画設定を編集", [
        input("title", "企画名", project.title, validateName),
        input("startTime", "開始予定時刻（24時間表記、例 10:00）", project.startTime, validateTime),
        input("slotMinutes", "開催枠（分）", project.slotMinutes, validateMinutes, { inputMode: "numeric" }),
      ], (values) => updateProject(values, editSettings.id));
    }, { id: "edit-project" });
    const settings = panel("企画設定", editSettings);
    if (!hasSavedState) {
      settings.firstElementChild.append(button("初期の企画を保存", () => commit({}, editSettings.id)));
    }

    function editPerson(person, host, trigger) {
      const name = input("name", "表示名", person?.name ?? "", (value) => {
        const result = validateName(value);
        return result.value && people.some((item) => item.id !== person?.id && item.name === result.value)
          ? { error: "同じ名前の担当者が登録されています。" } : result;
      });
      openForm(host, trigger, person ? "担当者名を編集" : "担当者を追加", [name], ({ name: value }) => {
        const updated = person
          ? people.map((item) => item.id === person.id ? { ...item, name: value } : item)
          : [...people, { id: createId(), name: value }];
        updateProject({ people: updated }, trigger.id);
      });
    }

    const addPerson = button("担当者を追加", () => editPerson(null, peopleForm, addPerson), { id: "add-person" });
    const team = panel("担当者", addPerson);
    const peopleForm = element("div");
    team.append(peopleForm);
    if (!people.length) team.append(element("p", "担当者はまだ登録されていません。"));
    else {
      const list = element("ul", undefined, "editor-people");
      for (const person of people) {
        const row = element("li");
        const bar = element("div", undefined, "editor-bar");
        const rename = button("改名", () => editPerson(person, row, rename), { id: `person-${person.id}` });
        const remove = button("削除", () => {
          dispatch({ type: "dismissSave" });
          const inUse = cards.filter((card) => card.assigneeId === person.id).length;
          if (inUse && !window.confirm(`「${person.name}」を削除すると、${inUse} 枚のカードが未割当になります。削除しますか？`)) return;
          updateProject({
            people: people.filter(({ id }) => id !== person.id),
            cards: cards.map((card) => card.assigneeId === person.id ? { ...card, assigneeId: null } : card),
          }, addPerson.id);
        });
        rename.setAttribute("aria-label", `${person.name}を改名`);
        remove.setAttribute("aria-label", `${person.name}を削除`);
        const actions = element("div", undefined, "editor-actions");
        actions.append(rename, remove);
        bar.append(element("strong", person.name), actions);
        row.append(bar);
        list.append(row);
      }
      team.append(list);
    }

    function editCard(original, host, trigger) {
      const card = original ?? { ...createCardDefaults(), id: createId() };
      const prerequisites = prerequisiteField(project, card);
      const fields = [
        input("title", "活動名", card.title, validateName),
        select("type", "種別", card.type, Object.entries(cardTypes), "種別を選択してください。"),
        input("plannedMinutes", "予定分数（分）", card.plannedMinutes, validateMinutes, { inputMode: "numeric" }),
        select("assigneeId", "担当者", card.assigneeId ?? "",
          [["", "未割当"], ...peopleNames], "登録済みの担当者を選択してください。"),
        input("notes", "進行メモ", card.notes, validateMemo, { multiline: true }),
        input("preparationText", "準備物・事前確認", card.preparationText, validateMemo, { multiline: true }),
        prerequisites,
      ];

      function nextCards(values) {
        const replacement = { ...values, id: card.id, assigneeId: values.assigneeId || null };
        if (!original) return [...cards, replacement];
        return cards.map((item) => item.id === card.id ? replacement
          : replacement.type !== "preparation" && item.prerequisiteIds.includes(card.id)
            ? withoutReference(item, card.id) : item);
      }

      openForm(host, trigger, original ? "カードを編集" : "カードを追加", fields, (values) => {
        if (original?.type === "preparation" && values.type !== "preparation") {
          const references = cards.flatMap((item, index) =>
            item.prerequisiteIds.includes(card.id) ? [`${index + 1}. ${item.title}`] : []);
          if (references.length && !window.confirm(
            `「${card.title}」の種別を変更すると、次の ${references.length} 枚から準備の参照が外れます。変更しますか？\n\n${references.join("\n")}`
          )) return;
        }
        updateProject({ cards: nextCards(values) }, `card-${card.id}`);
      }, (values) => {
        const { error } = validatePrerequisites(nextCards(values));
        return error ? { field: prerequisites, message: error } : null;
      });
    }

    function move(from, to) {
      const ordered = [...cards];
      const [card] = ordered.splice(from, 1);
      ordered.splice(to, 0, card);
      updateProject({ cards: ordered }, `card-${card.id}`, `「${card.title}」を ${to + 1} / ${cards.length} 枚目に移動しました。`);
    }

    const addCard = button(cards.length ? "カードを追加" : "最初のカードを追加",
      () => editCard(null, cardForm, addCard), { id: "add-card", primary: true });
    const agenda = panel("進行カード", addCard);
    const cardForm = element("div");
    const summary = element("div", undefined, "editor-summary");
    summary.append(element("strong", `合計 ${totals.totalMinutes} 分`),
      element("strong", remainingLabel(totals.remainingMinutes), totals.remainingMinutes < 0 ? "editor-warning" : ""));
    agenda.append(summary, cardForm);
    if (selected) {
      const choices = records.map((record) => [record.id, formatRehearsalLabel(record)]);
      const comparison = select("rehearsal", "比較する稽古", selected.id, choices, "完了した稽古を選択してください。");
      comparison.group.classList.add("editor-rehearsal-choice");
      comparison.control.addEventListener("change", () => {
        const result = comparison.read();
        if (result.error) {
          setError(comparison, result.error);
          return;
        }
        const saved = commit({ selectedRehearsalId: result.value }, comparison.control.id);
        if (!saved) comparison.control.value = selected.id;
      });
      agenda.append(comparison.group);
    }
    if (cards.length) {
      const list = element("ol", undefined, "editor-cards");
      const handles = cards.map((card, index) => {
        const timing = totals.rows[index];
        const row = element("li", undefined, "editor-card");
        const heading = element("h3", card.title);
        heading.id = `card-${card.id}`;
        heading.tabIndex = -1;
        const top = element("div", undefined, "editor-bar editor-card-title");
        const identity = element("div", undefined, "editor-card-identity");
        const handle = element("span", "⠿", "editor-handle");
        handle.setAttribute("aria-hidden", "true");
        handle.title = "ドラッグして移動";
        identity.append(handle, element("span", String(index + 1), "editor-position"), heading);
        const edit = button("編集", () => editCard(card, row, edit));
        const remove = button("削除", () => {
          dispatch({ type: "dismissSave" });
          const count = cards.filter((item) => item.prerequisiteIds.includes(card.id)).length;
          const impact = count ? ` ${count} 枚のカードから準備の参照が外れます。` : "";
          if (!window.confirm(`「${card.title}」を削除しますか？${impact}`)) return;
          updateProject({
            cards: cards.filter((item) => item.id !== card.id).map((item) =>
              item.prerequisiteIds.includes(card.id) ? withoutReference(item, card.id) : item),
          }, addCard.id);
        });
        const up = button("上へ", () => move(index, index - 1), { disabled: index === 0 });
        const down = button("下へ", () => move(index, index + 1), { disabled: index === cards.length - 1 });
        for (const control of [up, down, edit, remove]) {
          control.setAttribute("aria-label", `${card.title}（${index + 1}枚目）を${control.textContent}`);
        }
        const actions = element("div", undefined, "editor-actions");
        actions.append(up, down, edit, remove);
        top.append(identity, actions);

        const details = element("dl", undefined, "editor-card-details");
        addDetail(details, "予定時刻", `${timing.startLabel} 〜 ${timing.endLabel}`);
        addDetail(details, "予定分数", `${card.plannedMinutes} 分`);
        addDetail(details, "枠の残り", remainingLabel(timing.remainingMinutes));
        addDetail(details, "種別", cardTypes[card.type]);
        addDetail(details, "担当", peopleNames.get(card.assigneeId) ?? "未割当");
        const notes = element("dl", undefined, "editor-card-notes");
        if (card.notes) addDetail(notes, "進行メモ", card.notes);
        addDetail(notes, "準備物・事前確認", card.preparationText.trim() ? card.preparationText : "準備の記載なし");
        if (card.prerequisiteIds.length) {
          addDetail(notes, "先に済ませる準備カード", card.prerequisiteIds.map((id) => byId.get(id).title).join("、"));
        }
        row.append(top, details, notes);
        const comparison = comparisons.get(card.id);
        if (comparison) {
          const times = element("dl", undefined, "editor-card-details rehearsal-comparison");
          addDetail(times, "稽古時の予定", formatDuration(comparison.plannedSeconds));
          addDetail(times, "実測", formatDuration(comparison.elapsedSeconds));
          addDetail(times, "差", formatDifference(comparison.differenceSeconds));
          const memo = element("dl", undefined, "editor-card-notes rehearsal-details");
          addDetail(memo, "稽古メモ", comparison.memo.trim() ? comparison.memo : "稽古メモなし");
          row.append(times, memo);
        } else {
          row.append(element("p", "計測記録なし"));
        }
        if (timing.overflowMinutes || timing.latePrerequisites.length) {
          const warnings = element("ul", undefined, "editor-warnings");
          if (timing.overflowMinutes) {
            warnings.append(element("li", `開催枠を超過（${timing.overflowMinutes} 分超過）`));
          }
          for (const preparation of timing.latePrerequisites) {
            warnings.append(element("li", `「${preparation.title}」を先に実施`));
          }
          row.append(warnings);
        }
        list.append(row);
        return { row, handle };
      });
      agenda.append(list);
      cancelDrag = bindDrag(list, handles, () => !editing && !container.inert, move);
    }

    const adoption = panel("採用版");
    if (adoptedPlan) {
      const date = element("time", formatDate.format(adoptedPlan.adoptedAt));
      date.dateTime = new Date(adoptedPlan.adoptedAt).toISOString();
      const dateLine = element("p", "採用日時 ");
      dateLine.append(date);
      adoption.append(dateLine, element("p", hasDraftChanges(project, adoptedPlan.snapshot)
        ? "下書きの変更は未採用" : "下書きは採用版と同じです。"));
    } else {
      adoption.append(element("p", "進行表を採用すると当日表示を開けます。"));
    }
    if (cards.length && !totals.canAdopt) {
      adoption.append(element("p", "採用するには開催枠と準備順序の警告を解消してください。", "editor-warning"));
    }
    const adoptionActions = element("div", undefined, "editor-actions");
    adoptionActions.append(button("この進行表を採用", () => {
      dispatch({ type: "dismissSave" });
      if (adoptedPlan && !window.confirm("現在の採用版をこの進行表で置き換えますか？")) return;
      commit({ adoptedPlan: { id: createId(), snapshot: createSnapshot(project), adoptedAt: Date.now() } },
        "adopt-plan", "この進行表を採用しました。");
    }, { id: "adopt-plan", primary: true, disabled: !totals.canAdopt }),
    button("当日表示を開く", () => dispatch({ type: "navigate", screen: "day" }), { disabled: !adoptedPlan }));
    adoption.append(adoptionActions);

    const rehearsal = panel("通し稽古");
    const rehearsalActions = element("div", undefined, "editor-actions");
    rehearsalActions.append(button("通し稽古を始める", () => {
      if (totals.warningCount && !window.confirm(`進行表に警告が ${totals.warningCount} 件あります。通し稽古を始めますか？`)) return;
      dispatch({
        type: "commit",
        nextState: { ...state, session: createSession("rehearsal", createSnapshot(project)) },
        screen: "rehearsal",
      });
    }, { primary: true, disabled: !cards.length }),
    button("稽古履歴を開く", () => dispatch({ type: "navigate", screen: "review" })));
    rehearsal.append(rehearsalActions);
    if (!state.rehearsals.length) rehearsal.append(element("p", "完了した稽古はありません。"));
    container.append(overview, settings, team, agenda, adoption, rehearsal);
    return cancelDrag;
  }

  app.registerView("editor", render);
})();
