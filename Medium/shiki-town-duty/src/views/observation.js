import { getSceneModel, renderTown } from "../town.js";
import { discoveryLabel } from "./flow.js";

const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(text, onClick, className = "observation-button") {
  const control = element("button", className, text);
  control.type = "button";
  if (onClick) control.addEventListener("click", onClick);
  return control;
}

function textList(items) {
  const list = element("ul", "observation-text-list");
  list.append(...items.map(item => element("li", "", item)));
  return list;
}

function renderCalendar(calendar, scene) {
  const heading = element("h3", "", scene.sample ? "収集予定" : "収集カレンダー");
  const summary = element("p", "collection-day", `${scene.season.label}の収集日 · ${scene.collectionWeekday}`);
  const days = element("div", "collection-week");
  days.setAttribute("aria-hidden", "true");
  for (const weekday of WEEKDAYS) {
    const collectionDay = scene.collectionWeekday === `${weekday}曜`;
    days.append(element("span", collectionDay ? "collection-weekday is-collection-day" : "collection-weekday", weekday));
  }
  calendar.replaceChildren(heading, summary, days);
  const board = scene.places.find(place => place.placeId === "board");
  if (board.postedWeekday) {
    calendar.append(element("p", "posted-day", `掲示中の案内 · ${board.postedWeekday}`));
  }
}

function renderDetails(details, scene, model, current) {
  const place = model.places.find(item => item.id === scene.placeId);
  if (!place) {
    details.replaceChildren(
      element("p", "observation-label", "場所の詳細"),
      element("h2", "", "どこを見てみる？"),
      element("p", "observation-muted", "地図の目印か場所一覧を選ぶと、街の様子や掲示を確認できます。"),
    );
    return;
  }

  const snapshot = scene.places.find(item => item.placeId === place.id);
  const label = current && model.visitedPlaceIds.includes(place.id) ? "訪問済み" : "場所の詳細";
  details.replaceChildren(
    element("p", "observation-label", label),
    element("h2", "", place.label),
    element("p", "place-scenery", snapshot.scenery),
  );
  if (scene.sample) return;

  details.append(
    element("h3", "", "この週の様子"),
    textList(snapshot.details.length ? snapshot.details : ["この場所で報告されている困りごとはありません。"]),
    element("h3", "", "掲示の文面"),
    textList(snapshot.notices.length ? snapshot.notices : ["この場所に掲示はありません。"]),
  );
}

function renderDiscoveries(region, model) {
  const discoveries = model.noticeDiscoveries.map(discoveryLabel);
  region.replaceChildren(
    element("h3", "", "発見した変更"),
    discoveries.length ? textList(discoveries) : element("p", "", "発見した変更なし"),
  );
}

