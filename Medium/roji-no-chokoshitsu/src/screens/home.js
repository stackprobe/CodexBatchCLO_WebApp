import { createRecord, planStatus } from '../data/schema.js';
import { BackupError, backupStores, encode, prepareImport, replaceWithBackup } from '../data/backup.js';
import { routeHref } from '../router.js';
import { duplicatePlanButton } from '../ui/duplicate-plan.js';
import { element } from '../ui/forms.js';
import { actions, button, confirmPlanning } from '../ui/planning.js';

const dateFormat = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' });
const historyStatus = { active: '進行中', completed: '完了', endedEarly: '途中終了' };
const backupLabels = {
  plans: '計画', mapSets: '地図セット', mapImages: '地図画像', pins: 'ピン', discoveries: '発見',
  companions: '同行者', sections: '区間', options: '案', cards: '合図カード', walks: '散歩履歴', operations: '操作記録',
};

function date(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return '—';
  return element('time', { datetime: value }, dateFormat.format(new Date(value)));
}

function badge(label, active = false) {
  return element('span', { className: active ? 'badge badge-active' : 'badge' }, label);
}

function planList(context, plans, mapSets, walks) {
  const mapsById = new Map(mapSets.map(map => [map.id, map]));
  const walksByPlan = new Map();
  for (const walk of walks) {
    if (!walksByPlan.has(walk.planId)) walksByPlan.set(walk.planId, []);
    walksByPlan.get(walk.planId).push(walk);
  }
  const list = element('ul', { className: 'record-list' });
  for (const plan of [...plans].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    const status = planStatus(walksByPlan.get(plan.id) ?? []);
    list.append(element('li', { className: 'record' },
      element('div', { className: 'record-main' },
        element('a', { href: routeHref({ screen: 'plan', id: plan.id }), className: 'record-title' }, plan.name || '計画名未入力'),
        element('p', { className: 'muted' }, mapsById.get(plan.mapSetId)?.name ?? '地図セットなし'),
      ),
      element('div', { className: 'record-meta' }, badge(status, status === '散歩中'),
        element('span', { className: 'muted' }, '更新 ', date(plan.updatedAt)),
        duplicatePlanButton(context, plan),
      ),
    ));
  }
  return list;
}

function walkList(walks, plans) {
  const names = new Map(plans.map(plan => [plan.id, plan.name]));
  const list = element('ul', { className: 'record-list' });
  for (const walk of [...walks].sort((a, b) => b.startedAt.localeCompare(a.startedAt))) {
    const active = walk.status === 'active';
    list.append(element('li', { className: 'record' },
      element('span', { className: 'record-title' }, (walk.snapshot?.planName ?? names.get(walk.planId)) || '散歩'),
      element('div', { className: 'record-meta' },
        badge(historyStatus[walk.status] ?? '状態不明', active),
        element('span', { className: 'muted' }, '開始 ', date(walk.startedAt)),
        element('a', { className: 'button button-outline', href: routeHref({ screen: active ? 'walk' : 'review', id: walk.id }) },
          active ? '散歩を再開' : '振り返りを開く'),
      ),
    ));
  }
  return list;
}

