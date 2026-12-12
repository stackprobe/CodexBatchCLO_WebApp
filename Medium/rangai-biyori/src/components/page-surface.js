import { exitPoint, hasInk, inRegion, marginRatio, relativePoint } from '../geometry.js';

function paintStroke(ctx, stroke, left, width, height, color) {
  if (!stroke.points.length) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = stroke.widthRatio * width;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  for (const { x, y } of stroke.points) ctx.lineTo(left + x * width, y * height);
  ctx.stroke();
}

export function paintNotePreview(canvas, note, color = '#284f3d') {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const stroke of note.strokes) paintStroke(ctx, stroke, 0, canvas.width, canvas.height, color);
}

function distanceToSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const fraction = (dx || dy) ? Math.max(0, Math.min(1,
    ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(point.x - start.x - fraction * dx, point.y - start.y - fraction * dy);
}

export function createPageSurface(viewport, { image, width, height }, view, events) {
  const sheet = document.createElement('div');
  sheet.className = 'page-sheet';
  const canvas = document.createElement('canvas');
  canvas.className = 'page-ink';
  canvas.setAttribute('aria-hidden', 'true');
  image.className = 'reader-image';
  image.draggable = false;
  sheet.append(image, canvas);
  viewport.replaceChildren(sheet);

  let mode = 'move';
  let notes = [];
  let selectedId;
  let draft;
  let gesture;
  let imageWidth = 0;
  let sheetHeight = 0;
  const touches = new Map();
  let pinch;

  function marginRect() {
    const rect = sheet.getBoundingClientRect();
    return { left: rect.left + imageWidth, top: rect.top, width: imageWidth * marginRatio, height: sheetHeight };
  }

  function regionPoint(event, region) {
    const rect = region === 'margin' ? marginRect() : image.getBoundingClientRect();
    return relativePoint(event.clientX, event.clientY, rect);
  }

  function paint() {
    const ctx = canvas.getContext('2d');
    if (!imageWidth || !sheetHeight) return;
    const marginWidth = imageWidth * marginRatio;
    ctx.setTransform(canvas.width / (imageWidth + marginWidth), 0, 0, canvas.height / sheetHeight, 0, 0);
    ctx.clearRect(0, 0, imageWidth + marginWidth, sheetHeight);
    function drawNote(note, color, selected) {
      const { marginStart, imageEnd } = note.connector;
      if (marginStart && imageEnd) {
        ctx.strokeStyle = color;
        ctx.lineWidth = (selected ? 2.4 : 1.4) * view.zoom;
        ctx.beginPath();
        ctx.moveTo(imageWidth + marginStart.x * marginWidth, marginStart.y * sheetHeight);
        ctx.lineTo(imageEnd.x * imageWidth, imageEnd.y * sheetHeight);
        ctx.stroke();
      }
      for (const [point, left, width] of [[marginStart, imageWidth, marginWidth], [imageEnd, 0, imageWidth]]) {
        if (!point) continue;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(left + point.x * width, point.y * sheetHeight, (selected ? 5 : 3) * view.zoom, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const stroke of note.strokes) paintStroke(ctx, stroke, imageWidth, marginWidth, sheetHeight, color);
    }
    const selected = notes.find(note => note.id === selectedId);
    for (const note of notes) {
      if (note !== selected) drawNote(note, note.color ?? '#284f3d', false);
    }
    if (selected) drawNote(selected, selected.color ?? '#a44e35', true);
    if (draft) {
      const connector = gesture?.type === 'connect' && gesture.start
        ? { marginStart: gesture.start, imageEnd: gesture.end } : draft.connector;
      drawNote({ ...draft, connector }, '#a44e35', true);
    }
    if (gesture?.type === 'draw') {
      for (const stroke of gesture.strokes) paintStroke(ctx, stroke, imageWidth, marginWidth, sheetHeight, '#a44e35');
    }
  }

  function layout() {
    imageWidth = viewport.clientWidth * view.zoom;
    sheetHeight = imageWidth * height / width;
    const sheetWidth = imageWidth * (1 + marginRatio);
    sheet.style.width = `${sheetWidth}px`;
    sheet.style.height = `${sheetHeight}px`;
    image.style.width = `${imageWidth}px`;
    const scale = Math.min(window.devicePixelRatio || 1, 3072 / Math.max(sheetWidth, sheetHeight));
    canvas.width = Math.max(1, Math.round(sheetWidth * scale));
    canvas.height = Math.max(1, Math.round(sheetHeight * scale));
    paint();
  }

  function zoomTo(value, anchor, destination = anchor) {
    const zoom = Math.max(.55, Math.min(4, value));
    const factor = zoom / view.zoom;
    const rect = viewport.getBoundingClientRect();
    const x = (viewport.scrollLeft + anchor.x - rect.left) * factor;
    const y = (viewport.scrollTop + anchor.y - rect.top) * factor;
    view.zoom = zoom;
    layout();
    viewport.scrollLeft = x - destination.x + rect.left;
    viewport.scrollTop = y - destination.y + rect.top;
    events.onZoom?.(zoom);
  }

  function zoomBy(factor) {
    const rect = viewport.getBoundingClientRect();
    zoomTo(factor === null ? 1 : view.zoom * factor, {
      x: rect.left + viewport.clientWidth / 2, y: rect.top + viewport.clientHeight / 2,
    });
  }

  function selectAt(event) {
    const rect = sheet.getBoundingClientRect();
    const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const project = ({ x, y }, margin) => ({
      x: margin ? imageWidth + x * imageWidth * marginRatio : x * imageWidth, y: y * sheetHeight,
    });
    const hit = [...notes].reverse().find(note => {
      if (distanceToSegment(point, project(note.connector.marginStart, true),
        project(note.connector.imageEnd, false)) <= 12) return true;
      return note.strokes.some(({ points }) => points.some((end, index) =>
        index && distanceToSegment(point, project(points[index - 1], true), project(end, true)) <= 12));
    });
    if (hit) events.onSelect?.(hit.id);
  }

  function sample(event) {
    const point = regionPoint(event, 'margin');
    if (!inRegion(point)) {
      if (gesture.stroke) {
        const points = gesture.stroke.points;
        points.push(exitPoint(points.at(-1), point));
        gesture.stroke = null;
      }
      gesture.outside = point;
      return;
    }
    if (!gesture.stroke) {
      const points = gesture.outside ? [exitPoint(point, gesture.outside), point] : [point];
      gesture.stroke = { points, widthRatio: 2.8 / (imageWidth * marginRatio) };
      gesture.strokes.push(gesture.stroke);
      gesture.outside = null;
    } else {
      gesture.stroke.points.push(point);
    }
  }

  function pinchInfo() {
    const [a, b] = touches.values();
    return {
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    };
  }

  function down(event) {
    if (event.button !== 0 || !sheet.contains(event.target)) return;
    const point = { x: event.clientX, y: event.clientY };
    if (mode === 'move' && event.pointerType === 'touch') {
      if (touches.size >= 2) return;
      touches.set(event.pointerId, point);
      if (touches.size === 2) {
        pinch = pinchInfo();
        gesture = null;
        viewport.setPointerCapture(event.pointerId);
        return;
      }
    }
    if (gesture) return;
    const margin = regionPoint(event, 'margin');
    if (mode === 'draw' && (!draft || !inRegion(margin))) {
      events.onInvalid?.('右側の余白から書き始めてください。');
      return;
    }
    gesture = {
      id: event.pointerId, type: mode, point, moved: false, strokes: [],
      start: inRegion(margin) ? margin : null, end: null,
    };
    if (mode === 'draw') sample(event);
    event.preventDefault();
    viewport.setPointerCapture(event.pointerId);
    paint();
  }

  function move(event) {
    const point = { x: event.clientX, y: event.clientY };
    if (touches.has(event.pointerId)) touches.set(event.pointerId, point);
    if (pinch && touches.size === 2) {
      const next = pinchInfo();
      zoomTo(view.zoom * next.distance / pinch.distance, pinch.center, next.center);
      pinch = next;
      return;
    }
    if (gesture?.id !== event.pointerId) return;
    const dx = gesture.point.x - point.x;
    const dy = gesture.point.y - point.y;
    gesture.moved ||= Math.hypot(dx, dy) >= 4;
    if (gesture.type === 'move') {
      if (gesture.moved) {
        viewport.scrollLeft += dx;
        viewport.scrollTop += dy;
        gesture.point = point;
      }
    } else if (gesture.type === 'draw') {
      const samples = event.getCoalescedEvents?.();
      for (const item of samples?.length ? samples : [event]) sample(item);
      paint();
    } else {
      const end = regionPoint(event, 'image');
      gesture.end = inRegion(end) ? end : null;
      paint();
    }
  }

  function finish(event) {
    const wasTouch = touches.delete(event.pointerId);
    if (pinch && wasTouch) {
      pinch = null;
      const [remaining] = touches.entries();
      if (remaining && event.type === 'pointerup') {
        gesture = { id: remaining[0], type: 'move', point: remaining[1], moved: true };
      }
      return;
    }
    if (gesture?.id !== event.pointerId) return;
    const finished = gesture;
    if (event.type === 'pointerup' && finished.type === 'draw') sample(event);
    gesture = null;
    if (event.type === 'pointerup') {
      if (finished.type === 'move' && !finished.moved) selectAt(event);
      if (finished.type === 'draw') events.onStrokes?.(finished.strokes.filter(hasInk));
      if (finished.type === 'connect') {
        const imageEnd = regionPoint(event, 'image');
        const marginStart = regionPoint(event, 'margin');
        if (finished.start && inRegion(imageEnd)) events.onConnector?.({ marginStart: finished.start, imageEnd });
        else if (!finished.moved && finished.start && inRegion(marginStart)) {
          events.onConnector?.({ ...draft.connector, marginStart });
        } else if (!finished.moved && !finished.start && inRegion(imageEnd) && draft.connector.marginStart) {
          events.onConnector?.({ ...draft.connector, imageEnd });
        } else {
          events.onInvalid?.('余白の始点と画像内の終点を順に指定してください。');
        }
      }
    }
    paint();
  }

  const handlers = { pointerdown: down, pointermove: move, pointerup: finish, pointercancel: finish, lostpointercapture: finish };
  for (const [type, handler] of Object.entries(handlers)) viewport.addEventListener(type, handler);
  const resize = new ResizeObserver(layout);
  resize.observe(viewport);
  layout();
  viewport.scrollTo(view.left ?? 0, view.top ?? 0);

  return {
    update(options) {
      if (options.mode !== mode) {
        gesture = null;
        touches.clear();
        pinch = null;
      }
      ({ mode, notes, selectedId, draft } = options);
      viewport.dataset.mode = mode;
      paint();
    },
    zoomBy,
    revealMargin() {
      if (viewport.scrollLeft + viewport.clientWidth - imageWidth < Math.min(100, imageWidth * marginRatio / 2)) {
        viewport.scrollLeft = imageWidth;
      }
    },
    snapshot() {
      return { left: viewport.scrollLeft, top: viewport.scrollTop };
    },
    focusNote(note) {
      viewport.scrollLeft = imageWidth * note.connector.imageEnd.x - viewport.clientWidth / 2;
      viewport.scrollTop = sheetHeight * note.connector.imageEnd.y - viewport.clientHeight / 2;
    },
    dispose() {
      resize.disconnect();
      for (const [type, handler] of Object.entries(handlers)) viewport.removeEventListener(type, handler);
    },
  };
}
