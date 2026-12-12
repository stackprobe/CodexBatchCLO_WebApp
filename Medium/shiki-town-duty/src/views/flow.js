import { SEASONS } from "../master.js";

export const STATUS_LABELS = Object.freeze({
  pending: "未対応",
  temporary: "一時対応",
  progress: "進展あり",
  resolved: "解決",
});

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function button(label, onClick, { primary = false, type = "button" } = {}) {
  const control = element("button", primary ? "flow-button flow-primary" : "flow-button", label);
  control.type = type;
  if (onClick) control.addEventListener("click", onClick);
  return control;
}

export function weekLabel({ seasonId, weekNumber }) {
  const season = SEASONS.find(item => item.id === seasonId);
  return `${season.label} 第${weekNumber}週`;
}

export function discoveryLabel({ type, fromWeekday, toWeekday }) {
  return type === "schedule-mismatch"
    ? `掲示は${fromWeekday}、収集カレンダーは${toWeekday}（${fromWeekday} → ${toWeekday}）`
    : `収集案内が ${fromWeekday} → ${toWeekday} に変わりました。`;
}

export function showView(root, view, heading) {
  heading.tabIndex = -1;
  root.replaceChildren(view);
  heading.focus();
}
