import { ALL, CALL_TYPES } from '../core/model.js';
import { SCREENS } from '../core/router.js';
import { button, element, linkTo } from '../ui/elements.js';
import { createClipControls } from '../ui/timeline.js';

export function clipTitle(catalog, clip) {
  return `${catalog.getBird(clip.birdId).name}・${CALL_TYPES[clip.callType]}`;
}
function soundSymbol() {
  const symbol = element('span', 'bird-symbol');
  symbol.setAttribute('aria-hidden', 'true');
  symbol.append(...Array.from({ length: 4 }, () => element('i')));
  return symbol;
}

function catalogHero() {
  const hero = element('section', 'hero');
  const copy = element('div', 'hero-copy');
  copy.append(
    element('h1', '', SCREENS.catalog),
    element('p', '', '散歩で出会う鳥の声。音の高さ、鳴く間隔、節の繰り返しに耳をすませると、鳥を見分ける手がかりが見つかります。'),
  );
  const mark = element('div', 'sound-mark');
  mark.setAttribute('aria-hidden', 'true');
  const heights = [
    3, 7, 12, 23, 39, 65, 83, 68, 44, 23, 12, 6, 8, 19, 39, 53, 42, 28, 12,
    6, 4, 5, 11, 31, 59, 83, 100, 71, 47, 27, 11, 8, 13, 24, 37, 62, 78, 53,
    35, 20, 9, 4, 6, 13, 25, 43, 29, 15, 7, 3,
  ];
  for (const height of heights) {
    const bar = element('i');
    bar.style.setProperty('--height', `${height}%`);
    bar.style.setProperty('--density', String(0.25 + height / 145));
    mark.append(bar);
  }
  hero.append(copy, mark);
  return hero;
}

function overviewPanel(title) {
  const panel = element('section', 'panel');
  const heading = element('div', 'panel-heading');
  heading.append(element('h2', '', title));

  panel.append(heading);
  return panel;
}
export function showCatalog({ main, route, catalog, session, player }) {
  const overview = element('div', 'overview catalog-overview');
  const birds = overviewPanel('収録している鳥');
  const filter = element('label', 'stack-field');
  const environments = element('select', 'field-control');
  for (const { environmentId, name } of [{ environmentId: ALL, name: 'すべて' }, ...catalog.environments]) {
    const option = element('option', '', name);
    option.value = environmentId;
    environments.append(option);
  }
  environments.value = session.state.catalog.environmentId;
  filter.append(element('span', '', '環境'), environments);
  const results = element('div', 'catalog-results');
  birds.append(filter, results);

  const bird = catalog.getBird(route.birdId);
  function renderList() {
    const selected = environments.value;
    session.state.catalog.environmentId = selected;
    const matching = catalog.birds.filter(entry => selected === ALL || entry.environmentIds.includes(selected));
    const count = matching.reduce((total, entry) => total + catalog.getClipsForBird(entry.birdId).length, 0);
    const summary = element('p', 'count', `${matching.length}種・${count}音声`);
    summary.setAttribute('role', 'status');
    results.replaceChildren(summary);
    if (!matching.length) {
      results.append(
        element('p', '', 'この環境に該当する鳥はいません。'),
        button('絞り込みを解除', () => {
          environments.value = ALL;
          renderList();
          environments.focus();
        }),
      );
      return;
    }

    const list = element('ul', 'bird-list');
    for (const entry of matching) {
      const row = element('li');
      const link = linkTo({ screen: 'catalog', birdId: entry.birdId }, 'bird-link');
      if (entry === bird) link.setAttribute('aria-current', 'page');
      const text = element('span');
      text.append(element('strong', '', entry.name), element('small', '', habitatNames(entry)));
      const count = element('span', 'count', `${catalog.getClipsForBird(entry.birdId).length}音声`);
      link.append(soundSymbol(), text, count);
      row.append(link);
      list.append(row);
    }
    results.append(list);
  }
  function habitatNames(entry) {
    return entry.environmentIds.map(id => catalog.getEnvironment(id).name).join('・');
  }
  renderList();
  environments.addEventListener('change', renderList);
  overview.append(birds);

  if (!bird) {
    const habitats = overviewPanel('収録環境');
    const list = element('ul', 'habitat-list');
    for (const { environmentId, name } of catalog.environments) {
      const row = element('li');
      const count = catalog.birds.filter(entry => entry.environmentIds.includes(environmentId)).length;
      row.append(element('span', '', name), element('span', 'count', `${count}種`));
      list.append(row);
    }
    habitats.append(list);
    overview.append(habitats);
    main.append(catalogHero(), overview);
    return;
  }

  const detail = element('section', 'panel bird-detail');
  detail.append(
    linkTo({ screen: 'catalog' }, 'back-link', '← 声の図鑑へ'),
    element('h1', '', bird.name),
    element('p', 'bird-habitats', habitatNames(bird)),
    element('h2', '', '音声例'),
  );

  const dialog = element('dialog', 'leave-dialog');
  dialog.setAttribute('aria-labelledby', 'replace-title');
  const replaceTitle = element('h2', '', '入れ替える枠を選択');
  replaceTitle.id = 'replace-title';
  const slotActions = element('div', 'dialog-actions');
  dialog.append(replaceTitle, element('p', '', 'AとBの両方に音声が入っています。'), slotActions);
  let pending = false;

  async function addClip(clip, trigger, replaceSlot) {
    if (pending) return;
    pending = true;
    try {
      const result = await session.openComparison({
        clipIds: [clip.clipId],
        origin: { route, label: '図鑑に戻る' },
        replaceSlot,
      });
      if (result.code !== 'slot-required') return;
      slotActions.replaceChildren();
      for (const [index, clipId] of result.clipIds.entries()) {
        const label = `${index === 0 ? 'A' : 'B'}　${clipTitle(catalog, catalog.getClip(clipId))}を入れ替え`;
        slotActions.append(button(label, () => {
          dialog.close();
          void addClip(clip, trigger, index);
        }));
      }
      const cancel = button('キャンセル', () => dialog.close());
      cancel.autofocus = true;
      slotActions.append(cancel);
      dialog.addEventListener('close', () => {
        if (trigger.isConnected) trigger.focus();
      }, { once: true });
      dialog.showModal();
    } finally {
      pending = false;
    }
  }

  const disposers = [];
  const clips = catalog.getClipsForBird(bird.birdId);
  for (const [type, name] of Object.entries(CALL_TYPES)) {
    const examples = clips.filter(clip => clip.callType === type);
    if (!examples.length) continue;
    const group = element('section', 'clip-group');
    group.append(element('h3', '', name));
    for (const clip of examples) {
      const example = element('section', 'clip-card');
      const title = clipTitle(catalog, clip);
      const ui = createClipControls({ player, clip, title, allowLoop: true });
      const add = button('聞き比べに追加', () => void addClip(clip, add));
      add.setAttribute('aria-label', `${title}を聞き比べに追加`);
      if (examples.length > 1) example.append(element('h4', '', title));
      example.append(ui.controls, add);
      group.append(example);
      disposers.push(ui.dispose);
    }
    detail.append(group);
  }
  overview.prepend(detail);
  main.append(overview, dialog);
  return () => {
    for (const dispose of disposers) dispose();
  };
}
