import { readPlanGraph } from '../data/plan-edits.js';
import { createRecord, validateValue } from '../data/schema.js';
import { conditionFields, displayName, readTags } from '../domain/plan.js';
import { element } from '../ui/forms.js';
import { actions, button, editField, mountPlanningEditor } from '../ui/planning.js';

export const companionsScreen = {
  async mount(context) {
    const { outlet, repository, route, signal, setTitle, setBackRoute } = context;
    const loaded = await readPlanGraph(repository, route.id);
    if (signal.aborted) return;
    setBackRoute({ screen: 'plan', id: route.id }, '計画編集へ戻る');
    if (!loaded.graph) {
      setTitle('計画が見つかりません');
      return;
    }
    setTitle(`${displayName(loaded.graph.plan.name)} ／ 同行者`);
    outlet.append(element('p', { className: 'planning-intro' }, '条件は分単位で入力します。空欄の条件は判定の対象外です。'));
    const editor = mountPlanningEditor(context, loaded, {
      scope: 'companions',
      draw,
      openIssue(issue) { document.getElementById(`companion-${issue.companionId}-${issue.field}`)?.focus(); },
    });
    editor.refresh();

    function draw(container, graph) {
      container.replaceChildren(
        ...graph.companions.map((companion, index) => {
          const name = editField({
            id: `companion-${companion.id}-displayName`, label: '表示名', required: true, value: companion.displayName,
            write(value) {
              companion.displayName = value;
              report(name, 'displayName', value);
              editor.edited();
            },
          });
          report(name, 'displayName', companion.displayName);
          const tags = editField({
            id: `companion-${companion.id}-tags`, label: '興味タグ（読点またはカンマで区切る）',
            value: companion.interestTags.join('、'),
            write(value) { companion.interestTags = readTags(value); editor.edited(); },
          });
          const conditions = conditionFields.map(({ value, strict, label }) => {
            const control = editField({
              id: `companion-${companion.id}-${value}`, label: `${label}（分）`, numeric: true, value: companion[value],
              write(text) {
                companion[value] = text;
                report(control, value, text);
                editor.edited();
              },
            });
            report(control, value, companion[value]);
            const check = element('input', { type: 'checkbox', 'aria-label': `${label}を守りたい` });
            check.checked = companion[strict];
            check.addEventListener('change', () => { companion[strict] = check.checked; editor.edited(); });
            return element('div', { className: 'planning-condition' }, control.node,
              element('label', { className: 'planning-check' }, check, '守りたい'));
          });
          return element('section', { className: 'editor-card planning-panel' },
            element('div', { className: 'section-heading' }, element('h2', {}, `同行者 ${index + 1}`),
              button('削除', () => {
                graph.companions.splice(index, 1);
                editor.edited();
                editor.refresh();
                document.getElementById('add-companion').focus();
              })),
            name.node, tags.node, element('div', { className: 'planning-condition-grid' }, ...conditions));
        }),
        !graph.companions.length ? element('p', { className: 'empty-history' }, '同行者はまだ登録されていません。') : null,
      );
      const add = button('同行者を追加', () => {
        const companion = createRecord('companions', { planId: graph.plan.id });
        graph.companions.push(companion);
        editor.edited();
        editor.refresh();
        document.getElementById(`companion-${companion.id}-displayName`).focus();
      });
      add.id = 'add-companion';
      container.append(actions(add));
    }
  },
};

function report(control, key, value) {
  const validation = validateValue(key, value);
  control.setError(validation.ok ? null : validation.reason);
}
