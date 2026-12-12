(() => {
  "use strict";

  const { app, model, session: timing } = window.Dandori;
  const statusLabels = { ready: "開始前", running: "計測中", paused: "一時停止中", ended: "終了" };

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function detail(list, label, value) {
    const row = element("div");
    const content = element("dd", value);
    row.append(element("dt", label), content);
    list.append(row);
    return content;
  }

  function button(label, action, { id, primary = false, disabled = false } = {}) {
    const node = element("button", label, primary ? "button" : "editor-button");
    node.type = "button";
    if (id) node.id = id;
    node.disabled = disabled;
    node.addEventListener("click", action);
    return node;
  }

  function render(container, { state: { session } }, dispatch) {
    const { snapshot, currentIndex, status } = session;
    const card = snapshot.cards[currentIndex];
    const next = snapshot.cards[currentIndex + 1];
    const overview = element("section", undefined, "overview");
    const heading = element("h1", card.title);
    heading.id = "rehearsal-card-title";
    heading.tabIndex = -1;
    overview.append(element("p", "通し稽古", "screen-label"), heading,
      element("p", snapshot.title, "rehearsal-project"));
    const metrics = element("dl", undefined, "metrics");
    detail(metrics, "進捗", `${currentIndex + 1} / ${snapshot.cards.length} 枚目`);
    detail(metrics, "予定", timing.formatDuration(card.plannedMinutes * 60));
    const elapsed = detail(metrics, `実測（${statusLabels[status]}）`);
    overview.append(metrics);

    const controls = element("section", undefined, "panel editor-panel");
    controls.append(element("h2", "計測とカード送り"));
    const memoField = element("div", undefined, "editor-field rehearsal-memo");
    const memo = element("textarea");
    memo.id = "rehearsal-memo";
    memo.rows = 3;
    memo.value = session.currentMemo;
    memo.disabled = status === "ended";
    const label = element("label", "稽古メモ");
    label.htmlFor = memo.id;
    const hint = element("p", "1,000文字まで。入力するたびに保存します。");
    hint.id = "rehearsal-memo-hint";
    const error = element("p", "", "editor-error");
    error.id = "rehearsal-memo-error";
    error.hidden = true;
    memo.setAttribute("aria-describedby", `${hint.id} ${error.id}`);
    memoField.append(label, memo, hint, error);

    function act(control) {
      const validation = model.validateMemo(memo.value);
      error.hidden = !validation.error;
      error.textContent = validation.error ?? "";
      if (validation.error) {
        memo.setAttribute("aria-invalid", "true");
        memo.focus();
        return;
      }
      memo.removeAttribute("aria-invalid");
      dispatch({ type: "rehearsal", control, memo: validation.value });
    }

    memo.addEventListener("input", () => act("memo"));
    const actions = element("div", undefined, "editor-actions");
    const [timerLabel, control] = status === "ready" ? ["計測開始", "start"]
      : status === "running" ? ["一時停止", "pause"] : ["再開", "resume"];
    if (status !== "ended") {
      actions.append(button(timerLabel, () => act(control),
        { id: "rehearsal-timer-control", primary: status === "ready" }));
    }
    actions.append(button(next ? "次へ" : "稽古を完了", () => act(next ? "next" : "finish"),
      { primary: status !== "ready", disabled: status === "ready" || status === "ended" }),
    button("中止", () => dispatch({ type: "navigate", screen: "editor" })));
    controls.append(actions, element("p", next ? `次のカード　${next.title}` : "次のカードはありません"), memoField);

    const details = element("section", undefined, "panel editor-panel");
    details.append(element("h2", "現在のカードの詳細"));
    const info = element("dl", undefined, "editor-card-notes rehearsal-details");
    detail(info, "担当", card.assigneeName ?? "未割当");
    detail(info, "進行メモ", card.notes.trim() ? card.notes : "進行メモなし");
    detail(info, "準備物・事前確認", card.preparationText.trim() ? card.preparationText : "準備の記載なし");
    if (card.prerequisiteIds.length) {
      const titles = new Map(snapshot.cards.map(({ id, title }) => [id, title]));
      detail(info, "先に済ませる準備カード", card.prerequisiteIds.map((id) => titles.get(id)).join("、"));
    }
    details.append(info);
    container.append(overview, controls, details);

    function updateElapsed() {
      elapsed.textContent = timing.formatDuration(Math.floor(timing.getElapsedMs(session, Date.now()) / 1000));
    }

    updateElapsed();
    if (status === "running") {
      const interval = window.setInterval(updateElapsed, 200);
      return () => window.clearInterval(interval);
    }
  }

  app.registerView("rehearsal", render);
})();
