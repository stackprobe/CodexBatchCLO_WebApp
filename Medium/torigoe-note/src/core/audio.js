export const SCENE_TARGET = Symbol('scene');

export function createPlayer(catalog, {
  createAudio = () => new Audio(),
  createContext = () => new AudioContext(),
  fetcher = globalThis.fetch,
  requestFrame = callback => requestAnimationFrame(callback),
  cancelFrame = id => cancelAnimationFrame(id),
} = {}) {
  const listeners = new Set();
  const buffers = new Map();
  let context;
  let active;
  let state = Object.freeze({ status: 'stopped', target: null, positionSec: 0, loopRange: null });

  function publish(update) {
    state = Object.freeze({ ...state, ...update });
    for (const listener of listeners) listener(state);
  }

  function release() {
    const previous = active;
    active = undefined;
    if (!previous) return;
    cancelFrame(previous.frame);
    if (previous.gains) {
      for (const { node, gain } of previous.gains.values()) {
        gain.disconnect();
        node.stop();
        node.disconnect();
      }
      return;
    }
    previous.media.pause();
    previous.media.removeAttribute('src');
    previous.media.load();
  }

  function stop() {
    release();
    publish({ status: 'stopped', target: null, positionSec: 0, loopRange: null });
  }

  function seek(timeSec) {
    if (!active?.media || !Number.isFinite(timeSec)) return;
    const range = state.loopRange;
    if (range && (timeSec < range.startSec || timeSec >= range.endSec)) {
      publish({ loopRange: null });
    }
    const positionSec = Math.max(0, Math.min(timeSec, active.clip.durationSec));
    active.media.currentTime = positionSec;
    publish({ positionSec });
  }

  function setLoop(range) {
    if (!active?.media) return;
    publish({ loopRange: range });
    if (range) seek(range.startSec);
  }

  async function playClip(clipId, { startSec = 0, loopRange = null } = {}) {
    const clip = catalog.getClip(clipId);
    const url = catalog.getAudioUrl(clipId);
    release();
    if (!clip || !url) {
      publish({ status: 'error', target: clipId, positionSec: 0, loopRange: null });
      return false;
    }

    const media = createAudio();
    const request = { media, clip, frame: 0 };
    active = request;
    const isCurrent = () => active === request;
    function fail() {
      if (!isCurrent()) return;
      release();
      publish({ status: 'error', loopRange: null });
    }
    function update() {
      if (!isCurrent() || state.status !== 'playing') return;
      const range = state.loopRange;
      if (range && media.currentTime >= range.endSec) media.currentTime = range.startSec;
      const positionSec = Math.min(media.currentTime, clip.durationSec);
      if (positionSec !== state.positionSec) publish({ positionSec });
    }
    function frame() {
      update();
      if (isCurrent()) request.frame = requestFrame(frame);
    }

    const positionSec = loopRange?.startSec ?? Math.max(0, Math.min(startSec, clip.durationSec));
    publish({ status: 'loading', target: clipId, positionSec, loopRange });
    media.addEventListener('error', fail);
    media.addEventListener('timeupdate', update);
    media.addEventListener('ended', () => {
      if (!isCurrent()) return;
      const range = state.loopRange;
      if (!range) {
        stop();
        return;
      }
      media.currentTime = range.startSec;
      media.play().catch(fail);
    });
    try {
      media.preload = 'auto';
      media.src = url;
      if (positionSec) media.currentTime = positionSec;
      await media.play();
      if (!isCurrent()) {
        media.pause();
        return false;
      }
      publish({ status: 'playing' });
      request.frame = requestFrame(frame);
      return true;
    } catch {
      fail();
      return false;
    }
  }

  function loadBuffer(clipId) {
    if (!buffers.has(clipId)) {
      const pending = (async () => {
        const url = catalog.getAudioUrl(clipId);
        if (!url) throw new Error();
        const response = await fetcher(url);
        if (!response.ok) throw new Error();
        const buffer = await context.decodeAudioData(await response.arrayBuffer());
        if (!buffer.duration) throw new Error();
        return buffer;
      })().catch(cause => {
        buffers.delete(clipId);
        throw cause;
      });
      buffers.set(clipId, pending);
    }
    return buffers.get(clipId);
  }

  async function prepareScene(sources) {
    context ??= createContext();
    return Promise.all(sources.map(({ clipId }) => loadBuffer(clipId)));
  }

  async function playScene(sources, { startSec = 0, mutedClipIds = [] } = {}) {
    release();
    const request = { gains: new Map(), frame: 0, muted: new Set(mutedClipIds) };
    active = request;
    publish({ status: 'loading', target: SCENE_TARGET, positionSec: 0, loopRange: null });
    try {
      context ??= createContext();
      // Request audio output in the same user gesture that started playback.
      const [decoded] = await Promise.all([prepareScene(sources), context.resume()]);
      if (active !== request) return false;

      const duration = Math.max(...sources.map(({ clipId, offsetSec }) =>
        offsetSec + catalog.getClip(clipId).durationSec));
      const start = Math.max(0, Math.min(startSec, duration));
      if (start === duration) {
        stop();
        return true;
      }
      const origin = context.currentTime + 0.03;
      for (const [index, { clipId, offsetSec }] of sources.entries()) {
        const buffer = decoded[index];
        const position = Math.max(0, start - offsetSec);
        const length = Math.min(buffer.duration, catalog.getClip(clipId).durationSec) - position;
        if (length <= 0) continue;
        const node = context.createBufferSource();
        const gain = context.createGain();
        node.buffer = buffer;
        gain.gain.value = request.muted.has(clipId) ? 0 : 1;
        node.connect(gain);
        node.start(origin + Math.max(0, offsetSec - start), position, length);
        request.gains.set(clipId, { node, gain });
        gain.connect(context.destination);
      }

      function frame() {
        if (active !== request) return;
        const positionSec = start + Math.max(0, context.currentTime - origin);
        if (positionSec >= duration) {
          stop();
          return;
        }
        publish({ positionSec });
        if (active === request) request.frame = requestFrame(frame);
      }
      publish({ status: 'playing', positionSec: start });
      if (active === request) request.frame = requestFrame(frame);
      return true;
    } catch {
      if (active === request) {
        release();
        publish({ status: 'error' });
      }
      return false;
    }
  }

  function setMuted(clipId, muted) {
    if (!active?.gains) return;
    if (muted) active.muted.add(clipId);
    else active.muted.delete(clipId);
    const track = active.gains.get(clipId);
    if (track) track.gain.gain.value = muted ? 0 : 1;
  }

  return {
    playClip, prepareScene, playScene, setMuted, stop, seek, setLoop,
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
  };
}
