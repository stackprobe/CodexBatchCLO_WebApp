import { PLACES, SEASONS } from "./master.js";

const SVG = "http://www.w3.org/2000/svg";
const ART = new URL("../assets/town/street.svg", import.meta.url).href;
const FULL_VIEW = "0 0 960 410";
const PLACE_VIEWS = {
  station: "68 107 315 210",
  board: "385 111 165 194",
  park: "622 100 332 228",
};

export function getSceneModel(source, placeId = null) {
  const season = SEASONS.find(item => item.id === source.seasonId);
  const sample = !source.placeSnapshots;
  const places = sample
    ? PLACES.map(({ id }) => ({
      placeId: id,
      scenery: season.scenery,
      collectionWeekday: season.collectionWeekday,
      details: [],
      notices: [],
      problems: [],
    }))
    : source.placeSnapshots;
  return {
    season,
    sample,
    collectionWeekday: places[0].collectionWeekday,
    places,
    placeId,
  };
}

function artworkLayers(places, seasonId) {
  const problems = places.flatMap(place => place.problems);
  const status = id => problems.find(problem => problem.problemId === id)?.status;
  const notices = places.find(place => place.placeId === "board")?.notices ?? [];
  const layers = ["street", seasonId];
  layers.push(status("spring-leaves") === "pending" ? "leaves" : "flowers");
  if (["pending", "progress"].includes(status("autumn-bags"))) layers.push("bags");
  if (status("winter-branches") === "pending") layers.push("branches");
  if (status("summer-water") === "resolved") layers.push("water");
  if (notices.length && problems.some(problem => problem.correctionNotice)) layers.push("correction");
  return layers;
}

export function renderTown(container, model, onSelectPlace) {
  const scene = document.createElementNS(SVG, "svg");
  scene.setAttribute("aria-hidden", "true");
  container.classList.add("town-scene");
  const markers = onSelectPlace ? PLACES.map(({ id, label }) => {
    const marker = document.createElement("button");
    marker.type = "button";
    marker.className = "town-marker";
    marker.dataset.place = id;
    marker.textContent = label;
    marker.addEventListener("click", () => onSelectPlace(id));
    return marker;
  }) : [];
  container.replaceChildren(scene, ...markers);

  function update(next) {
    container.dataset.season = next.season.id;
    scene.setAttribute("viewBox", markers.length || !next.placeId ? FULL_VIEW : PLACE_VIEWS[next.placeId]);
    const layers = artworkLayers(next.places, next.season.id).map(layer => {
      const graphic = document.createElementNS(SVG, "use");
      graphic.setAttribute("href", `${ART}#${layer}`);
      graphic.setAttribute("width", "960");
      graphic.setAttribute("height", "410");
      return graphic;
    });
    const board = next.places.find(place => place.placeId === "board");
    if (board?.postedWeekday) {
      const paper = document.createElementNS(SVG, "g");
      const sheet = document.createElementNS(SVG, "rect");
      sheet.setAttribute("x", "430");
      sheet.setAttribute("y", "207");
      sheet.setAttribute("width", "40");
      sheet.setAttribute("height", "29");
      sheet.setAttribute("rx", "2");
      sheet.setAttribute("fill", "#fff0d5");
      const weekday = document.createElementNS(SVG, "text");
      weekday.setAttribute("x", "450");
      weekday.setAttribute("y", "226");
      weekday.setAttribute("text-anchor", "middle");
      weekday.setAttribute("font-size", "12");
      weekday.setAttribute("fill", "#634c3e");
      weekday.textContent = board.postedWeekday;
      paper.append(sheet, weekday);
      layers.push(paper);
    }
    scene.replaceChildren(...layers);
    for (const marker of markers) {
      marker.setAttribute("aria-pressed", String(marker.dataset.place === next.placeId));
    }
  }

  update(model);
  return update;
}
