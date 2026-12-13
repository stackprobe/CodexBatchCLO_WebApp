import { readSnapshot, RevisionConflictError, StorageUnavailableError, StorageWriteError } from './db.js';
import { toLocalDate } from './domain/localDate.js';
import { createInventory, InventoryError } from './features/inventory.js';
import { finalizeMeal, saveMealDraft } from './features/meal.js';
import { getMenuState, updateMenu } from './features/menu.js';
import { MessageError, previewMessage, refreshOpenedMessages, sealMessage } from './features/messages.js';
import { cancelSession, getReferencedIngredientIds, getSelectableMessages, getSession, SessionError, startSession, updateSession } from './features/session.js';
import { navigate, readRoute } from './router.js';
import { refreshMessageCards, renderCards } from './views/cards.js';
import { historyRoute, renderHistory, renderHistoryDetail } from './views/history.js';
import { renderIngredientForm, renderInventory } from './views/inventory.js';
import { renderMeal } from './views/meal.js';
import { renderMenu } from './views/menu.js';
import { renderHomeMessages, renderMessage } from './views/messages.js';

const root = document.querySelector('#app');
const status = document.querySelector('#status');
const alert = document.querySelector('#error');
const inventory = createInventory({ getReferencedIngredientIds });
let storageReady = false;
let renderVersion = 0;
let sessionPage;
let displayed;
let openingCheck;

function showError(text) {
  alert.hidden = !text;
  alert.textContent = text;
}

function describeWriteError(error) {
  if (error instanceof RevisionConflictError) {
    return '別の画面で保存データが更新されました。入力内容を控えて、ページを再読み込みしてください。';
  }
  if (error instanceof StorageUnavailableError) {
    return '保存領域に接続できません。ブラウザの設定を確認してから、もう一度お試しください。';
  }
  if (error instanceof StorageWriteError) {
    return '保存できませんでした。入力内容を確認して、もう一度お試しください。';
  }
  if (error instanceof InventoryError || error instanceof SessionError || error instanceof MessageError) return error.message;
  console.error(error);
  return '操作を完了できませんでした。もう一度お試しください。';
}

function renderHome(ingredients, snapshot, version) {
  const active = snapshot && getSession(snapshot);
  const inStock = ingredients.filter(ingredient => ingredient.quantity100 > 0).length;
  root.innerHTML = `
    <section class="hero">
      <div>
        <h1 tabindex="-1">冷蔵庫の奥から、<br>来年へ。</h1>
        <p>家にある食材から、今夜の献立を考える。</p>
        <a class="button primary" href="#/inventory">冷蔵庫を開く <span aria-hidden="true">→</span></a>
      </div>
      <div class="hero-stock" aria-label="冷蔵庫の在庫状況">
        <span>冷蔵庫</span>
        <strong><span data-stock-count></span> <small>件</small></strong>
        <span data-stock-detail></span>
      </div>
    </section>
    <div class="home-grid">
      <section class="panel"><h2>夕食の会</h2><p data-session-state></p><div class="form-actions" data-session-entry></div></section>
      <section class="panel"><h2>開封できる伝言</h2><div data-home-messages></div></section>
      <section class="panel"><h2>履歴</h2><p>食後の記録を確定すると、ここで振り返れます。</p><a href="#/history">履歴を開く</a></section>
    </div>`;
  root.querySelector('[data-stock-count]').textContent = String(inStock);
  updateHomeMessages(snapshot);
  root.querySelector('[data-stock-detail]').textContent = ingredients.length
    ? '残量あり・登録 ' + ingredients.length + ' 件'
    : '食材はまだ登録されていません';
  const entry = root.querySelector('[data-session-entry]');
  const sessionLabels = {
    collecting: '手札集めの途中です。',
    choosing: '献立決めの途中です。',
    awaitingRecord: '食後の記録待ちです。',
  };
  root.querySelector('[data-session-state]').textContent = sessionLabels[active?.status] ?? '進行中の会はありません。';
  if (active) {
    const resume = document.createElement('a');
    resume.className = 'button secondary';
    resume.href = sessionRoute(active, snapshot.ingredients);
    resume.textContent = '続きを開く';
    entry.append(resume);
    return;
  }
  const start = document.createElement('button');
  start.type = 'button';
  start.className = 'button secondary';
  start.textContent = '夕食の会を始める';
  start.disabled = !snapshot;
  start.addEventListener('click', async () => {
    start.disabled = true;
    showError('');
    try {
      const { result } = await startSession(await writeRevision(snapshot));
      if (version === renderVersion && readRoute().name === 'home') navigate(sessionRoute(result, ingredients));
    } catch (error) {
      if (version === renderVersion) {
        showError(describeWriteError(error));
        alert.focus();
      }
    } finally {
      start.disabled = false;
    }
  });
  entry.append(start);
}

