export const readLabel = layer => layer.readNumber === 1 ? '初読' : `${layer.readNumber}回目`;
export const noteLabel = note => note.heading || '見出しなし';
export const comparisonColors = ['#805321', '#275991'];

const dateLabel = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'long', timeZone: 'UTC' });

export function layerLabel(layer) {
  return `${readLabel(layer)} · ${dateLabel.format(new Date(layer.localDate))}`;
}

function options(layers) {
  return layers.map(layer => new Option(layerLabel(layer), layer.id));
}

export function createRereadControls(container, events) {
  container.innerHTML = `
    <h2>読書回</h2>
    <fieldset class="reread-normal">
      <button type="button" class="button primary" data-new-layer>再読を始める</button>
      <form class="reread-edit">
        <label>編集対象の読書回<select name="editLayer"></select></label>
        <button type="submit" class="button secondary">編集対象にする</button>
      </form>
      <fieldset class="reread-visibility"><legend>表示する読書回</legend></fieldset>
    </fieldset>
    <form class="reread-compare">
      <fieldset>
        <legend>二層比較</legend>
        <label>比較する読書回 1<select name="first"></select></label>
        <label>比較する読書回 2<select name="second"></select></label>
        <button type="submit" class="button secondary">二層を比較</button>
      </fieldset>
    </form>
    <button type="button" class="button secondary" data-end-compare hidden>編集に戻る</button>`;
  const normal = container.querySelector('.reread-normal');
  const edit = container.querySelector('.reread-edit');
  const editLayer = edit.elements.editLayer;
  const visibility = container.querySelector('.reread-visibility');
  const compare = container.querySelector('.reread-compare');
  const [first, second] = [compare.elements.first, compare.elements.second];
  const comparisonFields = compare.querySelector('fieldset');
  const start = compare.querySelector('[type="submit"]');
  const end = container.querySelector('[data-end-compare]');

  container.querySelector('[data-new-layer]').addEventListener('click', events.create);
  edit.addEventListener('submit', event => {
    event.preventDefault();
    events.edit(editLayer.value);
  });
  visibility.addEventListener('change', event => {
    const input = event.target;
    const checked = input.checked;
    input.checked = !checked;
    events.visibility(input.value, checked);
  });
  compare.addEventListener('submit', async event => {
    event.preventDefault();
    if (await events.compare([first.value, second.value])) end.focus({ preventScroll: true });
  });
  end.addEventListener('click', () => {
    events.end();
    start.focus({ preventScroll: true });
  });

  return {
    render(layers, settings, active) {
      const focused = visibility.contains(document.activeElement) ? document.activeElement : null;
      normal.hidden = !!active;
      compare.hidden = !!active;
      end.hidden = !active;
      editLayer.replaceChildren(...options(layers));
      editLayer.value = settings.editLayerId;
      visibility.replaceChildren(visibility.querySelector('legend'));
      for (const layer of layers) {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = layer.id;
        input.checked = settings.visibleLayerIds.includes(layer.id);
        label.append(input, layerLabel(layer));
        visibility.append(label);
        if (!active && focused?.value === layer.id) input.focus({ preventScroll: true });
      }
      const previous = [first.value, second.value];
      first.replaceChildren(...options(layers));
      second.replaceChildren(...options(layers));
      first.value = layers.some(layer => layer.id === previous[0]) ? previous[0] : layers[0].id;
      second.value = layers.some(layer => layer.id === previous[1]) ? previous[1] : (layers[1] ?? layers[0]).id;
    },
    setBusy(busy) {
      normal.disabled = busy;
      comparisonFields.disabled = busy;
      end.disabled = busy;
    },
  };
}

export function renderNoteLinks(container, { note, notes, layers, canReply, open, reply }) {
  container.replaceChildren();
  function link(label, id) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'reader-note-button';
    button.textContent = label;
    button.addEventListener('click', () => open(id));
    container.append(button);
  }

  if (note.replyToNoteId) {
    const parent = notes.find(item => item.id === note.replyToNoteId);
    link(parent ? `元の問い　${noteLabel(parent)}` : '元の問いを開く', note.replyToNoteId);
  }
  for (const answer of notes.filter(item => item.replyToNoteId === note.id)) {
    const layer = layers.find(item => item.id === answer.layerId);
    link(`返答 · ${layer ? readLabel(layer) : '読書回不明'}　${noteLabel(answer)}`, answer.id);
  }
  if (!canReply || !['open', 'resolved'].includes(note.reviewStatus)) return;
  const sourceLayer = layers.find(layer => layer.id === note.layerId);
  if (!sourceLayer) return;

  const chooser = document.createElement('details');
  chooser.className = 'reread-reply';
  chooser.innerHTML = `
    <summary>返答を書く</summary>
    <form>
      <label>返答を書く読書回<select name="replyLayer"></select></label>
      <button type="submit" class="button secondary">返答の下書きを開く</button>
    </form>`;
  const form = chooser.querySelector('form');
  const later = layers.filter(layer => layer.readNumber > sourceLayer.readNumber);
  form.elements.replyLayer.append(...options(later), new Option('新しい再読層を作る', ''));
  form.addEventListener('submit', event => {
    event.preventDefault();
    reply(note, form.elements.replyLayer.value);
  });
  container.append(chooser);
}
