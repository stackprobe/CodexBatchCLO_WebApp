import { ISSUES, PLACES, SEASONS } from "../master.js";
import { getSceneModel, renderTown } from "../town.js";
import { button, discoveryLabel, element, showView, STATUS_LABELS, weekLabel } from "./flow.js";
import { renderAssignments, renderRemaining } from "./result.js";

const WEEK_OPTIONS = [1, 2].map(number => ({ id: String(number), label: `第${number}週` }));
const RETURN_LABELS = { observation: "観察に戻る", result: "結果に戻る", home: "ホームへ" };

function selectField(label, choices, value, onChange) {
  const field = element("label", "flow-field");
  const select = element("select");
  for (const { id, label: text } of choices) {
    const option = element("option", "", text);
    option.value = id;
    select.append(option);
  }
  select.value = value;
  select.addEventListener("change", () => onChange(select.value));
  field.append(element("span", "", label), select);
  return { field, select };
}

function list(items) {
  const node = element("ul", "flow-list");
  node.append(...items.map(text => element("li", "", text)));
  return node;
}

function scene(record, placeId) {
  const town = element("div", "album-scene");
  renderTown(town, getSceneModel(record, placeId));
  return town;
}

function describePlace(record, placeId) {
  const snapshot = record.placeSnapshots.find(item => item.placeId === placeId);
  const notes = [...snapshot.details, ...snapshot.notices];
  return [
    element("p", "", snapshot.scenery),
    ...(notes.length ? [list(notes)] : []),
    ...(snapshot.notices.length ? [] : [element("p", "", "この場所に掲示はありません。")]),
  ];
}

function startEvents(record, placeId) {
  return record.startEvents.filter(event => event.placeId === placeId).map(event => {
    const issue = ISSUES.find(item => item.id === event.problemId);
    return `${issue.label}（${event.type === "recurrence" ? "再発" : "持ち越し"}）`;
  });
}

function resultLabel(problem) {
  const status = STATUS_LABELS[problem.status];
  const change = problem.beforeStatus === problem.status ? status : `${STATUS_LABELS[problem.beforeStatus]} → ${status}`;
  return `${problem.label}（${change}）`;
}

function renderWeekPlace(place, record, players) {
  const card = element("section", "flow-card album-place");
  const placements = record.placements.filter(item => item.placeId === place.id);
  const results = record.problemResults.filter(item => item.placeId === place.id);
  const events = startEvents(record, place.id);
  const visited = record.visitedPlaceIds.includes(place.id);
  card.append(
    element("h3", "", place.label),
    element("p", `album-visit${visited ? " album-visited" : ""}`, visited ? "訪問済み" : "未観察"),
    ...describePlace(record, place.id),
    element("h4", "", "公開された作業"),
    renderAssignments(placements, record.placementEffects, players),
    element("h4", "", "困りごとの経過と結果"),
  );
  if (events.length) card.append(list(events));
  if (results.length) {
    const statuses = element("ul", "result-problems");
    for (const problem of results) {
      const item = element("li");
      item.append(element("strong", "", resultLabel(problem)));
      if (!problem.hasPlacement) item.append(element("p", "", "配置なし"));
      else if (!problem.effects.length) item.append(element("p", "", "今回の変化なし"));
      statuses.append(item);
    }
    card.append(statuses);
  } else {
    card.append(element("p", "", "今週の対象となる困りごとはありません。"));
  }
  return card;
}

function renderWeek(week, record, players) {
  const summary = element("section", "flow-card album-week");
  summary.append(element("h2", "", weekLabel(week)));
  if (!record) {
    summary.append(element("p", "", "記録なし"));
    return [summary];
  }
  summary.append(
    scene(record),
    element("p", "flow-week", `当時の収集曜日 ${record.collectionWeekday}`),
    element("h3", "", "掲示の発見"),
    record.noticeDiscoveries.length ? list(record.noticeDiscoveries.map(discoveryLabel))
      : element("p", "", "発見した変更なし"),
  );
  const places = element("div", "result-places");
  places.append(...PLACES.map(place => renderWeekPlace(place, record, players)));
  return [summary, places, renderRemaining(record.unresolvedProblems, "今週の未解決")];
}