function updateHomeMessages(snapshot) {
  renderHomeMessages(root.querySelector('[data-home-messages]'), snapshot?.messages ?? [], snapshot?.mealRecords ?? [], historyRoute);
}

function openHistoryDetail(record, snapshot, version) {
  const panel = renderHistoryDetail(root, record);
  const getMessage = messages => messages.find(item => item.mealRecordId === record.id);
  let message = getMessage(snapshot.messages);
  renderMessage(panel, {
    message,
    getPreview: () => previewMessage(record),
    onSeal: async () => {
      const saved = await sealMessage(record.id, await writeRevision(snapshot));
      snapshot.revision = saved.revision;
      snapshot.messages = [...snapshot.messages.filter(item => item.mealRecordId !== record.id), saved.result];
      message = saved.result;
      if (version === renderVersion && panel.isConnected) status.textContent = '伝言に封をしました。';
      return message;
    },
    onError: describeWriteError,
  });
  return messages => {
    const latest = getMessage(messages);
    if (!latest || (message?.id === latest.id && message.openedAt === latest.openedAt)) return;
    const hadFocus = panel.contains(document.activeElement);
    message = latest;
    const heading = renderMessage(panel, { message });
    if (hadFocus) heading.focus();
  };
}

function sessionRoute(session, ingredients) {
  let stage = 'cards';
  if (session.status === 'choosing') {
    stage = getMenuState(session, ingredients).candidates?.length === 1 ? 'confirm' : 'choices';
  } else if (session.status === 'awaitingRecord') {
    stage = 'meal';
  }
  return '#/sessions/' + encodeURIComponent(session.id) + '/' + stage;
}

