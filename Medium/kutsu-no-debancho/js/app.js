import { commit, ConflictError, expectRecords, loadSnapshot, replaceAll, saveViewSettings } from './data/repository.js';
import { localDate } from './domain/dates.js';
import { renderCalendar } from './screens/calendar.js';
import { renderCare } from './screens/care.js';
import { renderCloset } from './screens/closet.js';
import { renderRepairs } from './screens/repairs.js';
import { createFormManager } from './ui/forms.js';
import { releasePhotoUrls } from './ui/records.js';
import { createRouter, SCREEN_TITLES } from './ui/router.js';

const content = document.querySelector('#screen-content');
const heading = document.querySelector('#screen-heading');
const errorPanel = document.querySelector('#load-error');
const errorText = document.querySelector('#load-error-message');
const retry = document.querySelector('#retry-load');
const dateLabel = document.querySelector('#today');
const navButtons = [...document.querySelectorAll('[data-screen]')];
const backButton = document.querySelector('#return-button');

function announce(message, isError = false) {
  document.querySelector('#notification').textContent = isError ? '' : message;
  document.querySelector('#error-notification').textContent = isError ? message : '';
}

const forms = createFormManager(announce);
const router = createRouter(() => forms.canLeave());
let snapshot = null;
let refreshId = 0;
let loadFailed = false;

function publishSnapshot(next) {
  if (snapshot && next.metadata.revision < snapshot.metadata.revision) return;
  if ((snapshot?.metadata.restoreRevision ?? 0) !== (next.metadata.restoreRevision ?? 0)) router.resetContext();
  snapshot = next;
}

const summaries = {
  closet: { intro: '持っている靴と、今日履ける靴をひと目で。' },
  care: { intro: '靴ごとの着用と手入れの履歴。' },
  calendar: { intro: '外出予定と、用途に合う靴を確認。' },
  repairs: { intro: '持ち込みから受け取りまでの記録。' },
};

const renderers = { closet: renderCloset, care: renderCare, calendar: renderCalendar, repairs: renderRepairs };

function render() {
  const { route } = router;
  heading.textContent = SCREEN_TITLES[route.screen];
  document.querySelector('#screen-intro').textContent = summaries[route.screen].intro;
  for (const button of navButtons) {
    if (button.dataset.screen === route.screen) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  backButton.hidden = !route.returnTo;
  const today = new Date();
  dateLabel.dateTime = localDate(today);
  dateLabel.textContent = new Intl.DateTimeFormat('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' }).format(today);
  if (!snapshot) return;
  const renderedSnapshot = snapshot;
  const restoreRevision = renderedSnapshot.metadata.restoreRevision ?? 0;
  const settings = { ...renderedSnapshot.metadata.settings[route.screen], ...route.settings };
  const focusedId = content.contains(document.activeElement) ? document.activeElement.id : null;
  releasePhotoUrls();
  renderers[route.screen](content, {
    snapshot: renderedSnapshot, route, navigate, back, settings,
    returnRoute: (currentSettings = settings) => router.returnRoute(currentSettings),
    setSettings: (settings, options) => updateSettings(route, settings, restoreRevision, options),
    expectRecords: references => expectRecords(renderedSnapshot, references),
    save: request => save({ ...request, restoreRevision }),
    async restoreBackup(backup) {
      try {
        publishSnapshot(await replaceAll(backup, renderedSnapshot.metadata.revision));
      } catch (error) {
        if (error instanceof ConflictError) await refresh();
        throw error;
      }
      await refresh();
    },
    forms: {
      bind: (form, options) => forms.bind(form, {
        ...options,
        onClose(saved) {
          render();
          options.onClose?.(saved);
        },
      }),
    },
    announce,
    confirmation: message => window.confirm(message),
    retry: refresh,
  });
  if (focusedId) {
    const replacement = document.getElementById(focusedId);
    if (replacement && !replacement.disabled) replacement.focus();
    else heading.focus();
  }
}

function navigate(next) {
  if (next.screen === 'calendar' && next.outingId && !next.settings) {
    const outing = snapshot?.outings.find(item => item.id === next.outingId);
    if (outing) {
      next = { ...next, settings: {
        month: outing.scheduledOn.slice(0, 7), selectedOn: outing.scheduledOn, selectedOutingId: outing.id,
      } };
    }
  }
  if (!router.navigate(next)) return false;
  finishNavigation();
  return true;
}

function back() {
  if (router.back()) finishNavigation();
}

function finishNavigation() {
  forms.close();
  announce('');
  render();
  heading.focus();
}

async function updateSettings(route, settings, restoreRevision, { redraw = true } = {}) {
  try {
    publishSnapshot(await saveViewSettings(route.screen, settings, restoreRevision));
    if (route.settings) Object.assign(route.settings, settings);
    if (redraw && router.route === route && !forms.hasActiveForm) render();
    return true;
  } catch (error) {
    if (error instanceof ConflictError) await refresh();
    announce(error.message, true);
    return false;
  }
}

async function save(request) {
  try {
    publishSnapshot(await commit(request));
  } catch (error) {
    if (error instanceof ConflictError) await refresh();
    throw error;
  }
  if (!forms.hasActiveForm) {
    render();
    announce('保存しました。');
  }
  return snapshot;
}

async function refresh() {
  const id = ++refreshId;
  retry.disabled = true;
  try {
    const latest = await loadSnapshot();
    if (id !== refreshId) return;
    const restoreFocus = document.activeElement === retry || loadFailed && document.activeElement === document.body;
    publishSnapshot(latest);
    loadFailed = false;
    errorPanel.hidden = true;
    if (!forms.hasActiveForm) render();
    if (restoreFocus) heading.focus();
  } catch (error) {
    if (id !== refreshId) return;
    loadFailed = true;
    if (!snapshot) content.replaceChildren();
    errorText.textContent = error.message;
    errorPanel.hidden = false;
  } finally {
    if (id === refreshId) retry.disabled = false;
  }
}

for (const button of navButtons) {
  button.addEventListener('click', () => {
    if (router.route.screen !== button.dataset.screen || router.route.returnTo || router.route.shoeId || router.route.outingId) {
      navigate({ screen: button.dataset.screen });
    }
  });
}
backButton.addEventListener('click', back);
retry.addEventListener('click', refresh);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void refresh();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) void refresh();
});
window.addEventListener('focus', () => {
  if (document.visibilityState === 'visible') void refresh();
});
render();
void refresh();
