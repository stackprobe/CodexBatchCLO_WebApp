import { DataError } from './data/db.js';
import { openStore } from './data/store.js';
import { createRouter, parseRoute } from './router.js';
import { element } from './ui/dom.js';
import { mount as mountArchive } from './views/archive.js';
import { mount as mountCompose } from './views/compose.js';
import { mount as mountFragments } from './views/fragments.js';
import { mount as mountMailbox } from './views/mailbox.js';
import { mount as mountQuestions } from './views/questions.js';

const main = document.querySelector('main');
const outlet = document.querySelector('#app-view');
const notice = document.querySelector('#app-notice');
const navigationLinks = document.querySelectorAll('.site-nav [data-screen]');
const screens = {
  questions: mountQuestions,
  fragments: mountFragments,
  compose: mountCompose,
  mailbox: mountMailbox,
  archive: mountArchive,
};
let store;

function showError(message, retry) {
  const panel = element('section', { className: 'panel notice' });
  const description = element('p', { text: message });
  description.setAttribute('role', 'alert');
  const button = element('button', { text: '再試行' });
  button.type = 'button';
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await retry();
    } finally {
      button.disabled = false;
    }
  });
  panel.append(description, button);
  notice.replaceChildren(panel);
}

const router = createRouter({
  async prepare(route, context) {
    const activeStore = context?.store ?? store;
    const container = element('div', { className: 'screen' });
    const view = await screens[route.screen](container, { route, store: activeStore, navigate });
    return { container, view, store: activeStore, route: view?.route };
  },
  commit(next, { route, first }) {
    if (store !== next.store) {
      store?.close();
      store = next.store;
    }
    notice.replaceChildren();
    outlet.replaceChildren(next.container);
    for (const link of navigationLinks) {
      if (link.dataset.screen === route.screen) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    const heading = next.container.querySelector('h1');
    document.title = heading ? `${heading.textContent} | 返事の栞` : '返事の栞';
    (heading ?? main).focus({ preventScroll: first });
  },
  reportError(error, { route, phase, fromHistory }) {
    if (!outlet.querySelector('.screen')) outlet.replaceChildren();
    if (phase === 'save') {
      const message = error instanceof DataError ? error.message : '変更を保存できませんでした。';
      showError(message, () => router.navigate(route, { fromHistory }));
    } else {
      showError('保存内容を読み込めませんでした。', () => retryRead(route, fromHistory));
    }
  },
});

function navigate(route) {
  return router.navigate(route);
}

async function retryRead(route, fromHistory) {
  let newStore;
  try {
    newStore = await openStore();
  } catch (error) {
    showError(error.message, () => retryRead(route, fromHistory));
    return;
  }
  const success = await router.navigate(route, { fromHistory, context: { store: newStore } });
  if (!success) newStore.close();
}

async function start() {
  try {
    store = await openStore();
  } catch (error) {
    outlet.replaceChildren();
    showError(error.message, start);
    return;
  }
  notice.replaceChildren();
  await router.start();
}

document.addEventListener('click', event => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey
      || event.shiftKey || event.altKey) return;
  const link = event.target.closest('a[href]');
  if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
  const href = link.getAttribute('href');
  if (href === '#main-content') {
    event.preventDefault();
    main.focus();
  } else if (href.startsWith('#/') && store) {
    event.preventDefault();
    navigate(parseRoute(href));
  }
});

start();
