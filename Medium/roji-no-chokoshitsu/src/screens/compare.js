import { adoptOption, PlanEditError, readPlanGraph } from '../data/plan-edits.js';
import { compareOptions, displayName } from '../domain/plan.js';
import { element } from '../ui/forms.js';
import { companionResults, remainingText, stopsList, targetText, valueText, warnings } from '../ui/itinerary.js';
import { button, confirmPlanning, issueList, select } from '../ui/planning.js';

export const compareScreen = {
  async mount({ outlet, repository, route, router, signal, setTitle, setBackRoute, setStorageStatus, navigationContext }) {
    const { graph, revision } = await readPlanGraph(repository, route.id);
    if (signal.aborted) return;
    const back = { screen: 'plan', id: route.id };
    setBackRoute(back, '計画編集へ戻る');
    if (!graph) {
      setTitle('計画が見つかりません');
      return;
    }
    setTitle(`${displayName(graph.plan.name)} ／ 案の比較`);
    if (!graph.sections.length) {
      outlet.append(element('p', { className: 'empty-history' }, '計画編集で区間を追加してください。'));
      return;
    }
    let sectionId = graph.sections.find(item => item.id === navigationContext?.sectionId)?.id ?? graph.sections[0].id;
    const chooser = select('compare-section', '比較する区間',
      graph.sections.map(item => [item.id, displayName(item.name)]), sectionId, value => {
        sectionId = value;
        error.hidden = true;
        render();
      });
    const columns = element('div', { className: 'comparison-grid', role: 'region', 'aria-label': '候補の比較', tabindex: '0' });
    const error = element('p', { className: 'message message-error', role: 'alert', hidden: '' });
    const reload = button('保存済みの内容を読み直す', () => void router.navigate(route, { reload: true, context: { sectionId } }));
    const changed = element('div', { className: 'message update-notice', hidden: '' },
      element('p', { role: 'status' }, '保存データが更新されました。'), reload);
    let busy = false;
    let observed = revision;
    const unsubscribe = repository.subscribe(next => {
      observed = Math.max(observed, next);
      if (!busy && observed > revision) changed.hidden = false;
    });
    signal.addEventListener('abort', unsubscribe, { once: true });
    outlet.append(element('p', { className: 'planning-intro' }, '他の区間には採用中の案を使い、散歩全体の条件を判定します。'),
      chooser.node, changed, error, columns);
    render();

    function render() {
      setBackRoute(back, '計画編集へ戻る', { sectionId });
      chooser.control.disabled = busy;
      const section = graph.sections.find(item => item.id === sectionId);
      const cards = compareOptions(graph, sectionId).map(candidate => {
        const { option, totals, evaluation, issues } = candidate;
        const selected = option.id === section.selectedOptionId;
        const adopt = button(selected ? '採用中' : 'この案を採用', () => void choose(candidate),
          { primary: true, disabled: busy || selected || !candidate.ok });
        adopt.id = `adopt-${option.id}`;
        return element('article', { className: 'editor-card planning-panel comparison-option' },
          element('header', {},
            element('p', { className: 'muted' }, option.id === section.normalOptionId ? '通常案' : '代替案'),
            element('h2', {}, displayName(option.name)),
            selected ? element('span', { className: 'badge badge-active' }, '採用中') : null),
          element('dl', { className: 'comparison-metrics' },
            element('dt', {}, '行動点'), element('dd', { className: totals.remainingPoints < 0 ? 'planning-warning' : '' },
              remainingText(totals.remainingPoints), element('span', { className: 'muted' },
                `使用 ${valueText(totals.points, '点')} ／ 上限 ${valueText(totals.pointLimit, '点')}`)),
            element('dt', {}, '区間の所要時間'), element('dd', {}, valueText(totals.minutes, '分')),
            element('dt', {}, '全体の所要時間'), element('dd', {}, valueText(evaluation.totalMinutes, '分')),
            element('dt', {}, '目標時間'), element('dd', { className: evaluation.targetRemainingMinutes < 0 ? 'planning-warning' : '' }, targetText(evaluation))),
          element('section', {}, element('h3', {}, 'この区間の立ち寄り先'), stopsList(totals.stops)),
          element('section', {}, element('h3', {}, '全区間の同行者条件'), companionResults(evaluation)),
          issues.length ? element('section', { className: 'planning-blockers' },
            element('h3', {}, '採用前に確認する項目'), issueList(graph, issues)) : null,
          adopt);
      });
      columns.replaceChildren(...cards);
    }

    async function choose(candidate) {
      if (busy || !candidate.ok) return;
      const selection = sectionId;
      busy = true;
      error.hidden = true;
      try {
        const messages = warnings(candidate.evaluation);
        if (messages.length && !await confirmPlanning('採用前の確認',
          element('ul', { className: 'planning-list' }, ...messages.map(message => element('li', {}, message))), '確認して採用')) return;
        if (signal.aborted) return;
        render();
        await adoptOption(repository, graph, selection, candidate.option.id);
        if (signal.aborted) return;
        setStorageStatus(true);
        await router.navigate(back, { context: { sectionId: selection } });
      } catch (failure) {
        if (signal.aborted) return;
        if (failure.conflict) changed.hidden = false;
        error.textContent = failure instanceof PlanEditError ? failure.message : '案を採用できませんでした。もう一度お試しください。';
        error.hidden = false;
      } finally {
        busy = false;
        if (!signal.aborted) {
          if (observed > revision) changed.hidden = false;
          render();
          document.getElementById(`adopt-${candidate.option.id}`)?.focus();
        }
      }
    }
  },
};
