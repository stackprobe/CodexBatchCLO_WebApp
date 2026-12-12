import { isImagePoint } from '../domain/map.js';
import { element } from './forms.js';

export const pinLabels = Object.freeze({ trace: '痕跡', rest: '休憩候補', other: 'その他' });
export const pinSymbols = Object.freeze({ trace: '◆', rest: '■', other: '●' });

export function mountMapView(container, options = {}) {
  const button = (label, text = label) => element('button', {
    type: 'button', className: 'button button-outline map-zoom-button', 'aria-label': label,
  }, text);
  const zoomIn = button('拡大', '＋');
  const zoomOut = button('縮小', '−');
  const reset = button('全体表示');
  const metric = element('output', { className: 'map-metric' });
  const viewport = element('div', { className: 'map-viewport', tabindex: '0', role: 'region', 'aria-label': '地図表示' });
  const empty = element('p', { className: 'map-empty' });
  const layers = element('div', { className: 'map-layers', 'aria-hidden': 'true' });
  const baseNode = element('img', { alt: '', draggable: 'false' });
  const overlayNode = element('img', { alt: '', draggable: 'false' });
  const markerLayer = element('div', { className: 'map-markers' });
  const cursorNode = element('span', { className: 'map-crosshair', 'aria-hidden': 'true', hidden: '' });
  const help = element('p', { className: 'muted map-help' });
  layers.append(baseNode, overlayNode);
  viewport.append(empty, layers, markerLayer, cursorNode);
  const toolbar = element('div', { className: 'map-toolbar' }, zoomOut, zoomIn, reset, metric);
  container.replaceChildren(viewport, toolbar, help);

  const imageUrls = new Map();
  const pointers = new Map();
  let settings;
  let base;
  let fit = 1;
  let zoom = 1;
  let origin = { x: 0, y: 0 };
  let size = { width: 0, height: 0 };
  let cursor;
  let moved = false;
  let markers = [];

  const scale = () => fit * zoom;
  const project = point => ({ x: origin.x + point.x * scale(), y: origin.y + point.y * scale() });
  const unproject = point => ({ x: (point.x - origin.x) / scale(), y: (point.y - origin.y) / scale() });
  const center = () => ({ x: size.width / 2, y: size.height / 2 });
  const place = (node, point) => {
    const position = project(point);
    node.style.left = `${position.x}px`;
    node.style.top = `${position.y}px`;
    // Keep off-screen marker buttons out of the tab order. The pin list remains available.
    node.hidden = position.x < 0 || position.x > size.width || position.y < 0 || position.y > size.height;
  };

  function paint() {
    layers.style.transform = `translate(${origin.x}px, ${origin.y}px) scale(${scale()})`;
    for (const { node, point } of markers) place(node, point);
    if (cursor) place(cursorNode, cursor);
    else cursorNode.hidden = true;
    zoomOut.disabled = !base || zoom <= .5;
    zoomIn.disabled = !base || zoom >= 16;
    reset.disabled = !base;
    metric.textContent = base ? `${Math.round(zoom * 100)}%` : '—';
    metric.title = '全体表示を100%とした倍率';
  }

  function frame() {
    if (base) {
      fit = Math.max(.000001, Math.min((size.width - 28) / base.width, (size.height - 28) / base.height));
      origin = { x: (size.width - base.width * scale()) / 2, y: (size.height - base.height * scale()) / 2 };
    }
    paint();
  }

  function changeZoom(next, from, to = from) {
    if (!base) return;
    const anchor = unproject(from);
    zoom = Math.min(16, Math.max(.5, next));
    origin = { x: to.x - anchor.x * scale(), y: to.y - anchor.y * scale() };
    paint();
  }

  function source(node, image) {
    node.hidden = !image;
    if (!image) {
      node.removeAttribute('src');
      return;
    }
    if (!imageUrls.has(image.id)) imageUrls.set(image.id, URL.createObjectURL(image.blob));
    const url = imageUrls.get(image.id);
    if (node.getAttribute('src') !== url) node.src = url;
    node.style.width = `${image.width}px`;
    node.style.height = `${image.height}px`;
  }

  function update(next) {
    const previousMode = settings?.pointMode;
    const previousBase = base;
    settings = next;
    const { current, historic, alignment, pointMode, imageMode, pins = [], points = [] } = settings;
    base = (pointMode ?? imageMode) === 'historic' ? historic : current ?? historic;
    const overlay = pointMode || imageMode || !current || !alignment?.ok ? null : historic;
    source(baseNode, base);
    source(overlayNode, overlay);
    for (const [id, url] of imageUrls) {
      if (id === base?.id || id === overlay?.id) continue;
      URL.revokeObjectURL(url);
      imageUrls.delete(id);
    }
    if (overlay) {
      overlayNode.style.transform = `matrix(${alignment.matrix.join(',')})`;
      overlayNode.style.opacity = (settings.opacityPercent ?? 50) / 100;
    }
    empty.hidden = Boolean(base);
    empty.textContent = '画像を選ぶとここに地図が表示されます。';
    viewport.tabIndex = base ? 0 : -1;
    viewport.classList.toggle('map-point-mode', Boolean(pointMode && base));
    viewport.setAttribute('aria-label', pointMode ? '地図上の点を指定' : '地図表示');
    help.textContent = !base ? '' : pointMode
      ? '画像を押して点を指定。キーボードでは矢印キーで十字を動かし、Enter で確定します。Shift ＋ 矢印で大きく移動します。'
      : 'ドラッグまたは矢印キーで移動。ホイール、ピンチ、拡大・縮小ボタンで倍率を調整できます。';
    if (!pointMode || !base) cursor = null;
    else if (previousMode !== pointMode || previousBase?.id !== base.id || next.cursorPoint) {
      cursor = next.cursorPoint ?? { x: base.width / 2, y: base.height / 2 };
    }
    markers = [];
    if (current && base === current) {
      for (const pin of pins) {
        const content = `${pinSymbols[pin.kind]} ${pin.name}`;
        const attributes = {
          className: `map-marker marker-${pin.kind}`, title: pin.note || pinLabels[pin.kind],
          'aria-label': `${pinLabels[pin.kind]} ${pin.name}`,
        };
        const onPin = !pointMode && settings.onPin;
        const node = onPin
          ? element('button', { ...attributes, type: 'button', 'aria-pressed': pin.id === settings.selectedPinId }, content)
          : element('span', attributes, content);
        if (onPin) node.addEventListener('click', () => onPin(pin.id));
        markers.push({ node, point: { x: pin.x * current.width, y: pin.y * current.height } });
      }
    }
    for (const { point, label } of points) {
      if (isImagePoint(point, base)) {
        markers.push({ node: element('span', { className: 'map-control-point' }, label), point });
      }
    }
    markerLayer.replaceChildren(...markers.map(marker => marker.node));
    if (previousBase?.id !== base?.id) {
      zoom = 1;
      frame();
    } else paint();
  }

  function local(event) {
    const bounds = viewport.getBoundingClientRect();
    return { x: event.clientX - bounds.left - viewport.clientLeft, y: event.clientY - bounds.top - viewport.clientTop };
  }

  function choose(point) {
    if (isImagePoint(point, base)) settings.onPoint?.(point);
    else settings.onInvalidPoint?.();
  }

  viewport.addEventListener('pointerdown', event => {
    if (!base || event.button !== 0 || event.target.closest('button')) return;
    viewport.focus({ preventScroll: true });
    viewport.setPointerCapture(event.pointerId);
    const point = local(event);
    if (!pointers.size) moved = false;
    else moved = true;
    pointers.set(event.pointerId, { ...point, start: point });
  });
  viewport.addEventListener('pointermove', event => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const next = local(event);
    if (pointers.size > 1) {
      const other = [...pointers].find(([id]) => id !== event.pointerId)[1];
      const distance = Math.hypot(previous.x - other.x, previous.y - other.y);
      const midpoint = point => ({ x: (point.x + other.x) / 2, y: (point.y + other.y) / 2 });
      if (distance > 0) {
        changeZoom(zoom * Math.hypot(next.x - other.x, next.y - other.y) / distance, midpoint(previous), midpoint(next));
      }
    } else if (moved || Math.hypot(next.x - previous.start.x, next.y - previous.start.y) >= 5) {
      const from = moved ? previous : previous.start;
      moved = true;
      origin = { x: origin.x + next.x - from.x, y: origin.y + next.y - from.y };
      paint();
    }
    pointers.set(event.pointerId, { ...next, start: previous.start });
  });
  viewport.addEventListener('pointerup', event => {
    if (!pointers.delete(event.pointerId)) return;
    if (!moved && settings.pointMode) choose(unproject(local(event)));
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    viewport.addEventListener(type, event => pointers.delete(event.pointerId));
  }
  viewport.addEventListener('wheel', event => {
    if (!base) return;
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? size.height : 1);
    changeZoom(zoom * Math.exp(-delta * .002), local(event));
  }, { passive: false });
  viewport.addEventListener('keydown', event => {
    if (!base || event.target !== viewport) return;
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (cursor && event.key === 'Enter') {
      event.preventDefault();
      choose(cursor);
    }
    if (!direction) return;
    event.preventDefault();
    const [dx, dy] = direction;
    if (cursor) {
      const step = event.shiftKey ? Math.max(1, 36 / scale()) : 1;
      cursor = {
        x: Math.max(0, Math.min(base.width - 1, cursor.x + dx * step)),
        y: Math.max(0, Math.min(base.height - 1, cursor.y + dy * step)),
      };
      const position = project(cursor);
      if (position.x < 12 || position.x > size.width - 12) origin.x += center().x - position.x;
      if (position.y < 12 || position.y > size.height - 12) origin.y += center().y - position.y;
    } else {
      origin.x += dx * 36;
      origin.y += dy * 36;
    }
    paint();
  });
  zoomIn.addEventListener('click', () => changeZoom(zoom * 1.25, center()));
  zoomOut.addEventListener('click', () => changeZoom(zoom / 1.25, center()));
  reset.addEventListener('click', () => { zoom = 1; frame(); });
  const observer = new ResizeObserver(() => {
    size = { width: viewport.clientWidth, height: viewport.clientHeight };
    frame();
  });
  observer.observe(viewport);

  update(options);
  return {
    update,
    focus: () => viewport.focus(),
    destroy() {
      observer.disconnect();
      for (const url of imageUrls.values()) URL.revokeObjectURL(url);
      imageUrls.clear();
      container.replaceChildren();
    },
  };
}
