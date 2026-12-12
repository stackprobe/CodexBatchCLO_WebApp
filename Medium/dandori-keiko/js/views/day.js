(() => {
  "use strict";

  const { app, schedule, session: timing } = window.Dandori;
  const statusLabels = { ready: "開始前", running: "進行中", paused: "一時停止中", ended: "終了" };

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

  function cardDetails(heading, card, titles, showNotes = false) {
    const panel = element("section", undefined, "panel editor-panel");
    panel.append(element("h2", heading));
    if (!card) {
      panel.append(element("p", "次のカードはありません"));
      return panel;
    }
    if (!showNotes) panel.append(element("h3", card.title));
    const details = element("dl", undefined, "editor-card-notes day-card-details");
    detail(details, "担当", card.assigneeName ?? "未割当");
    if (showNotes) detail(details, "進行メモ", card.notes.trim() ? card.notes : "進行メモなし");
    detail(details, "準備物・事前確認", card.preparationText.trim() ? card.preparationText : "準備の記載なし");
    if (card.prerequisiteIds.length) {
      detail(details, "先に済ませる準備カード", card.prerequisiteIds.map((id) => titles.get(id)).join("、"));
    }
    panel.append(details);
    return panel;
  }

  function renderSchedule({ snapshot, results, currentIndex, status }) {
    const panel = element("section", undefined, "panel editor-panel");
    panel.append(element("h2", "採用版の予定表"),
      element("p", `開始予定 ${snapshot.startTime} ／ 開催枠 ${snapshot.slotMinutes}分`));
    const list = element("ol", undefined, "editor-cards");
    const { rows } = schedule.calculateSchedule(snapshot);
    rows.forEach(({ startLabel, endLabel }, index) => {
      const card = snapshot.cards[index];
      const row = element("li", undefined, "editor-card");
      const current = index === currentIndex && status !== "ended";
      if (current) row.setAttribute("aria-current", "step");
      const label = index < results.length ? "済み" : current ? "現在のカード"
        : index === currentIndex ? "終了時のカード" : "未実施";
      const details = element("dl", undefined, "editor-card-details");
      detail(details, "予定時刻", `${startLabel} ～ ${endLabel}`);
      detail(details, "担当", card.assigneeName ?? "未割当");
      row.append(element("strong", label, "day-card-status"), element("h3", card.title), details);
      list.append(row);
    });
    panel.append(list);
    return panel;
  }

  function render(container, { state: { session } }, dispatch) {
    const { snapshot, currentIndex, status } = session;
    const activeCard = snapshot.cards[currentIndex];
    const nextCard = snapshot.cards[currentIndex + 1];
    const ended = status === "ended";
    const ready = status === "ready";
    const running = status === "running";

    const overview = element("section", undefined, "overview day-overview");
    const heading = element("h1", ended ? "当日の進行は終了しました" : activeCard.title);
    heading.id = "day-title";
    heading.tabIndex = -1;
    overview.append(element("p", `当日表示・${statusLabels[status]}`, "screen-label"),
      heading, element("p", snapshot.title, "day-project"));
    const metrics = element("dl", undefined, "metrics");
    if (!ended) detail(metrics, "進捗", `${currentIndex + 1} / ${snapshot.cards.length} 枚目`);
    const cardRemaining = ended ? null : detail(metrics, "カードの残り");
    const slotRemaining = detail(metrics, ended ? "終了時の開催枠の残り" : "開催枠の残り");
    overview.append(metrics);

    const act = (control) => () => dispatch({ type: "day", control });
    const actions = element("div", undefined, "editor-actions day-actions");
    if (ended) {
      actions.append(button("最初から始める", act("reset"), { primary: true }));
    } else {
      const [label, control] = ready ? ["当日の進行を開始", "start"]
        : running ? ["一時停止", "pause"] : ["再開", "resume"];
      actions.append(button(label, act(control), { id: "day-timer-control", primary: ready }),
        button(nextCard ? "次へ" : "当日の進行を完了", act(nextCard ? "next" : "finish"),
          { primary: !ready, disabled: ready }));
      if (!ready) actions.append(button("進行を終了", act("end")));
    }
    actions.append(button("編集に戻る", () => dispatch({ type: "navigate", screen: "editor" })));
    overview.append(actions);
    container.append(overview);

    if (!ended) {
      const titles = new Map(snapshot.cards.map(({ id, title }) => [id, title]));
      const details = element("div", undefined, "day-details");
      details.append(cardDetails("現在のカード", activeCard, titles, true),
        cardDetails("次のカード", nextCard, titles));
      container.append(details);
    }
    container.append(renderSchedule(session));

    function updateRemaining() {
      const { cardMs, slotMs } = timing.getDayRemainingMs(session, Date.now());
      if (cardRemaining) cardRemaining.textContent = timing.formatRemainingTime(cardMs);
      slotRemaining.textContent = timing.formatRemainingTime(slotMs);
    }

    updateRemaining();
    if (running) {
      const interval = window.setInterval(updateRemaining, 200);
      return () => window.clearInterval(interval);
    }
  }

  app.registerView("day", render);
})();
