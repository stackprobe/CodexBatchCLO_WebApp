const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeText(value) {
  return String(value).replace(/[&<>"']/g, (character) => ENTITIES[character]);
}

export function linkButton(page, label, primary = false) {
  return `<button type="button" class="button${primary ? " primary" : ""}" data-action="navigate" data-page="${page}">${label}</button>`;
}

export function chipList(labels) {
  return `<ul class="chips">${labels.map((label) => `<li>${escapeText(label)}</li>`).join("")}</ul>`;
}
