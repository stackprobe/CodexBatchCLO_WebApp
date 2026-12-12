import { button, discoveryLabel, element, showView, weekLabel } from "./flow.js";

const TOKEN_MARKS = { clean: "●", notice: "■", ask: "▲" };

export function renderHandoff(root, model, actions) {
  const view = element("section", "handoff-view");
  const panel = element("div", "flow-card handoff-panel");
  const heading = element("h1", "flow-title", `${model.player.displayName}さんに端末を渡してください`);
  panel.append(
    heading,
    element("p", "handoff-progress", `${model.confirmedCount} / ${model.playerCount}人が配置済み`),
  );
  const controls = element("div", "handoff-actions");
  controls.append(
    button("ホームへ", actions.showHome),
    button("自分の番を始める", () => actions.dispatch({
      type: "beginTurn",
      playerId: model.player.playerId,
    }), { primary: true }),
  );
  panel.append(controls);
  view.append(panel);
  showView(root, view, heading);
}

function choiceGroup(label, name, entries, marks) {
  const group = element("fieldset", "flow-fieldset");
  const choices = element("div", "placement-choices");
  for (const entry of entries) {
    const choice = element("label", "placement-choice");
    const input = element("input");
    input.type = "radio";
    input.name = name;
    input.value = entry.id;
    input.autocomplete = "off";
    choice.append(input);
    if (marks) {
      const mark = element("span", "token-mark", marks[entry.id]);
      mark.setAttribute("aria-hidden", "true");
      choice.append(mark);
    }
    choice.append(element("span", "", entry.label));
    choices.append(choice);
  }
  group.append(element("legend", "", label), choices);
  return group;
}

function renderClues(model) {
  const clues = element("section", "flow-card placement-clues");
  clues.append(
    element("h2", "", "観察した手がかり"),
    element("p", "", `収集日 ${model.collectionWeekday} ／ 掲示中 ${model.postedWeekday}`),
  );
  if (!model.observedPlaces.length) clues.append(element("p", "", "観察した場所はありません。"));
  for (const snapshot of model.observedPlaces) {
    const label = model.places.find(place => place.id === snapshot.placeId).label;
    const facts = [snapshot.scenery, ...snapshot.details, ...snapshot.notices];
    const list = element("ul", "flow-list");
    list.append(...facts.map(fact => element("li", "", fact)));
    clues.append(element("h3", "", label), list);
  }
  clues.append(element("h3", "", "発見した変更"));
  if (model.noticeDiscoveries.length) {
    const list = element("ul", "flow-list");
    list.append(...model.noticeDiscoveries.map(discovery => element("li", "", discoveryLabel(discovery))));
    clues.append(list);
  } else {
    clues.append(element("p", "", "発見した変更なし"));
  }
  return clues;
}

export function renderPlacement(root, model, actions) {
  const view = element("div", "flow-view placement-view");
  const heading = element("h1", "flow-title", `${model.player.displayName}さんの配置`);
  const header = element("header", "flow-header");
  header.append(element("p", "flow-week", weekLabel(model)), heading);
  const layout = element("div", "placement-layout");
  const form = element("form", "flow-card flow-form");
  form.autocomplete = "off";
  const tokenGroup = choiceGroup("当番駒を1つ選ぶ", "tokenId", model.tokens, TOKEN_MARKS);
  const placeGroup = choiceGroup("場所を1か所選ぶ", "placeId", model.places);
  const summary = element("p", "placement-summary");
  summary.setAttribute("role", "status");
  const confirm = button("配置を確定", null, { primary: true, type: "submit" });
  const controls = element("div", "flow-actions");
  controls.append(button("ホームへ", actions.showHome), confirm);
  form.append(tokenGroup, placeGroup, summary, controls);
  layout.append(form, renderClues(model));
  view.append(header, layout);

  function selection() {
    const token = model.tokens.find(({ id }) => id === form.elements.namedItem("tokenId").value);
    const place = model.places.find(({ id }) => id === form.elements.namedItem("placeId").value);
    return { token, place };
  }
  function updateSelection() {
    const { token, place } = selection();
    summary.textContent = `選択中　${token?.label ?? "駒は未選択"} ／ ${place?.label ?? "場所は未選択"}`;
    confirm.disabled = !token || !place;
  }
  function submit(event) {
    event.preventDefault();
    const { token, place } = selection();
    if (!token || !place) return;
    actions.dispatch({
      type: "confirmPlacement",
      playerId: model.player.playerId,
      tokenId: token.id,
      placeId: place.id,
    });
  }
  function clearSelection() {
    form.reset();
    updateSelection();
  }
  form.addEventListener("change", updateSelection);
  form.addEventListener("submit", submit);
  globalThis.addEventListener("pagehide", clearSelection);
  clearSelection();
  showView(root, view, heading);
  return () => {
    globalThis.removeEventListener("pagehide", clearSelection);
    form.removeEventListener("change", updateSelection);
    form.removeEventListener("submit", submit);
    form.reset();
    summary.textContent = "";
  };
}
