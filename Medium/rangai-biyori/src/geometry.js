export const marginRatio = 0.6;

export function relativePoint(clientX, clientY, rect) {
  return { x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height };
}

export function inRegion(point) {
  return !!point && Number.isFinite(point.x) && Number.isFinite(point.y) &&
    point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;
}

// The segment starts inside the margin. Stop it at its first boundary crossing.
export function exitPoint(from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const xLimit = dx > 0 ? (1 - from.x) / dx : dx < 0 ? -from.x / dx : Infinity;
  const yLimit = dy > 0 ? (1 - from.y) / dy : dy < 0 ? -from.y / dy : Infinity;
  const t = Math.min(1, xLimit, yLimit);
  const clamp = value => Math.max(0, Math.min(1, value));
  return { x: clamp(from.x + dx * t), y: clamp(from.y + dy * t) };
}

export function hasInk(stroke) {
  const first = stroke.points[0];
  return stroke.points.some(point => point.x !== first.x || point.y !== first.y);
}
