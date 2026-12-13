import { REVIEW_STATUSES, formatLocalDateTime, parsePairKey } from '../core/model.js';
import { button, element, linkTo } from '../ui/elements.js';
import { clipTitle } from './catalog.js';

const reviewRoute = { screen: 'review' };
const practiceRoute = { screen: 'practice' };
const observationsRoute = { screen: 'observations' };

const newestFirst = field => (a, b) => Date.parse(b[field]) - Date.parse(a[field]);

function dateLine(label, value) {
  const line = element('p', 'feedback', label);
  const time = element('time', '', formatLocalDateTime(value));
  time.dateTime = value;
  line.append(time);
  return line;
}

function pairTitle(catalog, clipIds) {
  return clipIds.map(id => {
    const clip = catalog.getClip(id);
    return clip ? clipTitle(catalog, clip) : '音声例なし';
  }).join(' ＋ ');
}

function reviewSection(title, emptyMessage, emptyRoute, emptyLabel, renderItem) {
  const section = element('section', 'panel review-section');
  const heading = element('h2', '', title);
  heading.tabIndex = -1;
  const count = element('p', 'count');
  count.setAttribute('role', 'status');
  const header = element('div', 'panel-heading');
  header.append(heading, count);
  const content = element('div', 'review-content');
  section.append(header, content);
  let lastItems;

  return {
    section,
    update(items) {
      const signature = JSON.stringify(items);
      if (signature === lastItems) return;
      lastItems = signature;
      const hadFocus = content.contains(document.activeElement);
      count.textContent = `${items.length}件`;
      if (items.length) {
        const list = element('ul', 'review-list');
        list.append(...items.map(renderItem));
        content.replaceChildren(list);
      } else {
        content.replaceChildren(
          element('p', '', emptyMessage),
          linkTo(emptyRoute, 'button', emptyLabel),
        );
      }
      if (hadFocus) heading.focus();
    },
  };
}

export function showReview({ main, catalog, store, session, router }) {
  const heading = element('header', 'page-heading');
  heading.append(element('h1', '', '今日の復習'));

  const needsReview = reviewSection('要復習の組み合わせ', '要復習の組み合わせはありません。',
    practiceRoute, '耳の練習を開く', record => {
      const { pairKey } = record;
      const clipIds = parsePairKey(pairKey);
      const title = pairTitle(catalog, clipIds);
      const missing = clipIds.some(id => !catalog.getClip(id));
      const canRetry = !missing && catalog.getPromptsForPair(pairKey).length > 0;
      const item = element('li', 'review-item');
      const compare = button('聞き比べ', () => void session.openComparison({
        clipIds, origin: { route: reviewRoute, label: '復習に戻る' },
      }));
      compare.setAttribute('aria-label', `${title}を聞き比べ`);
      compare.disabled = missing;
      const retry = button('再挑戦', () => void router.navigate({ ...practiceRoute, pairKey }, {
        beforeRender: () => session.state.practice.retries.delete(pairKey),
      }), 'button button-primary');
      retry.setAttribute('aria-label', `${title}に再挑戦`);
      retry.disabled = !canRetry;
      const actions = element('div', 'control-row');
      actions.append(compare, retry);
      item.append(element('h3', '', title), dateLine('直近の誤り　', record.lastMissAt), actions);
      if (missing) {
        item.append(element('p', 'feedback', '音声例が不足しているため、聞き比べと再挑戦は利用できません。'));
      } else if (!canRetry) {
        item.append(element('p', 'feedback', 'この組み合わせの再挑戦用の問題はありません。'));
      }
      return item;
    });

  const pending = reviewSection('保留中の観察', '保留中の観察はありません。',
    observationsRoute, '観察ノートを開く', record => {
      const item = element('li', 'review-item');
      const environment = catalog.getEnvironment(record.environmentId)?.name ?? '環境不明';
      const detail = linkTo({ ...observationsRoute, observationId: record.observationId }, 'button', '観察詳細を開く');
      detail.setAttribute('aria-label', `${formatLocalDateTime(record.observedAt)}の観察詳細を開く`);
      item.append(
        dateLine('観察日時　', record.observedAt),
        element('p', '', `${environment}・候補 ${record.candidateClipIds.length}件`),
      );
      if (record.candidateClipIds.some(id => !catalog.getClip(id))) {
        item.append(element('p', 'feedback', '候補に音声例なしの項目があります。'));
      }
      item.append(detail);
      return item;
    });

  const achieved = reviewSection('聞き分け達成の履歴', '達成した組み合わせはありません。',
    practiceRoute, '耳の練習を開く', record => {
      const item = element('li', 'review-item');
      item.append(
        element('h3', '', pairTitle(catalog, parsePairKey(record.pairKey))),
        dateLine('直近の達成　', record.lastAchievedAt),
        element('p', '', `現在の状態　${REVIEW_STATUSES[record.status]}`),
      );
      return item;
    });

  main.append(heading, needsReview.section, pending.section, achieved.section);
  function update({ data }) {
    needsReview.update(data.pairReviews.filter(item => item.status === 'needs-review').sort(newestFirst('lastMissAt')));
    pending.update(data.observations.filter(item => item.status === 'pending').sort(newestFirst('observedAt')));
    achieved.update(data.pairReviews.filter(item => item.lastAchievedAt).sort(newestFirst('lastAchievedAt')));
  }
  update(store.getSnapshot());
  return store.subscribe(update);
}