function openSessionPage(session, snapshot, hash, reasons) {
  let current = session;
  let ingredients = snapshot.ingredients;
  let pendingDraft;
  let draftWrite;
  let actionWrite;

  function flushDraft() {
    if (!draftWrite && pendingDraft) {
      draftWrite = (async () => {
        while (pendingDraft) {
          const draft = pendingDraft;
          const revision = await writeRevision(snapshot);
          let saved;
          if (current.status === 'awaitingRecord') {
            saved = await saveMealDraft(session.id, draft, revision);
          } else if (current.status === 'collecting') {
            saved = await updateSession(session.id, { type: 'draft', draft }, revision);
          } else {
            saved = await updateMenu(session.id, { type: 'draft', usage: draft }, revision);
          }
          snapshot.revision = saved.revision;
          if (saved.result.reasons) {
            pendingDraft = undefined;
            applyMenuResult(saved.result);
            return;
          }
          current = saved.result.session ?? saved.result;
          if (pendingDraft === draft) pendingDraft = undefined;
        }
        showError('');
        status.textContent = '下書きを保存しました。';
      })().finally(() => { draftWrite = undefined; });
    }
    return draftWrite;
  }

  function applyMenuResult(result) {
    current = result.session;
    reasons = result.reasons;
    const nextHash = sessionRoute(current, ingredients);
    if (sessionPage !== page || location.hash !== page.hash) return;
    if (!reasons && nextHash !== page.hash) {
      navigate(nextHash);
      return;
    }
    if (nextHash !== page.hash) {
      history.replaceState(history.state, '', nextHash);
      page.hash = nextHash;
    }
    draw(reasons ? 'menu-reasons' : null);
  }

  async function restoreIfInvalid() {
    const latest = await readSnapshot();
    const active = getSession(latest);
    if (active?.id !== session.id || active.status !== 'choosing' ||
        !getMenuState(active, latest.ingredients).reasons) return false;
    const saved = await updateMenu(session.id, { type: 'restore' }, await writeRevision(latest));
    snapshot.revision = saved.revision;
    ingredients = latest.ingredients;
    pendingDraft = undefined;
    showError('');
    status.textContent = '';
    applyMenuResult(saved.result);
    return true;
  }

  const getMessages = () => getSelectableMessages(snapshot.messages);

  function draw(focusId) {
    const message = getMessages().find(item => item.id === current.messageId);
    const options = {
      session: current,
      ingredients,
      onError: describeWriteError,
      onDraft: draft => {
        pendingDraft = draft;
        status.textContent = '';
        void flushDraft().catch(error => showError(describeWriteError(error)));
      },
      onAction: (action, nextFocus) => {
        actionWrite = (async () => {
          const previousStatus = current.status;
          try {
            await flushDraft();
            const revision = await writeRevision(snapshot);
            if (action.type === 'cancel') {
              await cancelSession(session.id, revision);
              if (location.hash === page.hash) navigate('/');
              status.textContent = '会を取り消しました。';
              return;
            }
            if (current.status !== previousStatus) return;
            if (action.type === 'finalizeMeal') {
              const { result } = await finalizeMeal(session.id, revision);
              status.textContent = '食後の記録を確定しました。';
              if (location.hash === page.hash) navigate(historyRoute(result));
            } else if (action.type === 'startMenu' || current.status === 'choosing') {
              const menuAction = action.type === 'startMenu' ? { type: 'start' } : action;
              const saved = await updateMenu(session.id, menuAction, revision);
              snapshot.revision = saved.revision;
              status.textContent = current.status === 'choosing' && action.type === 'confirm' && !saved.result.reasons
                ? '献立を確定しました。' : '';
              applyMenuResult(saved.result);
            } else {
              const saved = await updateSession(session.id, action, revision);
              snapshot.revision = saved.revision;
              current = saved.result;
              reasons = undefined;
              draw(nextFocus);
              status.textContent = '保存しました。';
            }
          } catch (error) {
            if (action.type === 'confirm' && error instanceof RevisionConflictError && await restoreIfInvalid()) return;
            throw error;
          }
        })().finally(() => { actionWrite = undefined; });
        return actionWrite;
      },
    };
    if (current.status === 'choosing') {
      renderMenu(root, { ...options, candidates: getMenuState(current, ingredients).candidates, message });
    } else if (current.status === 'awaitingRecord') {
      renderMeal(root, { ...options, readLatestIngredients: async () => (await readSnapshot()).ingredients });
    } else {
      renderCards(root, { ...options, getMessages, menuReasons: reasons });
    }
    if (focusId !== undefined) {
      const target = document.getElementById(focusId);
      (target && !target.disabled && !target.hidden ? target : root.querySelector('h1'))?.focus();
    }
  }

  const page = {
    hash,
    async flush() {
      await actionWrite?.catch(() => {});
      await flushDraft();
    },
    hasPendingWrites: () => Boolean(pendingDraft || actionWrite),
    refreshMessages() {
      if (root.querySelector('#session-message')) refreshMessageCards(root, getMessages(), current.messageId);
    },
  };
  sessionPage = page;
  draw();
}

function renderMissing(title, text, href, label) {
  const heading = document.createElement('h1');
  heading.tabIndex = -1;
  heading.textContent = title;
  const detail = document.createElement('p');
  detail.textContent = text;
  const back = document.createElement('a');
  back.className = 'button secondary';
  back.href = href;
  back.textContent = label;
  root.replaceChildren(heading, detail, back);
}

const openingErrorText = '伝言の開封状態を保存できませんでした。画面を開き直すと再試行できます。';
let checkedDate;
let dateTimer;

function scheduleDateCheck() {
  clearTimeout(dateTimer);
  if (document.hidden) return;
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const delay = Math.min(midnight - now, 60_000);
  dateTimer = setTimeout(() => {
    if (checkedDate === toLocalDate(new Date())) scheduleDateCheck();
    else void checkOnReturn();
  }, delay);
}

