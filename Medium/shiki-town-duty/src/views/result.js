import { ISSUES, PLACES, TOKENS } from "../master.js";
import { getSceneModel, renderTown } from "../town.js";
import { button, element, showView, STATUS_LABELS, weekLabel } from "./flow.js";

export function renderAssignments(placements, effects, players) {
  if (!placements.length) return element("p", "", "配置なし");
  const list = element("ul", "result-assignments");
  for (const { playerId, tokenId } of placements) {
    const { displayName } = players.find(player => player.playerId === playerId);
    const token = TOKENS.find(item => item.id === tokenId);
    const effect = effects.find(item => item.playerId === playerId);
    const row = element("li");
    row.append(element("strong", "", displayName), element("span", "result-token", token.label));
    if (effect.kind !== "effect") row.append(element("p", "", effect.summary));
    if (effect.effects.length) {
      const work = element("ul", "flow-list");
      for (const { problemId, message } of effect.effects) {
        const issue = ISSUES.find(item => item.id === problemId);
        const detail = element("li");
        detail.append(element("span", "result-issue-label", issue.label), document.createTextNode(message));
        work.append(detail);
      }
      row.append(work);
    }
    list.append(row);
  }
  return list;
}

function renderProblems(problems) {
  const list = element("ul", "result-problems");
  for (const problem of problems) {
    const item = element("li");
    item.append(
      element("strong", "", problem.label),
      element("p", "", STATUS_LABELS[problem.status]),
    );
    if (!problem.hasPlacement) item.append(element("p", "", "配置なし"));
    else if (!problem.effects.length) item.append(element("p", "", "今回の変化なし"));
    list.append(item);
  }
  return list;
}

function renderPlace(place, record, players) {
  const card = element("section", "flow-card result-place");
  const placements = record.placements.filter(placement => placement.placeId === place.id);
  const problems = record.problemResults.filter(problem => problem.placeId === place.id);
  const snapshot = record.placeSnapshots.find(item => item.placeId === place.id);
  card.append(
    element("h2", "", place.label),
    element("h3", "", "公開された配置"),
    renderAssignments(placements, record.placementEffects, players),
    element("h3", "", "困りごとの結果"),
    problems.length ? renderProblems(problems) : element("p", "", "今週の対象となる困りごとはありません。"),
    element("h3", "", "結果後の景色と掲示"),
    element("p", "", snapshot.scenery),
  );
  const details = element("ul", "flow-list");
  details.append(...[...snapshot.details, ...snapshot.notices].map(detail => element("li", "", detail)));
  if (details.childElementCount) card.append(details);
  return card;
}

export function renderRemaining(problems, title = "残った困りごと") {
  const section = element("section", "flow-card result-remaining");
  section.append(element("h2", "", title));
  if (!problems.length) {
    section.append(element("p", "", "残った困りごとはありません。"));
    return section;
  }
  const list = element("ul", "flow-list");
  for (const problem of problems) {
    const place = PLACES.find(item => item.id === problem.placeId);
    list.append(element("li", "", `${place.label} ／ ${problem.label}（${STATUS_LABELS[problem.status]}）`));
  }
  section.append(list);
  return section;
}

export function renderResult(root, { players, record, nextWeek }, actions) {
  const view = element("div", "flow-view result-view");
  const header = element("header", "flow-header");
  const heading = element("h1", "flow-title", "今週の当番結果");
  header.append(element("p", "flow-week", weekLabel(record)), heading);

  const town = element("div", "result-town");
  renderTown(town, getSceneModel(record));
  const places = element("div", "result-places");
  places.append(...PLACES.map(place => renderPlace(place, record, players)));
  const nextLabel = !nextWeek ? "年間アルバムへ"
    : nextWeek.seasonId === record.seasonId ? "次の週へ" : "次の季節へ";
  const controls = element("div", "flow-actions");
  controls.append(
    button("ホームへ", actions.showHome),
    button("アルバム", actions.openAlbum),
    button(nextLabel, () => actions.dispatch({ type: nextWeek ? "advanceWeek" : "finishYear" }), { primary: true }),
  );
  view.append(header, town, places, renderRemaining(record.unresolvedProblems), controls);
  showView(root, view, heading);
}
