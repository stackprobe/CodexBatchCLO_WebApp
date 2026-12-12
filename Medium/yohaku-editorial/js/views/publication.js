import { PHASES, SLOT_LABELS } from "../domain/model.js";
import { chipList, escapeText, linkButton } from "./shared.js";

const dateFormat = new Intl.DateTimeFormat("ja-JP", { dateStyle: "long", timeStyle: "short" });

function formatTime(timestamp) {
  return `<time datetime="${escapeText(timestamp)}">${dateFormat.format(new Date(timestamp))}</time>`;
}

function renderFeature(issue, heading = "h2", subheading = "h3") {
  const { request, entries, rules, publishedAt } = issue;
  return `<article class="paper published-feature">
    <header>
      <p class="caption">周回${issue.runId}・第${issue.issueNumber}号　${formatTime(publishedAt)} 刊行</p>
      <${heading}>${escapeText(request.text)}</${heading}>
      ${chipList(request.requiredTopicLabels)}
    </header>
    <ol class="published-entries">${entries.map((entry) => `
      <li class="card-details">
        <p class="caption">${SLOT_LABELS[entry.slotId]}</p>
        <${subheading}>${escapeText(entry.title)}</${subheading}>
        <p class="card-meta">${escapeText(entry.locationLabel)} · ${entry.year}年 · ${escapeText(entry.typeLabel)}</p>
        <p class="excerpt">${escapeText(entry.excerpt)}</p>
        <p class="source">出典　${escapeText(entry.source)}</p>
        ${chipList(entry.topicLabels)}
      </li>`).join("")}</ol>
    <section class="published-rules">
      <${subheading}>刊行時の適用ルール</${subheading}>
      ${rules.length ? `<ol>${rules.map(({ label }) => `<li>${escapeText(label)}</li>`).join("")}</ol>` : "<p>追加ルールなし</p>"}
    </section>
  </article>`;
}

function renderRuleSelection(content, pendingRuleIds, selectedRuleId) {
  return `<form class="paper rule-selection" id="rule-selection">
    <fieldset>
      <legend>次号に追加する編集ルール</legend>
      ${pendingRuleIds.map((id) => {
        const rule = content.rulesById[id];
        return `<label class="rule-option">
          <input type="radio" name="ruleId" value="${id}"${id === selectedRuleId ? " checked" : ""} required>
          <span><strong>${escapeText(rule.label)}</strong><span class="muted">${escapeText(rule.description)}</span></span>
        </label>`;
      }).join("")}
    </fieldset>
    <button type="submit" class="button primary" id="confirm-rule"${selectedRuleId ? "" : " disabled"}>このルールで次号へ</button>
  </form>`;
}

export function renderProgress(content, { progress, publications, runs }, selectedRuleId) {
  const { runId, issueNumber, phase, pendingRuleIds } = progress;
  const issue = publications.find((entry) => entry.runId === runId && entry.issueNumber === issueNumber);
  const completed = phase === PHASES.COMPLETED;
  return `<div class="page-heading">
    <div>
      <h1 id="page-title" tabindex="-1">${completed ? "全5号を刊行しました" : `第${issueNumber}号を刊行しました`}</h1>
      ${completed ? `<p>周回${runId} 完走　${formatTime(runs.at(-1).completedAt)}</p>` : ""}
    </div>
    <div class="publication-actions">
      ${linkButton("history", "刊行履歴へ")}
      ${completed ? '<button type="button" class="button primary" data-action="restart-run">新しい周回を始める</button>' : ""}
    </div>
  </div>
  ${completed ? "" : renderRuleSelection(content, pendingRuleIds, selectedRuleId)}
  ${renderFeature(issue)}`;
}

export function renderHistory(publications, returnLabel) {
  const groups = new Map();
  const sorted = [...publications].sort((a, b) => b.runId - a.runId || a.issueNumber - b.issueNumber);
  for (const issue of sorted) {
    if (!groups.has(issue.runId)) groups.set(issue.runId, []);
    groups.get(issue.runId).push(issue);
  }
  return `<div class="page-heading">
    <h1 id="page-title" tabindex="-1">刊行履歴</h1>
    ${linkButton("resume", returnLabel, true)}
  </div>
  ${groups.size ? [...groups].map(([runId, issues]) => `
    <section class="history-run" aria-labelledby="history-run-${runId}">
      <h2 id="history-run-${runId}">周回${runId}</h2>
      ${issues.map((issue) => `<details class="paper history-issue">
        <summary><strong>第${issue.issueNumber}号</strong>　${escapeText(issue.request.text)}</summary>
        ${renderFeature(issue, "h3", "h4")}
      </details>`).join("")}
    </section>`).join("") : '<div class="paper empty"><p>刊行済みの特集はありません</p></div>'}`;
}
