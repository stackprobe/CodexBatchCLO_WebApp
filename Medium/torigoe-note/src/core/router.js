import { isId, isUuid, parsePairKey } from './model.js';

export const SCREENS = Object.freeze({
  catalog: '声の図鑑',
  compare: '聞き比べ',
  practice: '耳の練習',
  observations: '観察ノート',
  review: '今日の復習',
});

const HISTORY_POSITION = 'torigoeNotePosition';
const defaultRoute = () => ({ screen: 'catalog' });
const owns = (object, key) => Object.hasOwn(object, key);

export function routeHash(route) {
  const base = `#/${route.screen}`;
  if (route.screen === 'catalog' && route.birdId) return `${base}/${encodeURIComponent(route.birdId)}`;
  if (route.screen === 'observations' && route.observationId) {
    return `${base}/${encodeURIComponent(route.observationId)}`;
  }
  if (route.screen === 'practice' && route.pairKey) return `${base}/retry/${encodeURIComponent(route.pairKey)}`;
  return base;
}

export function resolveRoute(hash, { getCatalog, getData }) {
  if (hash === '' || hash === '#' || hash === '#/') return { route: defaultRoute(), notice: '' };
  const parts = hash.startsWith('#/') ? hash.slice(2).split('/') : [];
  const [screen, ...segments] = parts;
  if (!owns(SCREENS, screen)) {
    return { route: defaultRoute(), notice: '指定された画面が見つからないため、声の図鑑を開きました。' };
  }
  const parent = { route: { screen }, notice: '' };
  if (segments.length === 0) return parent;

  let detail;
  try {
    detail = decodeURIComponent(segments.at(-1));
  } catch {
    detail = '';
  }
  const catalog = getCatalog();
  if (screen === 'catalog' && segments.length === 1 && isId(detail) && catalog?.getBird(detail)) {
    return { route: { screen, birdId: detail }, notice: '' };
  }
  if (screen === 'observations' && segments.length === 1 &&
      (detail === 'new' || (isUuid(detail) && getData()?.observations.some(item => item.observationId === detail)))) {
    return { route: { screen, observationId: detail }, notice: '' };
  }
  if (screen === 'practice' && segments.length === 2 && segments[0] === 'retry') {
    const clipIds = parsePairKey(detail);
    if (clipIds && catalog) {
      if (clipIds.some(id => !catalog.getClip(id))) {
        return { ...parent, notice: '音声例なし。再挑戦に必要な音声例が見つからないため、耳の練習を開きました。' };
      }
      if (catalog.getPromptsForPair(detail).length) return { route: { screen, pairKey: detail }, notice: '' };
      return { ...parent, notice: 'この組み合わせの再挑戦用の問題が見つからないため、耳の練習を開きました。' };
    }
  }
  return { ...parent, notice: `指定された詳細が見つからないため、「${SCREENS[screen]}」を開きました。` };
}

