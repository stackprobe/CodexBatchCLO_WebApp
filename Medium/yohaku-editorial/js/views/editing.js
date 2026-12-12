import { getDecade } from "../content.js";
import { findCardSlot } from "../domain/draft.js";
import { canFulfillRequest } from "../domain/feasibility.js";
import { REQUIRED_SLOT_IDS, SLOT_IDS, SLOT_LABELS } from "../domain/model.js";
import { reviewIssue } from "../domain/review.js";
import { chipList, escapeText, linkButton } from "./shared.js";

const SLOT_ROLES = {
  intro: "読者に問いの背景を伝える資料を置きます。",
  "evidence-1": "問いへの答えを支える一つ目の資料を置きます。",
  "evidence-2": "問いへの答えを支える二つ目の資料を置きます。",
  supplement: "背景や細部を補う資料を置きます。",
};

const STATUS = {
  met: ["✓", "充足"],
  unmet: ["!", "不足"],
  pending: ["…", "判定待ち"],
  available: ["✓", "現在のルールで成立可能"],
  unavailable: ["!", "現在のルールでは成立しない"],
};

function statusBadge(state) {
  const [icon, label] = STATUS[state];
  return `<span class="status-badge ${state}"><span aria-hidden="true">${icon}</span> ${label}</span>`;
}

export function renderQuestions(content, record) {
  const { draft, progress } = record;
  return `
    <div class="page-heading">
      <div><h1 id="page-title" tabindex="-1">読者からの問い</h1><p>今号の特集で答える問いを選びます。</p></div>
      ${draft.requestId || draft.candidateIds.length ? linkButton("desk", "編集を再開") : ""}
    </div>
    <div class="question-grid">${content.requests.map((request) => {
      const selected = draft.requestId === request.id;
      const feasible = canFulfillRequest(content, request.id, progress.activeRuleIds);
      return `<article class="paper question${selected ? " selected" : ""}">
        <div class="question-status">${statusBadge(feasible ? "available" : "unavailable")}
          ${selected ? '<span class="selection-label">選択中</span>' : ""}</div>
        <h2>${escapeText(request.text)}</h2>
        <div class="question-topics"><p class="caption">必須論点</p>
          ${chipList(request.requiredTopicIds.map((id) => content.topicsById[id].label))}</div>
        ${selected ? linkButton("desk", "編集台へ", true) : `
          <button type="button" class="button primary" data-action="select-request"
            data-request-id="${request.id}">この問いを選ぶ<span class="sr-only"> ${escapeText(request.text)}</span></button>`}
      </article>`;
    }).join("")}</div>`;
}

function cardDetails(content, card, heading = "h3") {
  const { locationId, year, typeId, topicIds } = card;
  return `<div class="card-details">
    <p class="card-meta">${escapeText(content.locationsById[locationId].label)}<span>${year}年</span>${escapeText(content.typesById[typeId].label)}</p>
    <${heading}>${escapeText(card.title)}</${heading}>
    <p class="excerpt">${escapeText(card.excerpt)}</p>
    <p class="source">出典　${escapeText(card.source)}</p>
    ${chipList(topicIds.map((id) => content.topicsById[id].label))}
  </div>`;
}

export function filterCards(cards, { location, decade, type, topic }) {
  return cards.filter((card) => (
    (!location || card.locationId === location)
    && (!decade || String(getDecade(card.year)) === decade)
    && (!type || card.typeId === type)
    && (!topic || card.topicIds.includes(topic))
  ));
}

function filterControl(key, label, options, current) {
  return `<label for="filter-${key}">${label}
    <select id="filter-${key}" data-filter="${key}">
      <option value="">すべて</option>
      ${options.map(({ id, label }) => `<option value="${id}"${id === current ? " selected" : ""}>${escapeText(label)}</option>`).join("")}
    </select>
  </label>`;
}