export function renderObservation(root, model, actions) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let currentPlace = null;
  let comparisonPlace = null;
  let fixedSeason = "";
  let held = null;

  const header = element("header", "observation-header");
  const brand = element("p", "observation-brand", "四季のまち当番");
  const heading = element("h1", "", "商店街を観察");
  heading.tabIndex = -1;
  const week = element("p", "observation-week");
  const home = button("ホームへ", () => actions.showHome(), "observation-button observation-home");
  header.append(brand, heading, week, home);

  const layout = element("div", "observation-layout");
  const map = element("section", "observation-map");
  const mapHeader = element("div", "town-map-header");
  const mapHeading = element("h2", "", "商店街のパノラマ");
  const context = element("p", "town-view-context");
  context.setAttribute("role", "status");
  mapHeader.append(mapHeading, context);

  const scroller = element("div", "town-scroll");
  const artwork = element("div");
  scroller.append(artwork);
  const placeHeading = element("h3", "observation-label", "場所一覧");
  const placeChoices = element("div", "place-choices");
  const placeButtons = model.places.map(({ id, label }) => {
    const control = button(label, () => selectPlace(id), "place-choice");
    const status = element("span", "place-status");
    control.setAttribute("aria-controls", "place-details");
    control.append(status);
    placeChoices.append(control);
    return { id, control, status };
  });

  const comparison = element("div", "season-controls");
  const seasonLabel = element("label", "season-picker", "表示する季節");
  const seasonSelect = element("select");
  const otherSeasons = model.seasons.filter(season => season.id !== model.seasonId);
  for (const [value, label] of [["", "今の季節"], ...otherSeasons.map(season => [season.id, season.label])]) {
    const option = element("option", "", label);
    option.value = value;
    seasonSelect.append(option);
  }
  seasonLabel.append(seasonSelect);
  const hold = button("前の季節と比べる（長押し）");
  hold.classList.add("season-hold");
  const now = button("今の季節", resetComparison);
  comparison.append(seasonLabel, hold, now);
  map.append(mapHeader, scroller, placeHeading, placeChoices, comparison);

  const sidebar = element("div", "observation-sidebar");
  const details = element("section", "observation-details");
  details.id = "place-details";
  details.setAttribute("aria-label", "場所の詳細");
  const calendar = element("section", "observation-calendar");
  calendar.setAttribute("aria-label", "収集カレンダー");
  const discoveries = element("section", "observation-discoveries");
  discoveries.setAttribute("aria-label", "発見した変更");
  sidebar.append(details, calendar, discoveries);
  layout.append(map, sidebar);

  const footer = element("div", "observation-footer");
  footer.append(
    button("アルバム", () => actions.openAlbum()),
    button("配置に進む", () => actions.dispatch({ type: "beginPlacement" }),
      "observation-button observation-primary"),
  );
  root.replaceChildren(header, layout, footer);

  const updateTown = renderTown(artwork, getSceneModel(model), selectPlace);

  function previousSeason() {
    const index = model.seasons.findIndex(season => season.id === model.seasonId);
    return model.seasons[index - 1];
  }

  function paint() {
    const seasonId = held ? previousSeason().id : fixedSeason || model.seasonId;
    const current = !held && seasonId === model.seasonId;
    const history = model.seasonSnapshots.find(snapshot => snapshot.seasonId === seasonId);
    const source = current ? model : history ?? { seasonId };
    const placeId = held ? held.placeId : current ? currentPlace : comparisonPlace;
    const scene = getSceneModel(source, placeId);
    const season = model.seasons.find(item => item.id === model.seasonId);
    const weekLabel = `${season.label} 第${model.weekNumber}週`;
    week.textContent = weekLabel;
    const viewLabel = current ? weekLabel : scene.sample
      ? `${scene.season.label} · 季節の見本`
      : `${scene.season.label} 第${history.weekId.split("-").at(-1)}週 · 確定記録`;
    if (context.textContent !== viewLabel) context.textContent = viewLabel;
    updateTown(scene);
    for (const { id, control, status } of placeButtons) {
      control.setAttribute("aria-pressed", String(id === placeId));
      status.textContent = current && model.visitedPlaceIds.includes(id) ? "訪問済み" : "";
    }
    seasonSelect.value = fixedSeason;
    hold.disabled = !previousSeason();
    renderDetails(details, scene, model, current);
    renderCalendar(calendar, scene);
    renderDiscoveries(discoveries, model);
    discoveries.hidden = !current;
  }

  function selectPlace(placeId) {
    if (held) {
      held.placeId = placeId;
    } else if (fixedSeason) {
      comparisonPlace = placeId;
    } else {
      currentPlace = placeId;
      if (!model.visitedPlaceIds.includes(placeId)) {
        const result = actions.dispatch({ type: "visitPlace", placeId });
        if (result.ok || signal.aborted) return;
      }
    }
    paint();
  }

  function stopHolding(repaint = true) {
    if (!held) return;
    const { pointerId } = held;
    held = null;
    if (pointerId !== undefined && hold.hasPointerCapture(pointerId)) hold.releasePointerCapture(pointerId);
    if (repaint) paint();
  }

  function startHolding(input) {
    if (!previousSeason() || held) return false;
    held = { ...input, placeId: fixedSeason ? comparisonPlace : currentPlace };
    paint();
    return true;
  }

  function resetComparison() {
    stopHolding(false);
    fixedSeason = "";
    paint();
  }

  seasonSelect.addEventListener("change", () => {
    const selectedSeason = seasonSelect.value;
    stopHolding(false);
    if (!fixedSeason) comparisonPlace = currentPlace;
    fixedSeason = selectedSeason;
    paint();
  });

  hold.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !event.isPrimary) return;
    if (startHolding({ pointerId: event.pointerId })) hold.setPointerCapture(event.pointerId);
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    hold.addEventListener(type, event => {
      if (held?.pointerId === event.pointerId) stopHolding();
    });
  }
  hold.addEventListener("contextmenu", event => event.preventDefault());
  hold.addEventListener("keydown", event => {
    if (![" ", "Enter"].includes(event.key)) return;
    event.preventDefault();
    if (!event.repeat) startHolding({ key: event.key });
  });
  window.addEventListener("keyup", event => {
    if (!held?.key || held.key !== event.key) return;
    event.preventDefault();
    stopHolding();
  }, { signal });
  window.addEventListener("keydown", event => {
    if (event.key === "Escape") stopHolding();
  }, { signal });
  hold.addEventListener("blur", () => {
    if (held?.key) stopHolding();
  });
  window.addEventListener("blur", () => stopHolding(), { signal });
  window.addEventListener("popstate", () => stopHolding(), { signal });
  window.addEventListener("pagehide", () => stopHolding(), { signal });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopHolding();
  }, { signal });

  paint();
  heading.focus();
  return {
    update(nextModel, nextActions) {
      model = nextModel;
      actions = nextActions;
      paint();
    },
    dispose() {
      stopHolding(false);
      lifecycle.abort();
    },
  };
}