export function createRouter({
  browser = window, getCatalog, getData, onRoute, confirmLeave, onSaveFailure,
}) {
  const { history, location } = browser;
  const dependencies = { getCatalog, getData };
  let position = Number.isInteger(history.state?.[HISTORY_POSITION]) ? history.state[HISTORY_POSITION] : 0;
  let current;
  let guard;
  let beforeUnloadRegistered = false;
  let navigationPending = false;
  let traversal;

  const beforeUnload = event => {
    event.preventDefault();
    event.returnValue = '';
  };

  function syncBeforeUnload() {
    const dirty = Boolean(guard?.isDirty());
    if (dirty === beforeUnloadRegistered) return;
    beforeUnloadRegistered = dirty;
    if (dirty) browser.addEventListener('beforeunload', beforeUnload);
    else browser.removeEventListener('beforeunload', beforeUnload);
  }

  function registerLeaveGuard(nextGuard) {
    guard = nextGuard;
    syncBeforeUnload();
    return () => {
      if (guard !== nextGuard) return;
      guard = undefined;
      syncBeforeUnload();
    };
  }

  async function allowLeave() {
    const activeGuard = guard;
    if (!activeGuard?.isDirty()) return true;
    const action = await confirmLeave();
    if (action === 'discard') {
      await activeGuard.discard();
      syncBeforeUnload();
      return true;
    }
    if (action !== 'save') return false;
    let result;
    try {
      result = await activeGuard.save();
    } catch {
      result = { ok: false, message: '変更を保存できませんでした。もう一度お試しください。' };
    }
    if (result !== true && result?.ok !== true) {
      onSaveFailure?.(result);
      return false;
    }
    syncBeforeUnload();
    return true;
  }

  function writeEntry(method, hash, index) {
    history[method]({ ...history.state, [HISTORY_POSITION]: index }, '', hash);
  }

  function render(resolution, index, beforeRender) {
    const hash = routeHash(resolution.route);
    const changed = !current || current.hash !== hash;
    if (changed) registerLeaveGuard(undefined);
    position = index;
    current = Object.freeze({ route: Object.freeze(resolution.route), notice: resolution.notice, hash });
    beforeRender?.();
    onRoute(current, { changed, refresh: Boolean(beforeRender) });
  }

  function applyLocation(index) {
    const resolution = resolveRoute(location.hash, dependencies);
    writeEntry('replaceState', routeHash(resolution.route), index);
    render(resolution, index);
  }

  async function navigate(route, { beforeRender } = {}) {
    if (navigationPending || traversal) return false;
    const requestedHash = typeof route === 'string' ? route : routeHash(route);
    const firstResolution = resolveRoute(requestedHash, dependencies);
    const needsLeave = routeHash(firstResolution.route) !== current.hash || Boolean(beforeRender);
    navigationPending = true;
    try {
      if (needsLeave && !(await allowLeave())) return false;
      const resolution = resolveRoute(requestedHash, dependencies);
      const hash = routeHash(resolution.route);
      const index = hash !== current.hash ? position + 1 : position;
      if (index !== position) writeEntry('pushState', hash, index);
      render(resolution, index, beforeRender);
      return true;
    } finally {
      navigationPending = false;
    }
  }

  // A saved creation keeps its mounted editor while acquiring a permanent URL.
  function replaceObservationCreation(observationId) {
    if (current.route.screen !== 'observations' || current.route.observationId !== 'new') return;
    const route = Object.freeze({ screen: 'observations', observationId });
    const hash = routeHash(route);
    writeEntry('replaceState', hash, position);
    current = Object.freeze({ route, notice: '', hash });
    onRoute(current, { changed: false, refresh: false });
  }

  async function resumeTraversal(pending) {
    try {
      if (await allowLeave()) {
        traversal = { ...pending, phase: 'replay' };
        history.go(pending.delta);
      } else {
        traversal = undefined;
      }
    } catch {
      traversal = undefined;
    }
  }

  function onHistoryChange() {
    const markedPosition = history.state?.[HISTORY_POSITION];
    const atCurrent = markedPosition === position && location.hash === current.hash;

    if (traversal?.phase === 'replay' && markedPosition === traversal.target) {
      const { target } = traversal;
      traversal = undefined;
      applyLocation(target);
      return;
    }
    if (atCurrent) {
      if (traversal) traversal.restoringFrom = undefined;
      if (traversal?.phase === 'restore') {
        traversal.phase = 'confirm';
        void resumeTraversal(traversal);
      } else if (traversal?.phase === 'restore-only') {
        traversal = undefined;
      }
      return;
    }

    const target = Number.isInteger(markedPosition) && markedPosition !== position ? markedPosition : position + 1;
    if (!traversal && !navigationPending && !guard?.isDirty()) {
      applyLocation(target);
      return;
    }

    const delta = target - position;
    if (target !== markedPosition) writeEntry('replaceState', location.hash, target);
    if (traversal?.restoringFrom === target) return;
    if (!traversal) {
      traversal = { phase: navigationPending ? 'restore-only' : 'restore', delta, target };
    }
    traversal.restoringFrom = target;
    history.go(-delta);
  }

  applyLocation(position);
  browser.addEventListener('popstate', onHistoryChange);
  browser.addEventListener('hashchange', onHistoryChange);

  return {
    navigate,
    replaceObservationCreation,
    getCurrent: () => current,
    registerLeaveGuard,
    syncBeforeUnload,
    dispose() {
      registerLeaveGuard(undefined);
      browser.removeEventListener('popstate', onHistoryChange);
      browser.removeEventListener('hashchange', onHistoryChange);
    },
  };
}