export function renderShelf(content, { draft }, filters, filtersOpen) {
  const decades = [...new Set(content.cards.map((card) => getDecade(card.year)))].sort((a, b) => a - b)
    .map((year) => ({ id: String(year), label: `${year}年代` }));
  const visibleCards = filterCards(content.cards, filters);
  return `
    <div class="page-heading">
      <div><h1 id="page-title" tabindex="-1">資料棚</h1><p>街の暮らしを題材にした架空の記録です。</p></div>
      ${linkButton("desk", `編集台へ <span class="count">候補 ${draft.candidateIds.length}件</span>`, true)}
    </div>
    <details class="paper filters"${filtersOpen ? " open" : ""}>
      <summary>絞り込み</summary>
      <div class="filter-fields">
        ${filterControl("location", "場所", content.locations, filters.location)}
        ${filterControl("decade", "年代", decades, filters.decade)}
        ${filterControl("type", "種類", content.types, filters.type)}
        ${filterControl("topic", "論点", content.topics, filters.topic)}
        <button type="button" class="button" id="reset-filters" data-action="reset-filters">条件をクリア</button>
      </div>
    </details>
    <h2 class="results-heading" id="shelf-results" tabindex="-1">資料 <span>${visibleCards.length}件</span></h2>
    ${visibleCards.length ? `<div class="shelf-grid">${visibleCards.map((card) => {
      const candidate = draft.candidateIds.includes(card.id);
      const slotId = findCardSlot(draft.slots, card.id);
      return `<article class="paper material">
        ${cardDetails(content, card)}
        <div class="card-actions">
          ${slotId ? `<span class="selection-label">掲載中 · ${SLOT_LABELS[slotId]}</span>${linkButton("desk", "編集台で配置を解除")}` : `
            <span class="${candidate ? "selection-label" : "muted"}">${candidate ? "候補に登録済み" : "候補に未登録"}</span>
            <button type="button" class="button${candidate ? "" : " primary"}" id="candidate-${card.id}"
              data-action="${candidate ? "remove-candidate" : "add-candidate"}" data-card-id="${card.id}">
              ${candidate ? "候補から外す" : "候補に入れる"}<span class="sr-only"> ${escapeText(card.title)}</span>
            </button>`}
        </div>
      </article>`;
    }).join("")}</div>` : `<div class="paper empty"><p>条件に合う資料はありません。</p>
      <button type="button" class="button" data-action="reset-filters">条件をクリア</button></div>`}`;
}

function renderTopics(content, review) {
  return review.topicResults.length ? `<ul class="check-list">${review.topicResults.map(({ topicId, cardIds }) => `
    <li id="topic-${topicId}" tabindex="-1">
      <div class="check-title">${statusBadge(cardIds.length ? "met" : "unmet")}<strong>${escapeText(content.topicsById[topicId].label)}</strong></div>
      ${cardIds.length ? `<ul class="supporting-cards">${cardIds.map((id) => `<li>${escapeText(content.cardsById[id].title)}</li>`).join("")}</ul>`
        : `<button type="button" class="button text-button" data-action="find-topic" data-topic-id="${topicId}">この論点の資料を探す</button>`}
    </li>`).join("")}</ul>` : "<p>問いを選ぶと、必須論点の充足状況が表示されます。</p>";
}

function renderRules(content, review) {
  return review.ruleResults.length ? `<ul class="check-list">${review.ruleResults.map(({ ruleId, status, slotIds, missingSlotIds }) => {
    const rule = content.rulesById[ruleId];
    const relatedSlots = missingSlotIds.length ? missingSlotIds : slotIds;
    return `<li>
      <div class="check-title">${statusBadge(status)}<strong>${escapeText(rule.label)}</strong></div>
      <p>${escapeText(rule.description)}</p>
      ${status === "met" ? "" : `<p>${missingSlotIds.length ? "不足している枠" : "関係する枠"}　${relatedSlots.map((id) => (
        `<a href="#slot-${id}">${SLOT_LABELS[id]}</a>`
      )).join("・")}</p>`}
    </li>`;
  }).join("")}</ul>` : "<p>今号の追加ルールはありません。</p>";
}

function placementForm(card, sourceSlot) {
  const prefix = sourceSlot ? `move-${sourceSlot}` : `place-${card.id}`;
  return `<form class="placement" data-card-id="${card.id}">
    <label class="sr-only" for="${prefix}-slot">${escapeText(card.title)}の${sourceSlot ? "移動先" : "配置先"}</label>
    <select id="${prefix}-slot" name="slotId" required>
      <option value="">${sourceSlot ? "移動先を選ぶ" : "配置先を選ぶ"}</option>
      ${SLOT_IDS.filter((id) => id !== sourceSlot).map((id) => `<option value="${id}">${SLOT_LABELS[id]}</option>`).join("")}
    </select>
    <button type="submit" class="button${sourceSlot ? "" : " primary"}" id="${prefix}-submit">
      ${sourceSlot ? "移動" : "配置"}<span class="sr-only"> ${escapeText(card.title)}</span>
    </button>
  </form>`;
}

function renderSlots(content, draft, review) {
  return `<ol class="slot-list">${SLOT_IDS.map((id) => {
    const card = content.cardsById[draft.slots[id]];
    const required = REQUIRED_SLOT_IDS.includes(id) || review.ruleResults.some((rule) => rule.slotIds.includes(id));
    const missing = review.missingSlotIds.includes(id);
    return `<li class="paper slot" id="slot-${id}" tabindex="-1">
      <div class="slot-heading">
        <h3>${SLOT_LABELS[id]} <span class="caption">${required ? "必須" : "任意"}</span></h3>
        ${missing ? statusBadge("unmet") : card ? '<span class="selection-label">掲載中</span>' : ""}
      </div>
      ${card ? `${cardDetails(content, card, "h4")}
        <div class="card-actions">
          ${placementForm(card, id)}
          <button type="button" class="button" id="clear-${id}" data-action="clear-slot"
            data-slot-id="${id}" data-card-id="${card.id}">配置を解除<span class="sr-only"> ${SLOT_LABELS[id]}</span></button>
        </div>` : `<p class="slot-role">${SLOT_ROLES[id]}</p><a href="#candidates">候補一覧へ</a>`}
    </li>`;
  }).join("")}</ol>`;
}

