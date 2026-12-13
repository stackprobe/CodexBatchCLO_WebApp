import { loadCatalog } from './core/catalog.js';
import { createPlayer } from './core/audio.js';
import { showCatalog } from './screens/catalog.js';
import { showCompare } from './screens/compare.js';
import { showPractice } from './screens/practice.js';
import { showObservations } from './screens/observations.js';
import { showReview } from './screens/review.js';
import { element } from './ui/elements.js';
import { createRouter, routeHash, SCREENS } from './core/router.js';
import { createSession } from './core/session.js';
import { createStore } from './core/store.js';

const main = document.querySelector('main');
const navLinks = [...document.querySelectorAll('.site-nav a')];
const dialog = document.querySelector('#leave-dialog');
const renderers = new Map();

export function registerScreen(screen, render) {
  if (!Object.hasOwn(SCREENS, screen)) throw new Error('画面名が無効です。');
  renderers.set(screen, render);
}

function setNotice(id, text) {
  const notice = document.getElementById(id);
  notice.hidden = !text;
  notice.textContent = text || '';
}

registerScreen('catalog', showCatalog);
registerScreen('compare', showCompare);
registerScreen('practice', showPractice);
registerScreen('observations', showObservations);
registerScreen('review', showReview);

function focusMainHeading() {
  const heading = main.querySelector('h1') ?? main;
  heading.tabIndex = -1;
  heading.focus();
}

function announce(message) {
  document.getElementById('action-status').textContent = message;
}

function confirmLeave() {
  return new Promise(resolve => {
    dialog.returnValue = 'stay';
    dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true });
    dialog.showModal();
  });
}

function mount(catalog) {
  const store = createStore(catalog);
  let disposeScreen;
  let session;

  const router = createRouter({
    getCatalog: () => catalog,
    getData: () => store.getSnapshot().data,
    onRoute: (location, options) => session && updateRoute(location, options),
    confirmLeave,
    onSaveFailure(result) {
      if (!result?.handled) setNotice('save-notice', result?.message || '変更を保存できませんでした。');
    },
  });
  session = createSession({ router, catalog });
  const player = createPlayer(catalog);
  player.subscribe(state => Object.assign(session.state.playback, state));

  function updateRoute({ route, notice }, { changed, refresh, focus = true }) {
    setNotice('route-notice', notice);
    if (!changed && !refresh) return;
    setNotice('save-notice', '');
    announce('');
    disposeScreen?.();
    player.stop();
    for (const link of navLinks) {
      if (link.hash === routeHash({ screen: route.screen })) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    document.title = `${SCREENS[route.screen]}｜鳥声ノート`;
    main.replaceChildren();
    disposeScreen = renderers.get(route.screen)({ main, route, catalog, store, session, router, player, announce });
    main.setAttribute('aria-busy', 'false');
    if (focus) focusMainHeading();
  }

  const storageRetry = document.getElementById('storage-retry');
  storageRetry.addEventListener('click', () => {
    if (store.refresh().writable) {
      focusMainHeading();
      announce('保存領域にアクセスできます。');
    }
  });
  function updateStorageNotice(snapshot) {
    setNotice('storage-notice', snapshot.error ? `${snapshot.error} 記録の更新は現在停止しています。` : '');
    storageRetry.hidden = snapshot.writable;
  }
  updateStorageNotice(store.getSnapshot());
  store.subscribe(updateStorageNotice);

  document.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#/"]');
    if (!link || event.defaultPrevented || event.button !== 0 ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void router.navigate(link.hash);
  });
  updateRoute(router.getCurrent(), { changed: true, focus: false });
}

async function start({ focus = false } = {}) {
  const loading = element('section', 'state-panel');
  const status = element('p', '', '図鑑データを読み込んでいます。');
  status.setAttribute('role', 'status');
  loading.append(element('h1', '', '鳥声ノート'), status);
  main.setAttribute('aria-busy', 'true');
  main.replaceChildren(loading);

  let catalog;
  try {
    catalog = await loadCatalog();
  } catch (error) {
    const panel = element('section', 'state-panel');
    const message = element('p', '', error.message);
    message.setAttribute('role', 'alert');
    const retry = element('button', 'button button-primary', '図鑑データを再読み込み');
    retry.type = 'button';
    retry.addEventListener('click', () => void start({ focus: true }), { once: true });
    panel.append(element('h1', '', '声の図鑑'), message, retry);
    main.replaceChildren(panel);
    main.setAttribute('aria-busy', 'false');
    retry.focus();
    return;
  }
  mount(catalog);
  if (focus) focusMainHeading();
}

document.querySelector('.skip-link').addEventListener('click', event => {
  event.preventDefault();
  main.focus();
});

void start();
