import { openRepository } from './data/repository.js';
import { createRouter, routeHref } from './router.js';
import { homeScreen } from './screens/home.js';
import { planScreen } from './screens/plan.js';
import { mapScreen } from './screens/map.js';
import { companionsScreen } from './screens/companions.js';
import { compareScreen } from './screens/compare.js';
import { walkScreen } from './screens/walk.js';
import { reviewScreen } from './screens/review.js';
import { element } from './ui/forms.js';

const appName = '路地の調光室';
const main = document.querySelector('#main-content');
const status = document.querySelector('#storage-status');
let repository;
try {
  repository = await openRepository();
} catch {
  // 保存先を開けない場合もホームを表示する。
}

function setStorageStatus(available) {
  status.textContent = available ? 'この端末に保存' : 'ブラウザ保存を利用できません';
  status.classList.toggle('storage-error', !available);
}

function showError(message) {
  main.prepend(element('p', { className: 'message message-error', role: 'alert' }, message));
}

function mount({ route, screen, signal, setEditor, navigationContext }) {
  main.replaceChildren();
  document.title = appName;
  if (!screen) {
    main.append(
      element('h1', {}, '画面が見つかりません'),
      element('a', { href: '#/home', className: 'button button-outline' }, 'ホームへ戻る'),
    );
    return;
  }
  const outlet = element('div', { className: 'screen' });
  const heading = element('h1', { className: 'page-heading', hidden: '' });
  const back = element('a', { className: 'back-link', href: '#/home' }, '← ホームへ戻る');
  if (route.screen !== 'home') {
    main.append(back, heading);
  }
  main.append(outlet);
  if (!repository) {
    showError('このブラウザでは保存データを開けません。保存の設定を確認してからページを再読み込みしてください。');
    if (route.screen !== 'home') return;
  }
  const setTitle = title => {
    if (signal.aborted) return;
    heading.textContent = title;
    heading.hidden = false;
    document.title = `${title} | ${appName}`;
  };
  let backContext;
  back.addEventListener('click', event => {
    if (!backContext || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void router.navigate(backContext.destination, { context: backContext.context });
  });
  const setBackRoute = (destination, label, context) => {
    if (signal.aborted) return;
    back.href = routeHref(destination);
    back.textContent = `← ${label}`;
    backContext = context ? { destination, context } : null;
  };
  Promise.resolve().then(() => {
    if (signal.aborted) return;
    return screen.mount({ outlet, repository, route, router, signal, setEditor, setTitle, setBackRoute,
      setStorageStatus, navigationContext });
  }).catch(() => {
    if (signal.aborted) return;
    showError('保存済みの内容を読み込めませんでした。ページを再読み込みしてお試しください。');
    setStorageStatus(false);
  });
}

main.removeAttribute('aria-busy');
setStorageStatus(Boolean(repository));
document.querySelector('.skip-link').addEventListener('click', event => {
  event.preventDefault();
  main.focus();
});

const router = createRouter({
  outlet: main,
  mount,
  showError: () => showError('画面を移動できませんでした。もう一度お試しください。'),
});
router.register('home', homeScreen);
router.register('plan', planScreen, { requiresId: true });
router.register('map', mapScreen, { requiresId: true });
router.register('mapset', mapScreen, { requiresId: true });
router.register('companions', companionsScreen, { requiresId: true });
router.register('compare', compareScreen, { requiresId: true });
router.register('walk', walkScreen, { requiresId: true });
router.register('review', reviewScreen, { requiresId: true });
router.start();