export const homeScreen = {
  mount(context) {
    const { outlet, repository, router, signal, setStorageStatus, navigationContext } = context;
    const create = element('button', { type: 'button', className: 'button button-primary' },
      element('span', { className: 'button-icon', 'aria-hidden': 'true' }, '+'), '新しい計画');
    create.disabled = !repository;
    const saveError = element('p', { className: 'message message-error', role: 'alert', hidden: '' });
    const planContent = element('div', {});
    const walkContent = element('div', {});
    const planCount = element('span', { className: 'section-count' });
    const walkCount = element('span', { className: 'section-count' });
    const backupStatus = element('p', { role: 'status', className: 'muted' },
      navigationContext?.restored ? 'バックアップを復元しました。' : '');
    const backupFailure = element('p', { id: 'backup-error', className: 'message message-error', role: 'alert', hidden: '' });
    const file = element('input', { type: 'file', id: 'backup-file', accept: '.json,application/json',
      'aria-describedby': 'backup-error' });
    file.disabled = !repository;
    const exportButton = button('すべて書き出す', exportBackup, { disabled: !repository });
    const importButton = element('button', { type: 'submit', className: 'button button-primary', disabled: '' }, '復元内容を確認');
    const backupForm = element('form', { className: 'backup-controls' },
      element('div', { className: 'field' }, element('label', { for: file.id }, '読み込むバックアップファイル'), file),
      actions(importButton));
    let busy = false;

    function backupBusy(value) {
      busy = value;
      file.disabled = exportButton.disabled = create.disabled = value;
      importButton.disabled = value || !file.files.length;
    }

    function backupError(message) {
      backupStatus.textContent = '';
      backupFailure.textContent = message;
      backupFailure.hidden = false;
    }

    async function exportBackup() {
      if (busy) return;
      backupBusy(true);
      backupFailure.hidden = true;
      backupStatus.textContent = '書き出しを準備しています…';
      try {
        const json = await encode(await repository.readSnapshot(backupStores));
        if (signal.aborted) return;
        const url = URL.createObjectURL(new Blob([json], { type: 'application/json;charset=utf-8' }));
        try {
          const download = element('a', { href: url, download: `roji-no-chokoshitsu-${new Date().toISOString().slice(0, 10)}.json` });
          outlet.append(download);
          download.click();
          download.remove();
        } finally {
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        backupStatus.textContent = '書き出しファイルを作成しました。';
      } catch {
        if (!signal.aborted) backupError('バックアップを書き出せませんでした。もう一度お試しください。');
      } finally {
        backupBusy(false);
      }
    }

    file.addEventListener('change', () => {
      backupFailure.hidden = true;
      backupStatus.textContent = '';
      importButton.disabled = !file.files.length;
    });
    backupForm.addEventListener('submit', async event => {
      event.preventDefault();
      const selected = file.files[0];
      if (!selected || busy) return;
      backupBusy(true);
      backupFailure.hidden = true;
      backupStatus.textContent = 'ファイルと画像を確認しています…';
      try {
        const bytes = await selected.arrayBuffer();
        let json;
        try { json = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch {
          throw new BackupError('UTF-8 の JSON ファイルを選んでください。');
        }
        const restored = await prepareImport(json);
        const saved = await repository.readSnapshot(backupStores);
        if (signal.aborted) return;
        backupStatus.textContent = '';
        const counts = element('table', { className: 'backup-counts' },
          element('thead', {}, element('tr', {}, ...['置き換え対象', '現在', '復元後'].map(value => element('th', { scope: 'col' }, value)))),
          element('tbody', {}, ...Object.entries(backupLabels).map(([store, label]) => element('tr', {},
            element('th', { scope: 'row' }, label), element('td', {}, String(saved[store].length)),
            element('td', {}, String(restored[store].length))))));
        const confirm = await confirmPlanning('バックアップから復元', element('div', {},
          element('p', {}, `「${selected.name}」の内容で、このブラウザに保存したすべてのデータを置き換えます。`),
          counts), '置き換えて復元', signal);
        if (!confirm || signal.aborted) return;
        backupStatus.textContent = '保存データを置き換えています…';
        await replaceWithBackup(repository, restored, saved.revision);
        router.clearResumeContexts();
        if (!signal.aborted) await router.navigate({ screen: 'home' }, { reload: true, context: { restored: true } });
      } catch (error) {
        if (!signal.aborted) backupError(error instanceof BackupError ? error.message :
          'バックアップを読み込めませんでした。ファイルや保存先を確認して再試行してください。');
      } finally {
        backupBusy(false);
      }
    });

    function display({ plans, mapSets, walks }) {
      planCount.textContent = `${plans.length} 件`;
      walkCount.textContent = `${walks.length} 件`;
      planContent.replaceChildren(plans.length ? planList(context, plans, mapSets, walks) :
        element('div', { className: 'empty-state' },
          element('div', { className: 'empty-mark', 'aria-hidden': 'true' }, '↗'),
          element('h3', {}, '散歩の計画はまだありません'),
          element('p', {}, '「新しい計画」から、次の散歩を組み立てましょう。'),
        ));
      walkContent.replaceChildren(walks.length ? walkList(walks, plans) :
        element('p', { className: 'empty-history' }, '保存済みの散歩はまだありません。'));
    }

    outlet.append(
      element('section', { className: 'hero', 'aria-labelledby': 'home-title' },
        element('div', { className: 'hero-copy' },
          element('h1', { id: 'home-title' }, '散歩の計画'),
          element('p', {}, '古地図と今の地図を重ねて、いつもの街を歩き直す。'),
          create,
        ),
        element('div', { className: 'map-illustration', 'aria-hidden': 'true' },
          element('div', { className: 'map-blocks' }),
          element('div', { className: 'map-water' }),
          element('div', { className: 'map-route' }),
          element('i', { className: 'map-pin pin-start' }),
          element('i', { className: 'map-pin pin-end' }),
        ),
      ),
      saveError,
      element('div', { className: 'home-columns' },
        element('section', { 'aria-labelledby': 'plans-title' },
          element('div', { className: 'section-heading' }, element('h2', { id: 'plans-title' }, '計画一覧'), planCount),
          planContent,
        ),
        element('section', { 'aria-labelledby': 'walks-title' },
          element('div', { className: 'section-heading' }, element('h2', { id: 'walks-title' }, '散歩の履歴'), walkCount),
          walkContent,
        ),
      ),
      element('aside', { className: 'backup-note', 'aria-labelledby': 'backup-title' },
        element('h2', { id: 'backup-title' }, 'バックアップ'),
        element('p', {}, '計画、地図画像、ピン、発見、散歩の履歴をファイルで別の端末へ移せます。'),
        exportButton, backupForm, backupStatus, backupFailure,
      ),
    );

    if (!repository) {
      planContent.append(element('p', { className: 'empty-history' }, '保存済みの計画を読み込めません。'));
      walkContent.append(element('p', { className: 'empty-history' }, '保存済みの散歩を読み込めません。'));
      return;
    }

    let displayedRevision = -1;
    async function refresh() {
      try {
        const snapshot = await repository.readSnapshot(['plans', 'mapSets', 'walks']);
        if (signal.aborted || snapshot.revision < displayedRevision) return;
        displayedRevision = snapshot.revision;
        display(snapshot);
        setStorageStatus(true);
      } catch {
        if (signal.aborted) return;
        planContent.textContent = '保存済みの計画を読み込めません。';
        walkContent.textContent = '保存済みの散歩を読み込めません。';
        setStorageStatus(false);
      }
    }

    const unsubscribe = repository.subscribe(() => { void refresh(); });
    signal.addEventListener('abort', unsubscribe, { once: true });
    void refresh();
    create.addEventListener('click', async () => {
      create.disabled = true;
      saveError.hidden = true;
      try {
        const mapSet = createRecord('mapSets');
        const plan = createRecord('plans', { mapSetId: mapSet.id });
        await repository.commit(['mapSets', 'plans'], async tx => {
          await tx.put('mapSets', mapSet);
          await tx.put('plans', plan);
        });
        if (!signal.aborted) {
          setStorageStatus(true);
          await router.navigate({ screen: 'plan', id: plan.id });
        }
      } catch {
        if (!signal.aborted) {
          saveError.textContent = '計画を保存できませんでした。ブラウザの保存設定や空き容量を確認し、もう一度お試しください。';
          saveError.hidden = false;
        }
      } finally {
        create.disabled = false;
      }
    });
  },
};
