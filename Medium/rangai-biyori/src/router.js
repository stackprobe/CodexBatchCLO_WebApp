import { createId } from './model.js';

const screens = new Set(['shelf', 'reader', 'reread', 'questions']);
const routeFields = ['documentId', 'pageId', 'layerId', 'noteId'];
const historyOwner = 'rangai-biyori';

function normalizedRoute(route) {
  if (!screens.has(route?.screen)) return { screen: 'shelf' };
  const normalized = { screen: route.screen };
  for (const field of routeFields) {
    if (typeof route[field] === 'string' && route[field]) normalized[field] = route[field];
  }
  return normalized;
}

function routeHash(route) {
  const parts = new URLSearchParams(route);
  parts.delete('screen');
  return `#${route.screen}${parts.size ? `?${parts}` : ''}`;
}

function routeFromHash(hash) {
  const [screen, query] = hash.slice(1).split('?', 2);
  const fields = Object.fromEntries(new URLSearchParams(query));
  if ((screen === 'reader' || screen === 'reread') && !fields.documentId) return { screen: 'shelf' };
  return normalizedRoute({ ...fields, screen });
}

export function createRouter({ render, beforeLeave = () => true, onError = () => {} }) {
  const previous = history.state?.owner === historyOwner ? history.state : null;
  const session = previous?.session ?? createId();
  const states = new Map();
  let current = {
    owner: historyOwner, session, key: createId(), position: previous?.position ?? 0, route: routeFromHash(location.hash),
  };
  let browserEntry = current;
  let restoring = false;
  let checkingHistory = false;
  let historyDecision;
  let pending = Promise.resolve();

  function schedule(work) {
    const operation = pending.then(work);
    pending = operation.catch(onError);
    return pending;
  }

  function context(entry) {
    if (!states.has(entry.key)) states.set(entry.key, {});
    return { route: entry.route, key: entry.key, state: states.get(entry.key) };
  }

  function show(entry) {
    current = entry;
    render(context(entry));
  }

  async function canLeave(route) {
    try {
      return await beforeLeave(context(current), route);
    } catch (error) {
      onError(error);
      return false;
    }
  }

  window.addEventListener('popstate', event => {
    const entry = event.state?.owner === historyOwner && event.state.session === session ? event.state : null;
    browserEntry = entry;
    if (restoring) {
      if (entry?.key === current.key) restoring = false;
      return;
    }
    if (checkingHistory) return;
    checkingHistory = true;
    schedule(async () => {
      try {
        if (browserEntry?.key === current.key) return;
        const allowed = historyDecision ?? await canLeave(browserEntry?.route ?? { screen: 'shelf' });
        // The browser may traverse again while the draft dialog is open.
        const target = browserEntry;
        if (target?.key === current.key) return;
        if (!allowed) {
          if (target && target.position !== current.position) {
            restoring = true;
            history.go(current.position - target.position);
          } else {
            history.replaceState(current, '', routeHash(current.route));
            browserEntry = current;
          }
          return;
        }
        if (target) {
          show(target);
        } else {
          const route = { screen: 'shelf' };
          const next = { ...current, key: createId(), route };
          history.replaceState(next, '', routeHash(route));
          browserEntry = next;
          show(next);
        }
      } finally {
        checkingHistory = false;
        historyDecision = undefined;
      }
    });
  });

  history.replaceState(current, '', routeHash(current.route));
  show(current);

  return {
    navigate(route, initialState) {
      return schedule(async () => {
        const nextRoute = normalizedRoute(route);
        if (restoring || browserEntry?.key !== current.key ||
          (!initialState && routeHash(nextRoute) === routeHash(current.route))) return;
        const allowed = await canLeave(nextRoute);
        if (browserEntry?.key !== current.key) {
          historyDecision = allowed;
          return;
        }
        if (!allowed) return;
        const next = { ...current, key: createId(), position: current.position + 1, route: nextRoute };
        history.pushState(next, '', routeHash(nextRoute));
        if (initialState) states.set(next.key, initialState);
        browserEntry = next;
        show(next);
      });
    },
    back() {
      if (browserEntry?.key !== current.key) return;
      if (current.position > 0) {
        history.back();
      } else if (current.route.screen !== 'shelf') {
        const leaving = current;
        schedule(async () => {
          const route = { screen: 'shelf' };
          if (current !== leaving || !await canLeave(route) || browserEntry?.key !== leaving.key) return;
          const next = { ...leaving, key: createId(), route };
          history.replaceState(next, '', routeHash(route));
          browserEntry = next;
          show(next);
        });
      }
    },
  };
}