function syncDisplayedMessages(before, latest) {
  if (!displayed || displayed.hash !== location.hash) return;
  const { snapshot, updateMessages } = displayed;
  // この画面が確認済みの更新番号から開封処理だけが進んだ場合に引き継ぐ。
  if (snapshot.revision === before.revision) snapshot.revision = latest.revision;
  const previous = new Map(snapshot.messages.map(item => [item.id, item.openedAt]));
  if (previous.size === latest.messages.length && latest.messages.every(item => previous.get(item.id) === item.openedAt)) return;
  snapshot.messages = latest.messages;
  updateMessages?.(latest.messages);
}

function readWithOpenings() {
  if (!openingCheck) {
    openingCheck = (async () => {
      let snapshot = await readSnapshot({ checkWritable: !storageReady });
      for (let attempt = 0; ; attempt++) {
        const now = new Date();
        checkedDate = toLocalDate(now);
        let latest;
        try {
          latest = await refreshOpenedMessages(snapshot, now);
        } catch (error) {
          if (!(error instanceof RevisionConflictError) || attempt !== 0) return { snapshot, openingFailed: true };
          snapshot = await readSnapshot();
          continue;
        }
        syncDisplayedMessages(snapshot, latest);
        if (alert.textContent === openingErrorText) showError('');
        return { snapshot: latest };
      }
    })().finally(() => {
      openingCheck = undefined;
      scheduleDateCheck();
    });
  }
  return openingCheck;
}

async function writeRevision(snapshot) {
  await openingCheck?.catch(() => {});
  return snapshot.revision;
}

async function checkOnReturn() {
  if (document.hidden) return;
  try {
    const { openingFailed } = await readWithOpenings();
    if (openingFailed && !alert.textContent) showError(openingErrorText);
  } catch (error) {
    if (storageReady) showError(describeWriteError(error));
  }
}