function renderCandidates(content, draft) {
  return draft.candidateIds.length ? `<ul class="candidate-list">${draft.candidateIds.map((id) => {
    const card = content.cardsById[id];
    const slotId = findCardSlot(draft.slots, id);
    return `<li class="paper material" id="desk-card-${id}" tabindex="-1">
      ${cardDetails(content, card)}
      <div class="card-actions">
        ${slotId ? `<a class="button" href="#slot-${slotId}">掲載中 · ${SLOT_LABELS[slotId]}へ</a>` : `
          ${placementForm(card)}
          <button type="button" class="button" id="desk-remove-${id}"
            data-action="remove-candidate" data-card-id="${id}">候補から外す<span class="sr-only"> ${escapeText(card.title)}</span></button>`}
      </div>
    </li>`;
  }).join("")}</ul>` : `<div class="paper empty"><p>候補の資料はまだありません。</p>${linkButton("shelf", "資料棚へ", true)}</div>`;
}

function renderReviewFailure(content, review) {
  const slotLink = (id) => `<a href="#slot-${id}">${SLOT_LABELS[id]}</a>`;
  const slotProblems = [
    ...review.missingSlotIds.map((id) => `必須の掲載枠が空です · ${slotLink(id)}`),
    ...review.invalidSlotIds.map((id) => `無効な資料が掲載されています · ${slotLink(id)}`),
    ...review.duplicateSlotIds.map((id) => `同じ資料が重複しています · ${slotLink(id)}`),
  ];
  const topicProblems = review.unmetTopicIds.map((id) =>
    `未充足の論点 · <a href="#topic-${id}">${escapeText(content.topicsById[id].label)}</a>`);
  const ruleProblems = review.ruleResults.filter(({ status }) => status === "unmet").map(({ ruleId, slotIds }) =>
    `ルール違反 · ${escapeText(content.rulesById[ruleId].label)}（${slotIds.map(slotLink).join("・")}）`);
  const invalidRules = review.invalidRuleIds.map((id) => `無効な編集ルール · ${escapeText(id)}`);
  return `<section class="paper review-results" aria-labelledby="review-results-title">
    <h2 id="review-results-title" tabindex="-1">審査結果・不合格</h2>
    <ul>${[...slotProblems, ...topicProblems, ...ruleProblems, ...invalidRules].map((problem) => `<li>${problem}</li>`).join("")}</ul>
  </section>`;
}

export function renderDesk(content, { draft, progress }, failedReview) {
  const request = content.requestsById[draft.requestId];
  const review = reviewIssue(content, { ...draft, activeRuleIds: progress.activeRuleIds });
  return `
    <div class="page-heading">
      <div><h1 id="page-title" tabindex="-1">編集台</h1><p>第${progress.issueNumber}号の特集を組み立てます。</p></div>
      ${linkButton("shelf", "資料棚を開く")}
    </div>
    <section class="paper desk-summary" aria-labelledby="current-question">
      <div class="desk-question">
        <div><p class="caption">今号の問い</p><h2 id="current-question">${request ? escapeText(request.text) : "問いは未選択です"}</h2></div>
        ${linkButton("questions", request ? "問いを変更" : "問いを選ぶ")}
      </div>
      <div class="checks">
        <section><h3>必須論点</h3>${renderTopics(content, review)}</section>
        <section><h3>適用ルール</h3>${renderRules(content, review)}</section>
      </div>
      <div class="desk-tools">
        <p class="desk-jump"><a href="#placements">掲載枠へ</a><a href="#candidates">候補一覧へ</a></p>
        <button type="button" id="submit-review" class="button primary" data-action="submit-review"${request ? "" : " disabled"}>審査に出す</button>
      </div>
    </section>
    ${failedReview ? renderReviewFailure(content, failedReview) : ""}
    <div class="workspace">
      <section aria-labelledby="placements"><div class="section-heading"><h2 id="placements" tabindex="-1">掲載枠</h2><a href="#candidates">候補一覧へ</a></div>
        ${renderSlots(content, draft, review)}
      </section>
      <section aria-labelledby="candidates"><div class="section-heading"><h2 id="candidates" tabindex="-1">候補一覧 <span>${draft.candidateIds.length}件</span></h2><a href="#placements">掲載枠へ</a></div>
        ${renderCandidates(content, draft)}
      </section>
    </div>`;
}
