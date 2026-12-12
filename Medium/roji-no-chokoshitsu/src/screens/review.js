import { validateValue } from '../data/schema.js';
import { cardLabels, displayName } from '../domain/plan.js';
import { DiscoveryError, saveDiscovery, summarize } from '../domain/review.js';
import { duplicatePlanButton } from '../ui/duplicate-plan.js';
import { element } from '../ui/forms.js';
import { actions, button, link, select } from '../ui/planning.js';

const dateFormat = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' });
const date = value => element('time', { datetime: value }, dateFormat.format(new Date(value)));
const statusLabels = { done: '実行済み', skipped: '見送り', unperformed: '未実施' };
const cardName = row => `${displayName(row.card.heading)}（${cardLabels[row.card.kind] ?? '種別未入力'}）`;

export const reviewScreen = {
  async mount(context) {
    const { outlet, repository, route, router, signal, setEditor, setTitle, setStorageStatus, navigationContext } = context;
    const data = await repository.readSnapshot(['walks', 'operations', 'plans', 'pins', 'discoveries', 'mapSets']);
    if (signal.aborted) return;
    const walk = data.walks.find(item => item.id === route.id);
    setTitle(walk ? `${walk.snapshot.planName} ／ 振り返り` : '散歩が見つかりません');
    if (!walk) return;
    if (walk.status === 'active') {
      outlet.append(link('散歩を再開', { screen: 'walk', id: walk.id }));
      return;
    }
    const byId = new Map(data.operations.map(item => [item.id, item]));
    const summary = summarize({ walk, operations: walk.operationIds.map(id => byId.get(id)) });
    const mapId = walk.snapshot.mapSet.id;
    const pins = data.pins.filter(pin => pin.mapSetId === mapId);
    const plan = data.plans.find(item => item.id === walk.planId);
    const duplicate = plan ? duplicatePlanButton(context, plan) : null;
    const formHost = element('div');
    const notice = element('p', { role: 'status', className: 'muted' },
      navigationContext?.savedDiscoveryPin || navigationContext?.discoveryDraft?.saved ? '発見を保存しました。' : '');
    const update = button('保存済みの内容を読み直す', () => void router.navigate(route, { reload: true }));
    const staleNotice = element('div', { className: 'message update-notice', hidden: '' },
      element('p', { role: 'status' }, '保存データが更新されました。'), update);
    let draft;
    let pending;

    const unsubscribe = repository.subscribe(revision => {
      if (revision > data.revision && !pending) staleNotice.hidden = false;
    });
    signal.addEventListener('abort', unsubscribe, { once: true });
    setEditor({
      isDirty: () => Boolean(draft?.body.trim()), isSaving: () => Boolean(pending),
      save: saveDraft, discard: closeForm,
    });

    function showForm(row, resumed) {
      if (duplicate) duplicate.disabled = true;
      draft = { walkId: walk.id, sectionId: row.sectionId, cardId: row.cardId, body: resumed?.body ?? '', resumed };
      const body = element('textarea', { id: 'discovery-body', rows: '4', required: '', 'aria-describedby': 'discovery-error' });
      body.value = draft.body;
      const error = element('p', { id: 'discovery-error', className: 'field-error', role: 'alert', hidden: '' });
      const pinId = row.card.pinId ?? resumed?.pinId ?? '';
      const picker = select('discovery-pin', '発見を記録するピン',
        [['', 'ピンを選択'], ...pins.map(pin => [pin.id, pin.name])], pinId, value => {
          draft.pinId = value;
          picker.control.removeAttribute('aria-invalid');
          error.hidden = true;
        });
      if (row.card.pinId) picker.control.disabled = true;
      draft.pinId = picker.control.value;
      const map = button('地図でピンを選ぶ・作る', () => {
        const result = validateValue('body', draft.body);
        if (!result.ok) {
          fail(result.reason, body);
          return;
        }
        const { walkId, sectionId, cardId, pinId } = draft;
        const discoveryDraft = Object.assign(draft.resumed ?? {}, { walkId, sectionId, cardId, pinId, body: result.value });
        const returnContext = { discoveryDraft };
        void router.navigate({ screen: 'mapset', id: mapId }, {
          context: { pinPicker: { returnRoute: route, returnContext, discovery: true } }, resumeContext: returnContext,
        });
      });
      const save = element('button', { type: 'submit', className: 'button button-primary' }, '発見を保存');
      const cancel = button('入力を取り消す', () => closeForm());
      const form = element('form', { className: 'editor-card planning-panel review-form', novalidate: '' },
        element('h2', {}, '発見を追記'), element('p', {}, `${displayName(row.sectionName)} ／ ${cardName(row)}`),
        row.pin ? element('p', {}, `ピン　${pins.find(pin => pin.id === row.pin.id)?.name ?? row.pin.name}`) : picker.node,
        element('div', { className: 'field' }, element('label', { for: body.id }, '発見の本文（必須）'), body),
        error, actions(save, row.pin ? null : map, cancel));
      draft.controls = { error, save, cancel, map, body, picker: picker.control, fixedPin: Boolean(row.pin) };
      body.addEventListener('input', () => {
        draft.body = body.value;
        body.removeAttribute('aria-invalid');
        error.hidden = true;
      });
      form.addEventListener('submit', event => {
        event.preventDefault();
        void saveDraft();
      });
      formHost.replaceChildren(form);
      body.focus();
    }

    function fail(reason, control) {
      draft.controls.error.textContent = reason;
      draft.controls.error.hidden = false;
      control?.setAttribute('aria-invalid', 'true');
      control?.focus();
      return false;
    }

    function closeForm(saved = false) {
      const focus = draft?.origin;
      if (draft?.resumed) {
        draft.resumed.closed = true;
        draft.resumed.saved = saved === true;
      }
      draft = null;
      formHost.replaceChildren();
      if (duplicate) duplicate.disabled = false;
      focus?.focus();
    }

    async function submitDraft() {
      const { controls, walkId, sectionId, cardId, body, pinId } = draft;
      const result = validateValue('body', body);
      if (!result.ok) return fail(result.reason, controls.body);
      if (!pinId) return fail('同じ地図セットのピンを選んでください。', controls.picker);
      controls.error.hidden = true;
      controls.save.disabled = controls.cancel.disabled = controls.map.disabled = controls.body.disabled = controls.picker.disabled = true;
      let discovery;
      try {
        discovery = await saveDiscovery(repository, { walkId, sectionId, cardId, body: result.value }, pinId);
      } catch (error) {
        if (signal.aborted) return false;
        return fail(error instanceof DiscoveryError ? error.message :
          '発見を保存できませんでした。入力を保持しています。もう一度お試しください。');
      } finally {
        controls.save.disabled = controls.cancel.disabled = controls.map.disabled = controls.body.disabled = false;
        controls.picker.disabled = controls.fixedPin;
      }
      if (signal.aborted) return true;
      data.discoveries.push(discovery);
      renderDiscoveries();
      closeForm(true);
      notice.textContent = '発見を保存しました。';
      setStorageStatus(true);
      return true;
    }

    function saveDraft() {
      if (pending) return pending;
      if (!draft) return Promise.resolve(true);
      pending = submitDraft().finally(() => { pending = null; });
      return pending;
    }

    function noteButton(row) {
      const trigger = button('発見を追記', () => {
        if (pending) return;
        if (draft?.body.trim()) {
          draft.controls.body.focus();
          return;
        }
        showForm(row);
        draft.origin = trigger;
      });
      trigger.setAttribute('aria-label', `${displayName(row.sectionName)} ／ ${cardName(row)}の発見を追記`);
      return trigger;
    }

    function rowList(rows, renderRow, emptyText) {
      return rows.length ? element('ol', { className: 'planning-list review-list' }, ...rows.map(renderRow)) :
        element('p', { className: 'muted' }, emptyText);
    }

    function outcome(row) {
      const actual = row.actualOrder ? `実績 ${row.actualOrder}番・${row.record.actualMinutes} 分` : statusLabels[row.status];
      return element('li', {},
        element('strong', {}, `${displayName(row.sectionName)} ／ ${cardName(row)}`),
        element('p', {}, `${displayName(row.optionName)}・予定 ${row.card.plannedMinutes ?? '—'} 分 ／ ${actual}`),
        row.actualOptionName && row.actualOptionName !== row.optionName ? element('p', {}, `記録時の案　${row.actualOptionName}`) : null,
        row.pin ? element('p', {}, `場所　${row.pin.name}`) : null,
        row.record?.reason ? element('p', { className: 'map-note' }, `理由　${row.record.reason}`) : null,
        row.record?.note ? element('p', { className: 'map-note' }, `メモ　${row.record.note}`) : null,
        noteButton(row));
    }

    const discoveries = element('div');
    function renderDiscoveries() {
      const found = data.discoveries.filter(item => item.walkId === walk.id)
        .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
      discoveries.replaceChildren(rowList(found, item => element('li', {},
        element('strong', {}, pins.find(pin => pin.id === item.pinId)?.name ?? 'ピン'),
        element('p', { className: 'map-note' }, item.body), date(item.recordedAt)), '発見の記録はまだありません。'));
    }
    renderDiscoveries();

    outlet.append(staleNotice, notice,
      element('section', { className: 'editor-card planning-panel' },
        element('h2', {}, walk.status === 'completed' ? '散歩が完了しました' : '散歩を途中終了しました'),
        element('p', {}, date(walk.startedAt), ' 〜 ', date(walk.endedAt)),
        element('p', {}, `開始時の予定 ${summary.plannedMinutes} 分 ／ 累計実績 ${summary.actualMinutes} 分`),
        actions(plan ? link('元の計画を開く', { screen: 'plan', id: plan.id }) : null,
          duplicate, button('発見の地図を開く', () => void router.navigate({ screen: 'mapset', id: mapId },
            { context: { returnRoute: route } })))),
      formHost,
      element('div', { className: 'review-columns' },
        element('section', { className: 'editor-card planning-panel' }, element('h2', {}, '開始時の予定順'),
          rowList(summary.planned, outcome, '予定された合図はありません。')),
        element('section', { className: 'editor-card planning-panel' }, element('h2', {}, '実際の立ち寄り順'),
          rowList(summary.actual, row => element('li', {},
            `${displayName(row.sectionName)} ／ ${cardName(row)} ／ ${row.record.actualMinutes} 分`,
            element('p', {}, row.plannedOrder ? `開始時の予定 ${row.plannedOrder}番` : '代替案で追加')), '実行済みの合図はありません。'))),
      element('section', { className: 'editor-card planning-panel' }, element('h2', {}, '代替案で追加された合図'),
        rowList(summary.added, outcome, '追加の合図はありません。')),
      element('section', { className: 'editor-card planning-panel' }, element('h2', {}, '案の切り替え履歴'),
        rowList(summary.switches, record => element('li', {},
          `${displayName(record.sectionName)} ／ ${record.fromName} → ${record.toName}　`, date(record.recordedAt),
          record.reason ? element('p', { className: 'map-note' }, `理由　${record.reason}`) : null), '切り替えはありません。')),
      element('section', { className: 'editor-card planning-panel' }, element('h2', {}, 'この散歩の発見'), discoveries));

    const resumed = navigationContext?.discoveryDraft;
    if (resumed && !resumed.closed && !resumed.saved) {
      const row = [...summary.planned, ...summary.added].find(item =>
        item.sectionId === resumed.sectionId && item.cardId === resumed.cardId);
      if (row) {
        resumed.pinId = navigationContext.pinId ?? resumed.pinId;
        showForm(row, resumed);
      }
    }
  },
};
