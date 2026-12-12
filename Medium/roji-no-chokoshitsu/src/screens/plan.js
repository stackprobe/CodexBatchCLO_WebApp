import { readPlanGraph } from '../data/plan-edits.js';
import { startWalk, WalkError } from '../domain/walk.js';
import { cardKinds, createRecord, validateValue } from '../data/schema.js';
import {
  addCardReference, cardLabels, displayName, editableCard, observationFields, optionIds, readTags, validateStart,
} from '../domain/plan.js';
import { element } from '../ui/forms.js';
import { companionResults, remainingText, targetText, valueText, warnings } from '../ui/itinerary.js';
import { actions, button, confirmPlanning, editField, issueList, link, mountPlanningEditor, select } from '../ui/planning.js';

function move(list, id, step) {
  const index = list.indexOf(id);
  const target = index + step;
  [list[index], list[target]] = [list[target], list[index]];
}

function orderButtons(list, id, change, prefix) {
  return [-1, 1].map(step => {
    const index = list.indexOf(id);
    const direction = step < 0 ? '上へ' : '下へ';
    const control = button(direction, () => { move(list, id, step); change(control.id); },
      { disabled: index + step < 0 || index + step >= list.length });
    control.id = `${prefix}-${step < 0 ? 'up' : 'down'}-${id}`;
    control.setAttribute('aria-label', `${prefix === 'section' ? '区間' : 'カード'} ${index + 1} を${direction}移動`);
    return control;
  });
}

function nextOrdinal(records, prefix) {
  let ordinal = 1;
  while (records.some(item => item.name === `${prefix} ${ordinal}`)) ordinal++;
  return ordinal;
}

