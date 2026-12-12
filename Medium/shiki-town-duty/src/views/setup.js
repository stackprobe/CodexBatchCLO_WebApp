import { getSceneModel, renderTown } from "../town.js";
import { button, element, showView, weekLabel } from "./flow.js";

export function renderHome(root, model, actions) {
  const view = element("div", "flow-view home-view");
  const intro = element("section", "flow-card home-intro");
  const heading = element("h1", "flow-title", "四季のまち当番");
  const howTo = element("h2", "", "遊び方");
  const steps = element("ol", "flow-list");
  for (const step of [
    "2〜4人で1台の端末を回して遊びます。街を観察して、どこを手伝うか相談しましょう。",
    "1人ずつ、当番駒を1つ選んで1か所に置きます。",
    "全員の配置を公開して街の変化を確認します。各季節を2週ずつ、全8週を進みます。",
  ]) steps.append(element("li", "", step));

  const controls = element("div", "flow-actions");
  const start = button("はじめる", actions.openSetup, { primary: true });
  const resume = button(model.conflict ? "最新の保存を開く" : "つづきから", actions.resume);
  start.disabled = model.conflict;
  resume.disabled = !model.conflict && model.saveStatus !== "valid";
  controls.append(start, resume);
  intro.append(heading, howTo, steps, controls);
  if (model.savedAt && !model.conflict) {
    const saved = element("p", "save-summary", `${weekLabel(model)} ／ 最終保存 `);
    const time = element("time", "", new Date(model.savedAt).toLocaleString("ja-JP"));
    time.dateTime = model.savedAt;
    saved.append(time);
    intro.append(saved);
  }
  const town = element("div", "home-town");
  renderTown(town, getSceneModel({ seasonId: "spring" }));
  view.append(intro, town);
  showView(root, view, heading);
}

export function renderSetup(root, model, actions) {
  const view = element("section", "flow-view flow-card setup-view");
  const heading = element("h1", "flow-title", "参加設定");
  const form = element("form", "flow-form");
  const countLabel = element("label", "flow-field", "参加人数");
  const count = element("select");
  for (const size of [2, 3, 4]) {
    const option = element("option", "", `${size}人`);
    option.value = String(size);
    count.append(option);
  }
  count.value = String(model.displayNames.length);
  countLabel.append(count);

  const names = element("fieldset", "flow-fieldset");
  names.append(element("legend", "", "表示名（1〜12文字）"));
  const fields = Array.from({ length: 4 }, (_, index) => {
    const row = element("div", "flow-field");
    const id = `player-name-${index + 1}`;
    const label = element("label", "", `${index + 1}人目`);
    label.htmlFor = id;
    const input = element("textarea");
    input.id = id;
    input.rows = 1;
    input.autocomplete = "off";
    input.value = model.displayNames[index] ?? `プレイヤー${index + 1}`;
    const error = element("p", "field-error");
    error.id = `${id}-error`;
    input.setAttribute("aria-describedby", error.id);
    row.append(label, input, error);
    names.append(row);
    return { row, input, error };
  });

  function showErrors(errors) {
    fields.forEach(({ input, error }, index) => {
      error.textContent = errors[index] ?? "";
      if (errors[index]) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    });
  }

  function updateCount() {
    fields.forEach(({ row, input }, index) => {
      row.hidden = input.disabled = index >= Number(count.value);
    });
    showErrors([]);
  }

  count.addEventListener("change", updateCount);
  updateCount();
  const controls = element("div", "flow-actions");
  controls.append(
    button("戻る", actions.showHome),
    button("開始", null, { primary: true, type: "submit" }),
  );
  form.append(countLabel, names, controls);
  view.append(heading, form);

  form.addEventListener("submit", event => {
    event.preventDefault();
    showErrors([]);
    const displayNames = fields.filter(({ input }) => !input.disabled).map(({ input }) => input.value);
    const result = actions.start(displayNames);
    if (result.errors) {
      showErrors(result.errors);
      fields.find((_, index) => result.errors[index])?.input.focus();
    } else if (result.replacementRequired && globalThis.confirm("既存の保存を置き換えて、新しく始めますか？")) {
      actions.start(displayNames, true);
    }
  });
  showView(root, view, heading);
}
