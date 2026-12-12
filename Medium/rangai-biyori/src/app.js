import { createRouter } from './router.js';
import { renderQuestions } from './screens/questions.js';
import { renderReader } from './screens/reader.js';
import { renderShelf } from './screens/shelf.js';

const root = document.querySelector('#app');
const navigationError = document.querySelector('#navigation-error');
const links = document.querySelectorAll('[data-route]');
let activeScreen;
let rendered = false;

// Screen modules receive the current route, its history state, and navigation controls.
const screens = {
  shelf: renderShelf,
  reader: renderReader,
  reread: renderReader,
  questions: renderQuestions,
};

function navigate(route, initialState) {
  return router.navigate(route, initialState);
}

function back() {
  router.back();
}

const router = createRouter({
  render(context) {
    activeScreen?.dispose?.();
    navigationError.hidden = true;
    navigationError.textContent = '';
    const { screen } = context.route;
    const title = { shelf: '資料棚', reader: '書き込み', reread: '読み返し', questions: '問いの一覧' };
    document.title = `${title[screen]} | 欄外日和`;
    for (const link of links) {
      if (link.closest('nav') && link.dataset.route === screen) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    activeScreen = screens[screen](root, { ...context, navigate, back });
    if (rendered) root.focus();
    rendered = true;
  },
  beforeLeave(current, nextRoute) {
    return activeScreen?.beforeLeave?.(nextRoute, current.state) ?? true;
  },
  onError(error) {
    console.error('画面の移動に失敗しました。', error);
    navigationError.hidden = false;
    navigationError.textContent = '画面を移動できませんでした。もう一度お試しください。';
  },
});

for (const link of links) {
  link.addEventListener('click', event => {
    event.preventDefault();
    navigate({ screen: link.dataset.route });
  });
}
