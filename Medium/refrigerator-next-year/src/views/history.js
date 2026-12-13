import { formatQuantity } from '../domain/validation.js';

export function historyRoute(sessionId) {
  return '#/history/' + encodeURIComponent(sessionId);
}

function appendUsage(list, rows) {
  for (const row of rows) {
    const item = document.createElement('li');
    item.textContent = row.name + ' ' + formatQuantity(row.quantity100, row.unit);
    list.append(item);
  }
}

function recordedDate(record) {
  const date = document.createElement('time');
  date.dateTime = record.recordedLocalDate;
  date.textContent = record.recordedLocalDate;
  return date;
}

export function renderHistory(root, records) {
  root.innerHTML = `
    <div class="page-heading">
      <h1 tabindex="-1">履歴</h1>
      <a class="button secondary" href="#/">ホームに戻る</a>
    </div>
    <section class="panel">
      <p data-empty>食後の記録を確定すると、ここに表示されます。</p>
      <ul class="inventory-list"></ul>
    </section>`;
  if (!records.length) return;
  root.querySelector('[data-empty]').hidden = true;
  const list = root.querySelector('ul');
  for (const record of [...records].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))) {
    const item = document.createElement('li');
    item.className = 'inventory-row';
    const title = document.createElement('h2');
    title.textContent = record.actualDishName;
    const summary = document.createElement('div');
    summary.append(title, recordedDate(record));
    const link = document.createElement('a');
    link.className = 'button secondary';
    link.href = historyRoute(record.sessionId);
    link.textContent = '記録を見る';
    link.setAttribute('aria-label', record.recordedLocalDate + ' ' + record.actualDishName + 'の記録を見る');
    item.append(summary, link);
    list.append(item);
  }
}

export function renderHistoryDetail(root, record) {
  const { confirmedMenu } = record;
  const hero = confirmedMenu.plannedUsage.find(row => row.ingredientId === confirmedMenu.heroIngredientId);
  root.innerHTML = `
    <div class="page-heading">
      <div><h1 tabindex="-1">食後の記録</h1><p data-recorded-date></p><p data-hero></p></div>
      <a class="button secondary" href="#/history">履歴に戻る</a>
    </div>
    <div class="cards-column">
      <div class="cards-layout">
        <section class="panel cards-panel">
          <h2>確定献立</h2><p data-menu-name></p><p data-menu-details></p>
          <h3>予定使用量</h3><ul class="menu-list" data-planned></ul>
        </section>
        <section class="panel cards-panel">
          <h2>実際の料理</h2><p data-dish></p>
          <h3>使用量</h3><ul class="menu-list" data-actual></ul>
          <h3>ひとことメモ</h3><p class="meal-note" data-note></p>
        </section>
      </div>
      <section class="panel cards-panel" data-message></section>
    </div>`;
  root.querySelector('[data-recorded-date]').append(recordedDate(record));
  if (hero) root.querySelector('[data-hero]').textContent = '主役 ／ ' + hero.name;
  root.querySelector('[data-menu-name]').textContent = confirmedMenu.name;
  root.querySelector('[data-menu-details]').textContent = confirmedMenu.minutes + '分 ／ ' + confirmedMenu.equipment;
  root.querySelector('[data-dish]').textContent = record.actualDishName;
  root.querySelector('[data-note]').textContent = record.note || 'メモはありません。';
  appendUsage(root.querySelector('[data-planned]'), confirmedMenu.plannedUsage);
  appendUsage(root.querySelector('[data-actual]'), record.actualUsage);
  return root.querySelector('[data-message]');
}