async function render({ initial = false } = {}) {
  const version = ++renderVersion;
  const hash = location.hash;
  const route = readRoute(hash);
  displayed = undefined;
  showError('');
  root.setAttribute('aria-busy', 'true');
  let snapshot;
  try {
    const result = await readWithOpenings();
    snapshot = result.snapshot;
    if (version === renderVersion && hash === location.hash && result.openingFailed) showError(openingErrorText);
  } catch (error) {
    if (version !== renderVersion) return;
    showError('保存領域を利用できません。このサイトのデータ保存を許可してから、ページを再読み込みしてください。');
  }
  if (version !== renderVersion || hash !== location.hash) return;
  storageReady = Boolean(snapshot);
  const ingredients = snapshot?.ingredients ?? [];
  const records = snapshot?.mealRecords ?? [];
  let updateMessages;
  sessionPage = undefined;

  for (const link of document.querySelectorAll('[data-nav]')) {
    const current = link.dataset.nav === 'inventory' ? route.name.startsWith('inventory') : route.name === 'home';
    if (current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }

  if (route.name === 'home') {
    renderHome(ingredients, snapshot, version);
    updateMessages = () => updateHomeMessages(snapshot);
  } else if (route.name === 'inventory') {
    renderInventory(root, ingredients);
  } else if (route.name === 'inventoryEdit' || route.name === 'inventoryNew') {
    const ingredient = ingredients.find(item => item.id === route.id);
    if (route.name === 'inventoryEdit' && !ingredient) {
      renderMissing('食材を開けません', '冷蔵庫の一覧から食材を選び直してください。', '#/inventory', '冷蔵庫に戻る');
    } else {
      renderIngredientForm(root, {
        ingredient,
        writable: storageReady,
        onSave: async (id, input) => {
          await inventory.saveIngredient(id, input, await writeRevision(snapshot));
          if (version === renderVersion && readRoute().name === route.name && readRoute().id === route.id) {
            status.textContent = '食材を保存しました。';
            navigate('/inventory');
          }
        },
        onDelete: async id => {
          await inventory.deleteIngredient(id, await writeRevision(snapshot));
          if (version === renderVersion && readRoute().id === id) {
            status.textContent = '食材を削除しました。';
            navigate('/inventory');
          }
        },
        onError: describeWriteError,
      });
    }
  } else if (['cards', 'choices', 'confirm', 'meal'].includes(route.name)) {
    let session = snapshot && getSession(snapshot, route.id);
    if (session && snapshot.appState.activeSessionId === route.id &&
        ['collecting', 'choosing', 'awaitingRecord'].includes(session.status)) {
      let reasons;
      if (session.status === 'choosing' && getMenuState(session, ingredients).reasons) {
        try {
          const saved = await updateMenu(session.id, { type: 'restore' }, await writeRevision(snapshot));
          session = saved.result.session;
          reasons = saved.result.reasons;
          snapshot.revision = saved.revision;
        } catch (error) {
          if (version !== renderVersion || hash !== location.hash) return;
          showError(describeWriteError(error));
          renderMissing('会を開けません', 'ホームから進行中の会を開き直してください。', '#/', 'ホームに戻る');
          root.removeAttribute('aria-busy');
          alert.focus();
          return;
        }
      }
      if (version !== renderVersion || hash !== location.hash) return;
      const currentHash = sessionRoute(session, ingredients);
      if (hash !== currentHash) history.replaceState(history.state, '', currentHash);
      openSessionPage(session, snapshot, currentHash, reasons);
      updateMessages = sessionPage.refreshMessages;
    } else if (session?.status === 'recorded') {
      const record = records.find(item => item.sessionId === session.id);
      if (record) {
        history.replaceState(history.state, '', historyRoute(record.sessionId));
        updateMessages = openHistoryDetail(record, snapshot, version);
      } else {
        renderMissing('記録を開けません', '履歴から記録を選び直してください。', '#/history', '履歴に戻る');
      }
    } else {
      renderMissing('会を開けません', 'ホームから進行中の会を開いてください。', '#/', 'ホームに戻る');
    }
  } else if (route.name === 'history') {
    renderHistory(root, records);
  } else if (route.name === 'historyDetail') {
    const record = records.find(item => item.sessionId === route.id);
    if (record) updateMessages = openHistoryDetail(record, snapshot, version);
    else renderMissing('記録を開けません', '履歴から記録を選び直してください。', '#/history', '履歴に戻る');
  } else {
    renderMissing('ページを開けません', 'メニューから利用する画面を選んでください。', '#/', 'ホームに戻る');
  }

  if (snapshot) displayed = { hash: location.hash, snapshot, updateMessages };
  root.removeAttribute('aria-busy');
  if (!initial) root.querySelector('h1')?.focus();
}

let restoredHash;
window.addEventListener('hashchange', async event => {
  const nextHash = new URL(event.newURL).hash;
  if (restoredHash === nextHash) {
    restoredHash = undefined;
    return;
  }
  if (nextHash !== location.hash) return;
  const previousHash = new URL(event.oldURL).hash;
  const page = sessionPage;
  try {
    await page?.flush();
  } catch (error) {
    if (nextHash === location.hash && sessionPage === page) {
      showError(describeWriteError(error));
      alert.focus();
      if (nextHash !== page.hash) {
        restoredHash = page.hash;
        location.replace(page.hash);
      }
    }
    return;
  }
  if (nextHash !== location.hash) return;
  const previous = readRoute(previousHash);
  const savedInventory = readRoute().name === 'inventory' && ['inventoryNew', 'inventoryEdit'].includes(previous.name);
  const confirmedMenu = readRoute().name === 'meal' && status.textContent === '献立を確定しました。';
  const confirmedMeal = readRoute().name === 'historyDetail' && status.textContent === '食後の記録を確定しました。';
  const cancelledSession = readRoute().name === 'home' && status.textContent === '会を取り消しました。';
  if (!savedInventory && !cancelledSession && !confirmedMenu && !confirmedMeal) {
    status.textContent = '';
  }
  void render();
});

document.addEventListener('click', async event => {
  const page = sessionPage;
  if (!page?.hasPendingWrites() || event.defaultPrevented || event.button !== 0 ||
      event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest('a[href^="#"]');
  if (!link) return;
  event.preventDefault();
  try {
    await page.flush();
    if (sessionPage === page && location.hash === page.hash) navigate(link.hash);
  } catch (error) {
    if (sessionPage === page) {
      showError(describeWriteError(error));
      alert.focus();
    }
  }
});

window.addEventListener('beforeunload', event => {
  if (sessionPage?.hasPendingWrites()) {
    event.preventDefault();
    event.returnValue = '';
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(dateTimer);
  else void checkOnReturn();
});
window.addEventListener('focus', () => void checkOnReturn());
window.addEventListener('pageshow', event => {
  if (event.persisted) void checkOnReturn();
});

void render({ initial: true });