function renderHistory(records, placeId) {
  const section = element("section", "flow-card");
  const history = element("ol", "flow-list album-history");
  section.append(element("h3", "", "困りごとの経過"));
  for (const record of records) {
    const results = record.problemResults
      .filter(problem => problem.placeId === placeId && problem.beforeStatus !== problem.status)
      .map(resultLabel);
    const events = [...startEvents(record, placeId), ...results];
    if (!events.length) continue;
    const entry = element("li");
    entry.append(element("strong", "", weekLabel(record)), list(events));
    history.append(entry);
  }
  section.append(history.childElementCount ? history : element("p", "", "経過の記録なし"));
  return section;
}

function renderComparison(place, records, weekBySeason, findRecord) {
  const comparison = element("div", "album-comparison");
  comparison.append(element("h2", "", `${place.label}の四季`));
  const grid = element("div", "album-seasons");
  for (const season of SEASONS) {
    const card = element("section", "flow-card album-season");
    const body = element("div", "album-season-record");
    function updateRecord() {
      const record = findRecord(season.id);
      if (!record) {
        body.replaceChildren(element("p", "", "記録なし"));
        return;
      }
      body.replaceChildren(
        scene(record, place.id),
        element("p", "flow-week", `当時の収集曜日 ${record.collectionWeekday}`),
        ...describePlace(record, place.id),
      );
    }
    const { field } = selectField(`${season.label}の週`, WEEK_OPTIONS, weekBySeason.get(season.id), value => {
      weekBySeason.set(season.id, value);
      updateRecord();
    });
    card.append(element("h3", "", season.label), field, body);
    grid.append(card);
    updateRecord();
  }
  comparison.append(grid, renderHistory(records, place.id));
  return comparison;
}

export function renderAlbum(root, { players, weekRecords, finished, unresolvedProblems, returnScreen }, actions) {
  const records = new Map(weekRecords.map(record => [record.weekId, record]));
  const weekBySeason = new Map(SEASONS.map(({ id }) => [id, records.has(`${id}-2`) ? "2" : "1"]));
  let seasonId = weekRecords.at(-1)?.seasonId ?? SEASONS[0].id;
  let placeId = "";
  const findRecord = id => records.get(`${id}-${weekBySeason.get(id)}`);

  const view = element("div", "flow-view album-view");
  const header = element("header", "album-header");
  const heading = element("h1", "flow-title", finished ? "年間アルバム" : "四季のアルバム");
  const controls = element("div", "flow-actions");
  controls.append(button(RETURN_LABELS[returnScreen], actions.closeAlbum, { primary: true }));
  if (!finished) controls.append(button("ホームへ", actions.showHome));
  header.append(heading, controls);

  const filters = element("div", "flow-card album-filters");
  const content = element("div", "album-content");
  const place = selectField("表示する場所", [{ id: "", label: "すべての場所（季節別）" }, ...PLACES], placeId, value => {
    placeId = value;
    updateContent();
  });
  const season = selectField("季節", SEASONS, seasonId, value => {
    seasonId = value;
    updateContent();
  });
  const week = selectField("週", WEEK_OPTIONS, weekBySeason.get(seasonId), value => {
    weekBySeason.set(seasonId, value);
    updateContent();
  });
  filters.append(place.field, season.field, week.field);

  function updateContent() {
    season.field.hidden = week.field.hidden = Boolean(placeId);
    if (placeId) {
      content.replaceChildren(renderComparison(PLACES.find(item => item.id === placeId), weekRecords, weekBySeason, findRecord));
      return;
    }
    week.select.value = weekBySeason.get(seasonId);
    const record = findRecord(seasonId);
    content.replaceChildren(...renderWeek({ seasonId, weekNumber: week.select.value }, record, players));
  }

  view.append(header);
  if (finished) view.append(renderRemaining(unresolvedProblems, "冬 第2週に残った困りごと"));
  view.append(filters, content);
  updateContent();
  showView(root, view, heading);
}
