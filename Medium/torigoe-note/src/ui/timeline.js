import { FEATURE_OPTIONS } from '../core/model.js';
import { button, element } from './elements.js';

const SVG = 'http://www.w3.org/2000/svg';
const featureNames = { pitch: '高さ', interval: '間隔', repetition: '繰り返し' };
const secondsFormatter = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 3 });
const formatSeconds = seconds => secondsFormatter.format(seconds);
const rangeLabel = ({ startSec, endSec }) => `${formatSeconds(startSec)}〜${formatSeconds(endSec)}秒`;

function svgElement(tag, attributes) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

export function createTimeline(clip, {
  offsetSec = 0, durationSec = offsetSec + clip.durationSec, minPitch = 1, maxPitch = 5, onSeek,
} = {}) {
  const timeline = element('div', 'timeline');
  const scale = element('div', 'timeline-scale');
  scale.setAttribute('aria-hidden', 'true');
  const tickStep = Math.max(1, Math.ceil(durationSec / 7));
  const ticks = [0];
  for (let second = tickStep; second <= durationSec - tickStep * 0.75; second += tickStep) ticks.push(second);
  ticks.push(durationSec);
  for (const tick of ticks) {
    const label = element('span', 'timeline-tick', `${formatSeconds(tick)}秒`);
    label.style.left = `${tick * 100 / durationSec}%`;
    scale.append(label);
  }

  const plot = element('div', 'timeline-plot');
  plot.setAttribute('aria-hidden', 'true');
  const graph = svgElement('svg', { viewBox: `0 0 ${durationSec} 76`, preserveAspectRatio: 'none' });
  plot.append(graph);
  graph.append(svgElement('rect', { class: 'timeline-track', x: offsetSec, width: clip.durationSec, height: 76 }));
  for (let level = minPitch; level <= maxPitch; level++) {
    const y = 8 + (maxPitch - level) * 41 / (maxPitch - minPitch);
    graph.append(svgElement('line', { class: 'timeline-grid', x1: offsetSec, x2: offsetSec + clip.durationSec, y1: y, y2: y }));
  }
  for (const [className, intervals, y] of [
    ['timeline-vocal', clip.vocalIntervals, 55],
    ['timeline-phrase', clip.phrases, 66],
  ]) {
    for (const { startSec, endSec } of intervals) {
      graph.append(svgElement('rect', { class: className, x: offsetSec + startSec, y, width: endSec - startSec, height: 5 }));
    }
  }
  for (const { startSec, endSec } of clip.vocalIntervals) {
    const points = clip.pitchPoints.filter(({ timeSec }) => timeSec >= startSec && timeSec <= endSec)
      .map(({ timeSec, level }) => `${offsetSec + timeSec},${8 + (maxPitch - level) * 41 / (maxPitch - minPitch)}`);
    if (points.length === 1) points.push(points[0]);
    if (points.length) graph.append(svgElement('polyline', { class: 'timeline-pitch', points: points.join(' ') }));
  }

  const marker = element('span', 'timeline-marker');
  plot.append(marker);
  const seek = element('input', 'timeline-seek');
  seek.type = 'range';
  seek.min = '0';
  seek.max = String(clip.durationSec);
  seek.step = 'any';
  seek.setAttribute('aria-label', '再生位置（秒）');
  seek.style.width = `${clip.durationSec * 100 / durationSec}%`;
  seek.addEventListener('input', () => onSeek?.(Number(seek.value)));

  const position = element('span', 'timeline-position');
  const legend = element('ul', 'timeline-legend');
  for (const [label, kind] of [['高さ', 'pitch'], ['発声', 'vocal'], ['節', 'phrase']]) {
    legend.append(element('li', kind, label));
  }
  const details = element('details', 'timeline-details');
  const sceneRange = ({ startSec, endSec }) => rangeLabel({ startSec: startSec + offsetSec, endSec: endSec + offsetSec });
  details.append(
    element('summary', '', '発声・節・高さの時刻'),
    element('p', '', `発声　${clip.vocalIntervals.map(sceneRange).join('、')}`),
    element('p', '', `節　${clip.phrases.map(sceneRange).join('、')}`),
    element('p', '', `高さ（1〜5）　${clip.pitchPoints.map(({ timeSec, level }) => `${formatSeconds(offsetSec + timeSec)}秒で${level}`).join('、')}`),
  );
  const features = element('ul', 'clip-features');
  for (const [key, options] of Object.entries(FEATURE_OPTIONS)) {
    const item = element('li');
    item.append(element('span', '', featureNames[key]), element('strong', '', options[clip.features[key]]));
    features.append(item);
  }

  function setPosition(seconds) {
    const time = Math.max(0, Math.min(seconds, onSeek ? clip.durationSec : durationSec));
    marker.style.left = `${time * 100 / durationSec}%`;
    marker.hidden = time === 0;
    seek.value = String(time);
    const value = `${time.toFixed(2)}秒／${formatSeconds(onSeek ? clip.durationSec : durationSec)}秒`;
    seek.setAttribute('aria-valuetext', value);
    if (position.textContent !== value) position.textContent = value;
  }

  timeline.append(features, scale, plot);
  if (onSeek) timeline.append(seek, position);
  timeline.append(legend, details);
  setPosition(0);
  return { timeline, setPosition };
}

