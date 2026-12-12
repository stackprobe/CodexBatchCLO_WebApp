export const SCREENS = Object.freeze({
  questions: '問い帳',
  fragments: 'かけら棚',
  compose: '便箋',
  mailbox: '郵便箱',
  archive: '往復書簡',
});

const defaultRoute = () => ({ screen: 'mailbox' });

export function parseRoute(hash) {
  const question = /^#\/compose\?question=([^/]+)$/.exec(hash);
  if (question) {
    try {
      return { screen: 'compose', questionId: decodeURIComponent(question[1]) };
    } catch {
      return { screen: 'compose' };
    }
  }
  const match = /^#\/([a-z]+)(?:\/([^/]+))?$/.exec(hash);
  if (!match || !Object.hasOwn(SCREENS, match[1])) return defaultRoute();
  const [, screen, encodedId] = match;
  if (!encodedId) return { screen };
  try {
    return { screen, id: decodeURIComponent(encodedId) };
  } catch {
    return { screen };
  }
}

export function routeHash({ screen, id, questionId }) {
  if (!Object.hasOwn(SCREENS, screen)) throw new TypeError('画面識別子が無効です。');
  if (screen === 'compose' && !id && questionId) {
    return `#/compose?question=${encodeURIComponent(questionId)}`;
  }
  return `#/${screen}${id ? `/${encodeURIComponent(id)}` : ''}`;
}

export function letterRoute(letter) {
  return { screen: letter.status === 'replied' ? 'archive' : 'mailbox', id: letter.id };
}

export function createRouter({ prepare, commit, reportError }) {
  const positionKey = 'shioriPosition';
  let current = null;
  let queue = Promise.resolve();
  let latestRequest = 0;
  let pendingRequest;

  function request(route, { fromHistory = false, context } = {}) {
    let hash = routeHash(route);
    if (!context && pendingRequest?.hash === hash && !pendingRequest.context
        && pendingRequest.fromHistory === fromHistory) {
      return pendingRequest.run;
    }
    const requestNumber = ++latestRequest;
    const run = queue.then(async () => {
      if (requestNumber !== latestRequest) return false;
      if (current?.hash === hash && !context) {
        if (location.hash !== hash) {
          history.replaceState({ ...history.state, [positionKey]: current.position }, '', hash);
        }
        return true;
      }

      let next;
      let phase = 'save';
      try {
        await current?.view?.flush?.();
        if (requestNumber !== latestRequest) return false;
        phase = 'load';
        next = await prepare(route, context);
        phase = 'save';
        if (current?.view?.hasPendingChanges?.()) await current.view.flush?.();
        if (requestNumber !== latestRequest) {
          next.view?.dispose?.();
          return false;
        }
      } catch (error) {
        next?.view?.dispose?.();
        if (requestNumber === latestRequest) {
          if (current && location.hash !== current.hash) {
            const position = history.state?.[positionKey];
            if (fromHistory && Number.isInteger(position) && position !== current.position) {
              history.go(current.position - position);
            } else {
              history.replaceState({ ...history.state, [positionKey]: current.position }, '', current.hash);
            }
          }
          reportError(error, { route, phase, fromHistory: fromHistory && !current });
        }
        return false;
      }

      if (next.route) {
        route = next.route;
        hash = routeHash(route);
      }
      const first = !current;
      current?.view?.dispose?.();
      let position = history.state?.[positionKey];
      if (!fromHistory && !first && location.hash !== hash) {
        position = current.position + 1;
        history.pushState({ [positionKey]: position }, '', hash);
      } else if (location.hash !== hash || !Number.isInteger(position)) {
        position = Number.isInteger(position) ? position : (current?.position ?? -1) + 1;
        history.replaceState({ ...history.state, [positionKey]: position }, '', hash);
      }
      current = { hash, view: next.view, position };
      commit(next, { route, first });
      return true;
    });
    pendingRequest = { hash, fromHistory, context, run };
    const clearRequest = () => {
      if (pendingRequest?.run === run) pendingRequest = null;
    };
    queue = run.then(clearRequest, clearRequest);
    return run;
  }

  function start() {
    window.addEventListener('hashchange', () => request(parseRoute(location.hash), { fromHistory: true }));
    window.addEventListener('beforeunload', event => {
      if (current?.view?.hasPendingChanges?.()) {
        event.preventDefault();
        event.returnValue = true;
      }
    });
    return request(parseRoute(location.hash), { fromHistory: true });
  }

  return { start, navigate: request };
}
