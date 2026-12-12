(() => {
  "use strict";

  const { app, session } = window.Dandori;
  const { getRehearsalHistory, getRehearsalComparison, formatRehearsalLabel, formatDuration, formatDifference } = session;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(label, action, className = "editor-button") {
    const node = element("button", label, className);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  }

  function addTimeDetails(list, comparison) {
    for (const [label, value] of [
      ["予定", formatDuration(comparison.plannedSeconds)],
      ["実測", formatDuration(comparison.elapsedSeconds)],
      ["差", formatDifference(comparison.differenceSeconds)],
    ]) {
      const detail = element("div");
      detail.append(element("dt", label), element("dd", value));
      list.append(detail);
    }
  }

  function render(container, { state }, dispatch) {
    const { records, selected } = getRehearsalHistory(state);
    const overview = element("section", undefined, "overview");
    overview.append(element("h1", "振り返り"));
    const history = element("section", undefined, "panel editor-panel");
    history.append(element("h2", "完了した稽古"));
    const actions = element("div", undefined, "editor-actions");
    actions.append(button("編集に戻る", () => {
      if (!selected || state.selectedRehearsalId === selected.id) {
        dispatch({ type: "navigate", screen: "editor" });
      } else {
        dispatch({ type: "commit", nextState: { ...state, selectedRehearsalId: selected.id }, screen: "editor" });
      }
    }, "button"));
    if (!selected) {
      history.append(element("p", "完了した稽古はありません。"), actions);
      container.append(overview, history);
      return;
    }

    const list = element("ol", undefined, "review-history");
    for (const record of records) {
      const entry = element("li");
      const select = button(formatRehearsalLabel(record), () => {
        if (record.id === selected.id) return;
        dispatch({ type: "commit", nextState: { ...state, selectedRehearsalId: record.id },
          feedback: { focusId: select.id } });
      });
      select.id = `review-history-${record.id}`;
      if (record.id === selected.id) select.setAttribute("aria-current", "true");
      entry.append(select);
      list.append(entry);
    }
    history.append(list, actions);

    const report = element("section", undefined, "panel editor-panel");
    report.append(element("h2", "稽古結果"), element("p", formatRehearsalLabel(selected)));
    const { rows, totals } = getRehearsalComparison(selected);
    const results = element("ol", undefined, "editor-cards");
    for (const [index, result] of rows.entries()) {
      const row = element("li", undefined, "editor-card");
      row.append(element("h3", `${index + 1}. ${result.card.title}`));
      const times = element("dl", undefined, "editor-card-details");
      addTimeDetails(times, result);
      const memo = element("dl", undefined, "editor-card-notes rehearsal-details");
      const note = element("div");
      note.append(element("dt", "稽古メモ"), element("dd", result.memo.trim() ? result.memo : "稽古メモなし"));
      memo.append(note);
      row.append(times, memo);
      results.append(row);
    }
    const total = element("div", undefined, "review-total");
    total.append(element("h3", "合計"));
    const totalTimes = element("dl", undefined, "editor-card-details");
    addTimeDetails(totalTimes, totals);
    total.append(totalTimes);
    report.append(results, total);
    container.append(overview, history, report);
  }

  app.registerView("review", render);
})();
