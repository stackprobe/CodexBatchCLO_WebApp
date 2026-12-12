import { confirmLeave } from './ui/forms.js';

const home = '#/home';
const entryKey = 'rojiRoutePosition';

export function routeHref({ screen, id }) {
  return `#/${screen}${id == null ? '' : `/${encodeURIComponent(id)}`}`;
}

function parseRoute(hash) {
  const match = /^#\/([a-z]+)(?:\/([^/]+))?$/u.exec(hash);
  if (!match) return null;
  try {
    return { screen: match[1], id: match[2] ? decodeURIComponent(match[2]) : null };
  } catch {
    return null;
  }
}

export function createRouter({ outlet, mount, showError }) {
  const screens = new Map();
  let rendered;
  let edit;
  let active;
  let busy = false;
  let expectedTraversal;
  const resumeContexts = new Map();

  function locationEntry() {
    return { hash: location.hash, position: history.state?.[entryKey] };
  }

  function render(entry, focus = true, navigationContext) {
    const resume = resumeContexts.get(entry.position);
    resumeContexts.delete(entry.position);
    if (!navigationContext && resume?.hash === entry.hash) navigationContext = resume.context;
    rendered = entry;
    active?.abort();
    active = new AbortController();
    edit = null;
    const { signal } = active;
    const route = parseRoute(entry.hash);
    const screen = screens.get(route?.screen);
    mount({
      route, screen: screen && Boolean(route.id) === screen.requiresId ? screen : null, signal, navigationContext,
      setEditor(editor) {
        if (!signal.aborted) edit = editor;
      },
    });
    if (focus) outlet.focus();
  }

  async function allowLeave() {
    if (edit?.isSaving?.() && !await edit.save()) return false;
    if (!edit?.isDirty()) return true;
    const choice = await confirmLeave();
    if (choice === 'save') return edit.save();
    if (choice === 'discard') {
      edit.discard();
      return true;
    }
    return false;
  }

  function traverse(entry) {
    if (locationEntry().position === entry.position) return Promise.resolve();
    return new Promise(resolve => {
      expectedTraversal = { entry, resolve };
      history.go(entry.position - locationEntry().position);
    });
  }

  async function onHistoryChange() {
    const target = locationEntry();
    if (expectedTraversal?.entry.position === target.position && expectedTraversal?.entry.hash === target.hash) {
      const completion = expectedTraversal;
      expectedTraversal = null;
      completion.resolve();
      return;
    }
    if (target.hash === rendered.hash && target.position === rendered.position) return;
    if (busy) return;
    if (!edit?.isDirty() && !edit?.isSaving?.()) {
      if (!Number.isInteger(target.position)) {
        target.position = rendered.position + 1;
        history.replaceState({ [entryKey]: target.position }, '', target.hash || home);
        target.hash = location.hash;
      }
      render(target);
      return;
    }

    busy = true;
    const origin = rendered;
    try {
      if (Number.isInteger(target.position)) {
        await traverse(origin);
        if (await allowLeave()) {
          await traverse(target);
          render(target);
        }
      } else {
        history.replaceState({ [entryKey]: origin.position + 1 }, '', origin.hash);
        rendered = locationEntry();
        if (await allowLeave()) {
          history.replaceState({ [entryKey]: rendered.position }, '', target.hash || home);
          render(locationEntry());
        }
      }
    } catch (error) {
      showError(error);
    } finally {
      busy = false;
    }
  }

  const router = {
    register(name, screen, { requiresId = false } = {}) {
      screens.set(name, { ...screen, requiresId });
    },
    clearResumeContexts() {
      resumeContexts.clear();
    },
    async navigate(route, { reload = false, context, resumeContext } = {}) {
      const hash = routeHref(route);
      if (busy || (!reload && hash === rendered.hash)) return false;
      busy = true;
      try {
        if (resumeContext) {
          if (!edit || edit.isSaving?.()) return false;
          resumeContexts.set(rendered.position, { hash: rendered.hash, context: resumeContext });
        } else if (!await allowLeave()) return false;
        if (hash !== rendered.hash) {
          for (const position of resumeContexts.keys()) {
            if (position > rendered.position) resumeContexts.delete(position);
          }
          history.pushState({ [entryKey]: rendered.position + 1 }, '', hash);
        }
        render(locationEntry(), true, context);
        return true;
      } catch (error) {
        showError(error);
        return false;
      } finally {
        busy = false;
      }
    },
    start() {
      history.replaceState({ [entryKey]: history.state?.[entryKey] ?? 0 }, '', location.hash || home);
      render(locationEntry(), false);
      window.addEventListener('popstate', onHistoryChange);
      window.addEventListener('hashchange', onHistoryChange);
      window.addEventListener('beforeunload', event => {
        if (edit?.isDirty() || edit?.isSaving?.()) {
          event.preventDefault();
          event.returnValue = true;
        }
      });
      document.addEventListener('click', event => {
        const link = event.target.closest('a[href^="#/"]');
        if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey ||
          event.ctrlKey || event.shiftKey || event.altKey || link.target) return;
        const route = parseRoute(link.hash);
        if (route) {
          event.preventDefault();
          void router.navigate(route);
        }
      });
    },
  };
  return router;
}
