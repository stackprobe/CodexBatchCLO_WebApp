const mainSections = new Set(["catalog", "compare", "quiz", "journal"]);

export function parseRoute(hash) {
  const section = hash.slice(2);
  if (hash.startsWith("#/") && mainSections.has(section)) {
    return { section, view: section, hash };
  }

  if (hash === "#/journal/new") {
    return { section: "journal", view: "journal-new", hash };
  }

  const match = /^#\/journal\/([^/]+)(\/edit)?$/.exec(hash);
  if (match) {
    try {
      const observationId = decodeURIComponent(match[1]);
      if (observationId && !observationId.includes("/")) {
        return {
          section: "journal",
          view: match[2] ? "journal-edit" : "journal-detail",
          observationId,
          hash,
        };
      }
    } catch {
      // An invalid URL falls back to the catalog.
    }
  }

  return { section: "catalog", view: "catalog", hash: "#/catalog" };
}

export function createRouter(container, { mount, onRouteChange, stopAudio }) {
  const initialState = history.state?.birdNotebook;
  const instanceId = globalThis.crypto?.randomUUID?.() ?? String(Math.random());
  const sessionId = initialState?.sessionId ?? instanceId;
  const contexts = new Map();
  let nextId = 0;
  let active;
  let lifecycle;
  let restoring = false;

  function createEntry(index) {
    return { sessionId, id: `${instanceId}:${nextId++}`, index };
  }

  function writeEntry(method, entry, hash) {
    history[method]({ birdNotebook: entry }, "", hash);
  }

  function show(entry, route) {
    stopAudio();
    lifecycle?.dispose?.();
    active = { entry, route };
    onRouteChange(route);
    if (!contexts.has(entry.id)) contexts.set(entry.id, {});
    lifecycle = mount(container, route, contexts.get(entry.id));
  }

  function canLeave() {
    return lifecycle?.canLeave?.() !== false;
  }

  function readLocation() {
    const entry = history.state?.birdNotebook;
    const knownEntry = entry?.sessionId === sessionId;
    const route = parseRoute(location.hash);
    if (knownEntry && active.entry.id === entry.id && active.route.hash === location.hash) {
      restoring = false;
      return;
    }
    if (restoring) return;

    const target = knownEntry ? entry : createEntry(active.entry.index + 1);
    if (!canLeave()) {
      const delta = active.entry.index - target.index;
      if (delta) {
        restoring = true;
        history.go(delta);
      } else {
        writeEntry("replaceState", active.entry, active.route.hash);
      }
      return;
    }
    if (!knownEntry || route.hash !== location.hash) {
      writeEntry("replaceState", target, route.hash);
    }
    show(target, route);
  }

  function navigate(hash, context) {
    const route = parseRoute(hash);
    if (active.route.hash === route.hash && context === undefined) return true;
    if (!canLeave()) return false;

    const entry = createEntry(active.entry.index + 1);
    if (context !== undefined) contexts.set(entry.id, context);
    writeEntry("pushState", entry, route.hash);
    show(entry, route);
    return true;
  }

  const initialEntry = createEntry(initialState?.index ?? 0);
  const initialRoute = parseRoute(location.hash);
  writeEntry("replaceState", initialEntry, initialRoute.hash);
  show(initialEntry, initialRoute);
  window.addEventListener("popstate", readLocation);
  window.addEventListener("hashchange", readLocation);
  return { navigate };
}
