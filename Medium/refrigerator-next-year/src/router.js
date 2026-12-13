export function readRoute(hash = location.hash) {
  const path = hash.replace(/^#/, '') || '/';
  if (path === '/') return { name: 'home' };
  if (path === '/inventory') return { name: 'inventory' };
  if (path === '/inventory/new') return { name: 'inventoryNew' };
  if (path === '/history') return { name: 'history' };

  const edit = /^\/inventory\/([^/]+)\/edit$/.exec(path);
  const session = /^\/sessions\/([^/]+)\/(cards|choices|confirm|meal)$/.exec(path);
  const history = /^\/history\/([^/]+)$/.exec(path);
  const match = edit || session || history;
  if (match) {
    try {
      const id = decodeURIComponent(match[1]);
      return { name: edit ? 'inventoryEdit' : session ? session[2] : 'historyDetail', id };
    } catch {
      return { name: 'notFound' };
    }
  }
  return { name: 'notFound' };
}

export function navigate(route, { replace = false } = {}) {
  const hash = route.startsWith('#') ? route : '#' + route;
  if (location.hash === hash) return;
  if (replace) location.replace(hash);
  else location.hash = hash;
}
