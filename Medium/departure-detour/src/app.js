import { PLAN_STATUS } from './model.js';
import { createStore } from './store.js';
import { createConfirmation, element, singleFlight } from './ui.js';
import * as timetable from './views/timetable.js';
import * as places from './views/places.js';
import * as plans from './views/plans.js';
import * as day from './views/day.js';
import * as review from './views/review.js';

const SCREENS = {
  timetable: { title: '発車時刻表' },
  places: { title: '立ち寄り先' },
  plans: { title: '計画' },
  day: { title: '当日モード' },
  review: { title: '振り返り' },
};

export function createApp({ views = {}, store = createStore(), now = Date.now } = {}) {
  const navigation = document.querySelector('#navigation');
  const container = document.querySelector('#screen');
  const notice = document.querySelector('#storage-notice');
  const message = document.querySelector('#storage-message');
  const reload = document.querySelector('#reload');
  const reset = document.querySelector('#reset');
  const confirm = createConfirmation(document.querySelector('#confirmation'));
  const buttons = new Map();
  let screenId;
  let heading;
  let cleanup;
  let isDirty = () => false;
  let navigating = false;

  function showStorageIssue(snapshot, issue) {
    const hasActive = snapshot.data.plans.some(({ status }) => status === PLAN_STATUS.active);
    const badge = buttons.get('day').querySelector('.active-indicator');
    badge.hidden = !hasActive;
    const nextMessage = issue?.message ?? '';
    notice.hidden = !issue;
    if (message.textContent !== nextMessage) message.textContent = nextMessage;
    reset.hidden = !['corrupt', 'version'].includes(issue?.code);
  }

  function mount(next, params, moveFocus) {
    cleanup?.();
    cleanup = undefined;
    isDirty = () => false;
    screenId = next;
    for (const [id, button] of buttons) {
      if (id === next) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    heading = element('h1', {
      className: 'page-heading', text: SCREENS[next].title, attributes: { tabindex: '-1' },
    });
    const viewContainer = element('div');
    container.replaceChildren(heading, viewContainer);
    const context = {
      store, params, navigate, confirm, now,
      setDirty(check) {
        isDirty = typeof check === 'function' ? check : () => Boolean(check);
      },
    };
    const view = views[next] ?? { timetable, places, plans, day, review }[next];
    cleanup = view.mount(viewContainer, context);
    if (moveFocus) heading.focus();
  }

  async function confirmLeaving() {
    if (!isDirty()) return true;
    return confirm({
      title: '編集中の内容を破棄しますか',
      message: '保存していない入力が消えます。',
      acceptLabel: '破棄する',
      cancelLabel: '編集を続ける',
    });
  }

  async function navigate(next, params, { preserveInput = false } = {}) {
    if (!Object.hasOwn(SCREENS, next)) throw new RangeError('指定された画面がありません。');
    if (navigating || (next === screenId && params === undefined)) return false;
    navigating = true;
    try {
      if (!preserveInput && !await confirmLeaving()) return false;
      mount(next, params ?? {}, true);
      return true;
    } finally {
      navigating = false;
    }
  }

  for (const [id, { title }] of Object.entries(SCREENS)) {
    const button = element('button', { className: 'nav-button', text: title, attributes: { type: 'button' } });
    if (id === 'day') {
      const badge = element('span', { className: 'active-indicator', text: '進行中' });
      badge.hidden = true;
      button.append(badge);
    }
    button.addEventListener('click', () => navigate(id));
    buttons.set(id, button);
  }
  navigation.replaceChildren(...buttons.values());

  const onReload = singleFlight(reload, async () => {
    if (await confirmLeaving()) window.location.reload();
  });
  const onReset = singleFlight(reset, async () => {
    const confirmed = await confirm({
      title: '保存データを初期化しますか',
      message: '復元できない保存データがすべて消えます。編集中の入力がある場合は、その入力も消えます。',
      acceptLabel: '初期化する',
    });
    if (!confirmed) return;
    try {
      if (store.reset({ confirmed })) mount('timetable', {}, true);
    } catch (error) {
      message.textContent = error.message;
    }
  });
  reset.addEventListener('click', onReset);
  reload.addEventListener('click', onReload);

  const unsubscribe = store.subscribe(showStorageIssue);
  const snapshot = store.load();
  showStorageIssue(snapshot, store.getIssue());
  mount('timetable', {}, false);

  return {
    navigate,
    dispose() {
      cleanup?.();
      reset.removeEventListener('click', onReset);
      reload.removeEventListener('click', onReload);
      navigation.replaceChildren();
      unsubscribe();
      store.dispose();
    },
  };
}