export const planScreen = {
  async mount(context) {
    const { outlet, repository, route, router, setTitle, signal, navigationContext } = context;
    const loaded = await readPlanGraph(repository, route.id);
    if (signal.aborted) return;
    if (!loaded.graph) {
      setTitle('計画が見つかりません');
      outlet.textContent = 'ホームから計画を選び直してください。';
      return;
    }
    const resume = navigationContext?.planning;
    const pending = resume && !resume.used ? resume : null;
    if (pending) pending.used = true;
    let sectionId = pending?.sectionId ?? navigationContext?.sectionId;
    let optionId = pending?.optionId;
    let cardId = pending?.cardId;
    let graph;
    let summary;
    let busy = false;
    const controls = new Map();
    const status = element('p', { role: 'status', className: 'muted' });
    const compare = button('案を比較', () => void router.navigate({ screen: 'compare', id: route.id }, { context: { sectionId } }));
    outlet.append(element('nav', { className: 'plan-tools actions', 'aria-label': '計画の編集' },
      link('地図', { screen: 'map', id: route.id }), link('同行者', { screen: 'companions', id: route.id }), compare));
    const editor = mountPlanningEditor(context, loaded, { scope: 'plan', pending, draw, openIssue });
    if (pending && navigationContext.pinId && editor.value.pins.some(pin => pin.id === navigationContext.pinId)) {
      graph = editor.value;
      const option = graph.options.find(item => item.id === optionId);
      if (option?.cardIds.includes(cardId)) setCard('pinId', navigationContext.pinId);
    }
    editor.refresh();
    if (pending) document.getElementById('card-pinId')?.focus();

    function currentSection() { return graph.sections.find(item => item.id === sectionId); }
    function currentOption() { return graph.options.find(item => item.id === optionId); }
    function cardById(id) { return graph.cards.find(item => item.id === id); }

    function setCard(key, value) {
      const card = cardById(cardId);
      if (JSON.stringify(card[key]) === JSON.stringify(value)) return;
      const wasRest = card.kind === 'rest';
      const edited = editableCard(graph, currentOption(), cardId);
      edited[key] = value;
      if (key === 'kind') {
        if (value === 'rest') edited.points = 0;
        else if (wasRest || edited.points == null) edited.points = 1;
      }
      if (edited.id !== cardId) {
        const row = document.getElementById(`card-row-${cardId}`);
        cardId = edited.id;
        if (row) row.replaceWith(cardRow(currentOption(), cardId));
      } else {
        const title = document.getElementById(`card-title-${cardId}`);
        if (title && (key === 'heading' || key === 'kind')) title.textContent = cardTitle(edited);
      }
    }

    function refresh(focus) {
      editor.refresh();
      if (focus) {
        const target = document.getElementById(focus);
        (target?.disabled ? target.parentElement.querySelector('button:not(:disabled)') : target)?.focus();
      }
    }

    function changed(focus) {
      editor.edited();
      refresh(focus);
    }

    function update() {
      editor.edited();
      status.textContent = '';
      renderSummary();
    }

    function showValues(record, definitions, prefix, write) {
      return definitions.map(([key, label, required, numeric]) => {
        const id = `${prefix}-${key}`;
        const control = editField({
          id, label, required, numeric, value: record[key],
          write(value) {
            write(key, value);
            const result = validateValue(key, value, { required });
            control.setError(result.ok ? null : result.reason);
            update();
          },
        });
        controls.set(id, control);
        const validation = validateValue(key, record[key], { required });
        if (!validation.ok) control.setError(validation.reason);
        return control.node;
      });
    }

    function cardTitle(card) {
      return card ? `${cardLabels[card.kind] ?? '種別未入力'} ／ ${displayName(card.heading)}` : 'カードが見つかりません';
    }

    function cardRow(option, id) {
      const card = cardById(id);
      const selected = button(cardTitle(card), () => { cardId = id; refresh(card ? 'card-heading' : `card-title-${id}`); });
      selected.id = `card-title-${id}`;
      selected.setAttribute('aria-pressed', id === cardId);
      return element('li', { className: 'planning-order-row', id: `card-row-${id}` }, selected, actions(
        ...orderButtons(option.cardIds, id, changed, 'card'),
        button('削除', () => {
          option.cardIds.splice(option.cardIds.indexOf(id), 1);
          if (cardId === id) cardId = null;
          changed('add-card');
        })));
    }

    function draw(container, value) {
      graph = value;
      controls.clear();
      setTitle(displayName(graph.plan.name));
      sectionId = currentSection()?.id ?? graph.sections[0]?.id;
      const section = currentSection();
      optionId = section && optionIds(section).includes(optionId) ? optionId : section?.selectedOptionId;
      const option = currentOption();
      cardId = option?.cardIds.includes(cardId) ? cardId : option?.cardIds[0];
      compare.disabled = !section;
      const appendSection = button('区間を追加', () => {
        const section = createRecord('sections', { planId: graph.plan.id }, { ordinal: nextOrdinal(graph.sections, '区間') });
        const normal = createRecord('options', { sectionId: section.id });
        section.normalOptionId = normal.id;
        section.selectedOptionId = normal.id;
        graph.sections.push(section);
        graph.options.push(normal);
        graph.plan.sectionIds.push(section.id);
        sectionId = section.id;
        changed('section-name');
      });
      appendSection.id = 'add-section';
      summary = element('section', { className: 'editor-card planning-panel planning-summary' });
      container.replaceChildren(
        element('section', { className: 'editor-card planning-panel' },
          element('h2', {}, '基本情報'),
          element('div', { className: 'planning-pair' },
            ...showValues(graph.plan, [['name', '計画名', true], ['targetMinutes', '目標時間（分）', false, true]], 'plan',
              (key, text) => { graph.plan[key] = text; if (key === 'name') setTitle(displayName(text)); }))),
        element('div', { className: 'planning-workspace' },
          element('section', { className: 'editor-card planning-panel' },
            element('h2', {}, '区間の順序'),
            graph.plan.sectionIds.length ? element('ol', { className: 'planning-order' }, ...graph.plan.sectionIds.map(id => {
              const item = graph.sections.find(section => section.id === id);
              const selected = button(displayName(item?.name), () => { sectionId = id; refresh(`section-title-${id}`); });
              selected.id = `section-title-${id}`;
              selected.setAttribute('aria-pressed', id === sectionId);
              return element('li', { className: 'planning-order-row' }, selected,
                actions(...orderButtons(graph.plan.sectionIds, id, changed, 'section')));
            })) : element('p', { className: 'muted' }, '区間はまだ登録されていません。'),
            actions(appendSection)),
          section ? sectionPanel(section, option) : null),
        summary,
        status);
      renderSummary();
    }

    function sectionPanel(section, option) {
      const details = showValues(section, [['name', '区間名', true], ['pointLimit', '行動点上限', true, true]], 'section',
        (key, value) => {
          section[key] = value;
          if (key === 'name') document.getElementById(`section-title-${section.id}`).textContent = displayName(value);
        });
      const choices = optionIds(section).flatMap(id => {
        const item = graph.options.find(option => option.id === id);
        return item ? [[id, `${displayName(item.name)}${id === section.selectedOptionId ? '（採用中）' : ''}`]] : [];
      });
      const picker = select('plan-option', '編集する案', choices, optionId, id => { optionId = id; refresh('plan-option'); });
      const addAlternative = source => {
        const ordinal = nextOrdinal(graph.options.filter(item => item.sectionId === section.id), '代替案');
        const alternative = createRecord('options', { sectionId: section.id, cardIds: [...(source?.cardIds ?? [])] },
          { alternative: true, ordinal });
        section.alternativeOptionIds.push(alternative.id);
        graph.options.push(alternative);
        optionId = alternative.id;
        changed('option-name');
      };
      return element('section', { className: 'editor-card planning-panel' },
        element('div', { className: 'section-heading' }, element('h2', {}, '区間の編集'),
          button('区間を削除', () => {
            graph.options = graph.options.filter(item => !optionIds(section).includes(item.id));
            graph.sections = graph.sections.filter(item => item.id !== section.id);
            graph.plan.sectionIds = graph.plan.sectionIds.filter(id => id !== section.id);
            sectionId = optionId = cardId = null;
            changed('add-section');
          })),
        element('div', { className: 'planning-pair' }, ...details), picker.node,
        actions(button('空の代替案を追加', () => addAlternative()), option && button('編集中の案を複製', () => addAlternative(option))),
        option ? optionPanel(section, option, picker.control) : null);
    }

    function optionPanel(section, option, optionControl) {
      const [name] = showValues(option, [['name', '案の名前', true]], 'option', (key, value) => {
        option[key] = value;
        optionControl.selectedOptions[0].textContent = `${displayName(value)}${option.id === section.selectedOptionId ? '（採用中）' : ''}`;
      });
      const add = button('カードを追加', () => {
        const card = createRecord('cards');
        graph.cards.push(card);
        cardId = addCardReference(graph, option, card).id;
        changed('card-heading');
      });
      add.id = 'add-card';
      const openCardIds = new Set(graph.options.flatMap(item => item.cardIds));
      const common = select('common-card', '共通カード', [['', '選択してください'],
        ...graph.cards.filter(card => openCardIds.has(card.id)).map(card => [card.id,
          `${cardTitle(card)}${option.cardIds.includes(card.id) ? '（同じ案に複製）' : ''}`])], '', () => {
        addCommon.disabled = !common.control.value;
      });
      const addCommon = button('選んだカードを追加', () => {
        const card = cardById(common.control.value);
        if (!card) return;
        cardId = addCardReference(graph, option, card).id;
        changed('card-heading');
      }, { disabled: true });
      const activeCard = cardById(cardId);
      return element('div', { className: 'planning-option' }, name,
        option.id !== section.normalOptionId ? actions(button('この代替案を削除', () => {
          graph.options = graph.options.filter(item => item.id !== option.id);
          section.alternativeOptionIds = section.alternativeOptionIds.filter(id => id !== option.id);
          if (section.selectedOptionId === option.id) section.selectedOptionId = section.normalOptionId;
          optionId = section.normalOptionId;
          changed('plan-option');
        })) : null,
        element('h3', {}, 'カードの順序'),
        option.cardIds.length ? element('ol', { className: 'planning-order' }, ...option.cardIds.map(id => cardRow(option, id))) :
          element('p', { className: 'muted' }, 'カード未登録'),
        actions(add), element('div', { className: 'planning-inline' }, common.node, addCommon),
        activeCard ? cardPanel(activeCard) : null);
    }

    function cardPanel(card) {
      const kind = select('card-kind', '種別', [['', '種別未入力'], ...cardKinds.map(key => [key, cardLabels[key]])],
        card.kind, value => { setCard('kind', value); changed('card-kind'); });
      const fields = [['heading', '見出し', true], ['plannedMinutes', '予定時間（分）', true, true]];
      if (card.kind !== 'rest') fields.push(['points', '使う行動点', true, true]);
      const pins = graph.pins.map(pin => [pin.id, pin.name]);
      const invalidPin = card.pinId && !pins.some(([id]) => id === card.pinId);
      const pin = select('card-pinId', card.kind === 'walk' ? 'ピン（任意）' : 'ピン（必須）',
        [['', '未入力'], ...pins, ...(invalidPin ? [[card.pinId, '無効なピン参照']] : [])], card.pinId,
        value => { setCard('pinId', value || null); changed('card-pinId'); });
      const chosen = graph.pins.find(item => item.id === card.pinId);
      const discoveries = chosen ? graph.discoveries.filter(item => item.pinId === chosen.id) : [];
      const tags = editField({ id: 'card-tags', label: '興味タグ（読点またはカンマで区切る）',
        value: card.interestTags.join('、'), write(value) { setCard('interestTags', readTags(value)); update(); } });
      return element('section', { className: 'planning-card-edit' }, element('h3', {}, '合図カードの編集'),
        kind.node, ...showValues(card, fields, 'card', setCard),
        card.kind === 'rest' ? element('p', { className: 'muted' }, '消費 0 点') : null,
        pin.node,
        invalidPin ? element('p', { className: 'field-error' }, 'この地図のピンを選び直してください。') :
          !chosen && card.kind !== 'walk' ? element('p', { className: 'field-error' }, 'ピンは未入力です。') : null,
        chosen?.note ? element('p', { className: 'map-note muted' }, chosen.note) : null,
        discoveries.length ? element('ul', { className: 'planning-list' },
          ...discoveries.map(item => element('li', {}, item.body))) : null,
        actions(button('地図でピンを選ぶ', () => {
          const planning = { ...editor.capture(), sectionId, optionId, cardId };
          const returnContext = { planning };
          void router.navigate({ screen: 'map', id: route.id }, {
            context: { pinPicker: { returnRoute: route, returnContext } }, resumeContext: returnContext,
          });
        })),
        ...showValues(card, Object.entries(observationFields).map(([key, label]) => [key, label, card.kind === 'observe']), 'card', setCard),
        tags.node);
    }

    function openIssue(issue) {
      if (issue.companionId) {
        void router.navigate({ screen: 'companions', id: route.id });
        return;
      }
      if (issue.sectionId) sectionId = issue.sectionId;
      if (issue.optionId) optionId = issue.optionId;
      if (issue.cardId) cardId = issue.cardId;
      const prefix = issue.cardId ? 'card' : issue.field === 'pointLimit' || issue.label === '区間名' ? 'section' :
        issue.optionId && issue.field ? 'option' : 'plan';
      const id = issue.field ? `${prefix}-${issue.field}` : issue.sectionId ? 'add-card' : 'add-section';
      editor.refresh();
      controls.get(id)?.setError(issue.reason);
      document.getElementById(id)?.focus();
    }

    function renderSummary() {
      const result = validateStart(graph);
      const { evaluation } = result;
      const start = button('散歩を始める', () => void begin(), { primary: true, disabled: !result.ok || busy });
      summary.replaceChildren(
        element('h2', {}, '採用中の計画'),
        element('p', { className: 'planning-total' }, `全体の所要時間 ${valueText(evaluation.totalMinutes, '分')}`),
        element('p', { className: 'muted' }, targetText(evaluation)),
        element('ul', { className: 'planning-list' }, ...evaluation.sections.map(total => {
          const section = graph.sections.find(item => item.id === total.sectionId);
          const option = graph.options.find(item => item.id === section.selectedOptionId);
          return element('li', { className: total.remainingPoints < 0 ? 'planning-warning' : '' },
            `${displayName(section.name)} ／ ${displayName(option?.name)} — ${remainingText(total.remainingPoints)}・${valueText(total.minutes, '分')}`);
        })),
        companionResults(evaluation),
        !result.ok ? element('div', { className: 'planning-blockers' }, element('h3', {}, '開始前に確認する項目'),
          issueList(graph, result.issues, openIssue)) : null,
        actions(start));
    }

    async function begin() {
      if (busy) return;
      busy = true;
      renderSummary();
      try {
        if (!await editor.save() || signal.aborted) return;
        const latest = await readPlanGraph(repository, route.id);
        if (signal.aborted) return;
        const result = latest.graph && validateStart(latest.graph);
        if (!result?.ok || JSON.stringify(latest.graph) !== JSON.stringify(editor.value)) {
          status.textContent = '保存済みの内容が変更されました。読み直してから開始してください。';
          return;
        }
        const messages = warnings(result.evaluation);
        if (messages.length && !await confirmPlanning('開始前の確認',
          element('ul', { className: 'planning-list' }, ...messages.map(message => element('li', {}, message))), '確認して進む')) return;
        if (signal.aborted) return;
        const walk = await startWalk(repository, latest.graph);
        if (!signal.aborted) {
          context.setStorageStatus(true);
          await router.navigate({ screen: 'walk', id: walk.id });
        }
      } catch (error) {
        if (!signal.aborted) {
          status.textContent = error instanceof WalkError ? error.message : '散歩を開始できませんでした。もう一度お試しください。';
          if (error.activeWalkId) status.append(' ', link('散歩を再開', { screen: 'walk', id: error.activeWalkId }));
        }
      } finally {
        busy = false;
        if (!signal.aborted) renderSummary();
      }
    }
  },
};