export function createClipControls({
  player, clip, title, durationSec, allowLoop = false, onPlay, isTarget = () => true,
}) {
  let position = 0;
  let loop = null;
  let active = false;
  const controls = element('div', 'clip-controls');

  function play(fromStart = false) {
    onPlay?.();
    const startSec = fromStart || position >= clip.durationSec ? 0 : position;
    void player.playClip(clip.clipId, { startSec, loopRange: loop });
  }
  const playButton = button('再生', () => play(), 'button button-primary');
  const stopButton = button('停止', () => player.stop());
  const status = element('span', 'clip-status', '停止中');
  status.setAttribute('role', 'status');

  const { timeline, setPosition } = createTimeline(clip, {
    durationSec,
    onSeek(time) {
      position = time;
      if (active) player.seek(time);
      else {
        if (loop && (time < loop.startSec || time >= loop.endSec)) loop = null;
        syncLoop();
        setPosition(time);
      }
    },
  });

  const phrase = element('select', 'field-control');
  const loopInput = element('input');
  loopInput.type = 'checkbox';
  function syncLoop() {
    loopInput.checked = Boolean(loop);
  }
  function refreshLoop() {
    loop = loopInput.checked ? clip.phrases[Number(phrase.value)] : null;
    if (active) player.setLoop(loop);
    else if (loop) {
      position = loop.startSec;
      setPosition(position);
    }
  }

  const transport = element('div', 'control-row');
  transport.append(playButton, stopButton, status);
  controls.append(transport);
  if (allowLoop) {
    for (const [index, range] of clip.phrases.entries()) {
      const option = element('option', '', `節 ${index + 1}（${rangeLabel(range)}）`);
      option.value = String(index);
      phrase.append(option);
    }
    const phraseLabel = element('label', 'inline-field');
    phraseLabel.append(element('span', '', '節'), phrase);
    const loopLabel = element('label', 'loop-field');
    loopLabel.append(loopInput, document.createTextNode('節をループ'));
    phrase.addEventListener('change', refreshLoop);
    loopInput.addEventListener('change', refreshLoop);
    const loopControls = element('div', 'control-row');
    loopControls.append(phraseLabel, loopLabel);
    controls.append(loopControls);
  }
  controls.append(timeline);

  const dispose = player.subscribe(state => {
    const matching = state.target === clip.clipId && isTarget();
    const nextActive = matching && ['playing', 'loading'].includes(state.status);
    if (matching) position = state.positionSec;
    else if (active) position = 0;
    if (matching || active) {
      loop = matching ? state.loopRange : null;
      syncLoop();
    }
    active = nextActive;
    stopButton.disabled = !active;
    const failed = matching && state.status === 'error';
    const action = failed ? '再試行' : '再生';
    if (playButton.textContent !== action) playButton.textContent = action;
    playButton.disabled = active;
    const message = failed ? `${title}を再生できませんでした。` :
      active ? (state.status === 'loading' ? '読み込み中' : '再生中') : '停止中';
    if (status.textContent !== message) status.textContent = message;
    setPosition(position);
  });

  return { controls, playFromStart: () => play(true), dispose };
}
