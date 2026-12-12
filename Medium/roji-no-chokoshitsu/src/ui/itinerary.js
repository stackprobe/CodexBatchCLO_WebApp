import { cardLabels, displayName } from '../domain/plan.js';
import { element } from './forms.js';

export const valueText = (value, unit) => value == null ? '算出不可' : `${value} ${unit}`;
export const locationText = item => [item.sectionName, item.optionName, item.heading].map(displayName).join(' ／ ');

const statuses = {
  strict: '守りたい条件に未適合',
  preferred: '希望に未適合',
  unavailable: '算出不可',
  noRest: '休憩予定なし',
  pass: '適合',
};

export function targetText(evaluation) {
  const { targetMinutes, targetRemainingMinutes } = evaluation;
  if (targetMinutes == null) return '目標時間なし';
  if (targetRemainingMinutes == null) return `目標 ${targetMinutes} 分 ／ 算出不可`;
  if (targetRemainingMinutes < 0) return `目標 ${targetMinutes} 分 ／ ${-targetRemainingMinutes} 分超過`;
  return `目標 ${targetMinutes} 分 ／ 残り ${targetRemainingMinutes} 分`;
}

export function remainingText(points) {
  return points == null ? '算出不可' : points < 0 ? `${-points} 点不足` : `残り ${points} 点`;
}

export function stopsList(stops) {
  if (!stops.length) return element('p', { className: 'muted' }, '立ち寄り予定なし');
  return element('ul', { className: 'planning-list' }, ...stops.map(item =>
    element('li', {}, `${item.pinName ?? 'ピン未入力'} ／ ${displayName(item.heading)}（${cardLabels[item.kind] ?? '種別未入力'}・${valueText(item.minutes, '分')}）`)));
}

export function companionResults(evaluation, { showPhases = false, noRestLabel = statuses.noRest } = {}) {
  if (!evaluation.companions.length) return element('p', { className: 'muted' }, '同行者なし');
  return element('div', { className: 'planning-results' }, ...evaluation.companions.map(companion => {
    const conditions = companion.conditions.filter(item => item.status !== 'unconfigured');
    return element('section', { className: 'planning-result' },
      element('h4', {}, displayName(companion.displayName)),
      conditions.length ? element('ul', { className: 'planning-list' }, ...conditions.map(condition => {
        const warning = ['strict', 'preferred', 'unavailable'].includes(condition.status);
        const details = condition.key === 'walking' ? condition.violations : condition.checks;
        return element('li', {},
          element('p', { className: warning ? 'planning-warning' : '' },
            `${condition.label} ${condition.limit} 分 ／ ${condition.status === 'noRest' ? noRestLabel : statuses[condition.status]}`),
          condition.status !== 'noRest' ? element('p', { className: 'muted' },
            `${condition.key === 'rest' ? '最短' : '最大'} ${valueText(condition.minutes, '分')}`) : null,
          details.length ? element('ul', { className: 'planning-list' }, ...details.map(check => {
            const violated = condition.violations.includes(check);
            return element('li', { className: violated ? 'planning-warning' : '' },
              `${showPhases ? (check.phase === 'actual' ? '実績：' : '予定：') : ''}${locationText(check)}（${valueText(check.minutes, '分')}${violated ? '・未適合' : ''}）`);
          })) : null);
      })) : element('p', { className: 'muted' }, '条件なし'),
      element('p', { className: 'planning-interest' }, '興味タグの一致'),
      companion.interests.length ? element('ul', { className: 'planning-list' },
        ...companion.interests.map(match => element('li', {}, `${locationText(match)}（${match.tags.join('、')}）`))) :
        element('p', { className: 'muted' }, '該当カードなし'));
  }));
}

export function warnings(evaluation) {
  const lines = [];
  if (evaluation.targetRemainingMinutes < 0) lines.push(targetText(evaluation));
  for (const companion of evaluation.companions) {
    for (const condition of companion.conditions) {
      if (!['strict', 'preferred', 'noRest'].includes(condition.status)) continue;
      const prefix = `${displayName(companion.displayName)} ／ ${condition.label} ${condition.limit} 分 ／ ${statuses[condition.status]}`;
      if (!condition.violations.length) lines.push(prefix);
      for (const check of condition.violations) lines.push(`${prefix} ／ ${locationText(check)}（${check.minutes} 分）`);
    }
  }
  return lines;
}
