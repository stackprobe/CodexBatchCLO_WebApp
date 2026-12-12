import { listBirds, listSamples } from "../catalog-data.js";
import { play, resolveSampleSource, stop } from "../audio.js";
import { getSlots, placeSample, verifyObservationSlots } from "../compare-state.js";
import { createNotesList, describeSource } from "./notes.js";
import { button as createButton, element } from "./ui.js";

function filterField(id, label, tags) {
  const field = element("div", "filter-field");
  const caption = element("label", "", label);
  caption.htmlFor = id;
  const select = element("select");
  select.id = id;
  select.add(new Option("すべて", ""));
  for (const tag of tags) select.add(new Option(tag, tag));
  field.append(caption, select);
  return { field, select };
}

export function mount(container) {
  const birds = listBirds();
  const samples = listSamples();
  const owner = Symbol("catalog");
  let requested;
  let disposed = false;
  const heading = element("div", "page-heading");
  heading.append(
    element("h1", "", "鳴き声図鑑"),
    element("p", "", "練習用の合成音で、声の高さや間隔、鳴く回数に耳を澄ませてみましょう。"),
  );

  const layout = element("div", "catalog-layout");
  const compareBar = element("section", "compare-bar");
  compareBar.setAttribute("aria-label", "聞き比べの枠");
  const slotSummary = element("p", "slot-summary");
  const compareLink = element("a", "button button-secondary", "聞き比べを開く");
  compareLink.href = "#/compare";
  compareBar.append(slotSummary, compareLink);
  let pendingChoice;

  function updateSlots() {
    if (disposed) return;
    const { a, b } = getSlots();
    slotSummary.textContent = `A  ${describeSource(a)}　／　B  ${describeSource(b)}`;
  }

  updateSlots();
  verifyObservationSlots().then(updateSlots);
  const filters = element("section", "filters");
  const habitat = filterField("habitat-filter", "生息環境", new Set(birds.flatMap((bird) => bird.habitatTags)));
  const pattern = filterField("pattern-filter", "鳴き方", new Set(samples.flatMap((sample) => sample.patternTags)));
  filters.append(element("h2", "", "絞り込み"), habitat.field, pattern.field);

  const results = element("div");
  const count = element("p", "result-count");
  count.setAttribute("role", "status");
  const list = element("div", "bird-list");
  results.append(count, list);
  layout.append(filters, results);
  container.replaceChildren(heading, compareBar, layout);

  function sampleCard(bird, sample) {
    const card = element("div", "sample");
    const title = element("h3", "sample-type", sample.callType);
    title.append(" ", element("span", "sample-pattern", sample.patternTags.join("・")));
    const actions = element("div", "sample-actions");
    const add = createButton("聞き比べに追加");
    add.setAttribute("aria-label", `${bird.nameJa}の${sample.callType}を聞き比べに追加`);
    const compareStatus = element("p", "compare-feedback");
    compareStatus.setAttribute("role", "status");
    const choices = element("div", "compare-choices");
    choices.hidden = true;

    function chooseSlot(slot) {
      const result = placeSample(sample.sampleId, slot);
      if (result.status === "choose-slot") {
        if (pendingChoice && pendingChoice !== choices) pendingChoice.hidden = true;
        pendingChoice = choices;
        choices.hidden = false;
        compareStatus.textContent = "差し替える枠を選んでください。";
        choices.firstElementChild.focus();
        return;
      }
      if (pendingChoice) pendingChoice.hidden = true;
      pendingChoice = undefined;
      const label = result.slot?.toUpperCase();
      compareStatus.textContent = result.status === "existing"
        ? `この音源はすでに${label}に入っています。`
        : `${label}に追加しました。`;
      updateSlots();
      if (slot) add.focus();
    }

    for (const slot of ["a", "b"]) {
      const replace = createButton(`${slot.toUpperCase()}を差し替え`);
      replace.addEventListener("click", () => chooseSlot(slot));
      choices.append(replace);
    }
    add.addEventListener("click", () => chooseSlot());
    const button = element("button", "button", "再生");
    button.type = "button";
    const status = element("span", "audio-status");
    status.setAttribute("role", "status");

    function update(state) {
      if (state === "position" || state === "ready") return;
      const inUse = state === "loading" || state === "playing";
      button.textContent = inUse ? "停止" : state === "error" ? "再試行" : "再生";
      button.setAttribute("aria-label", `${bird.nameJa}の${sample.callType}を${button.textContent}`);
      status.dataset.error = String(state === "error");
      const messages = {
        loading: "読み込み中",
        playing: "再生中",
        ended: "再生終了",
        stopped: "停止しました",
        error: "音声を再生できませんでした。",
      };
      status.textContent = messages[state] ?? "";
    }

    update("idle");
    button.addEventListener("click", () => {
      if (requested?.sampleId === sample.sampleId) {
        requested = undefined;
        stop(owner);
        update("stopped");
        return;
      }
      const previous = requested;
      const request = { sampleId: sample.sampleId, update };
      requested = request;
      stop(owner);
      previous?.update("stopped");
      update("loading");
      try {
        const source = resolveSampleSource(sample.sampleId);
        play(owner, source, { onStatus({ state }) {
          if (requested !== request) return;
          update(state);
          if (state === "error" || state === "ended" || state === "stopped") requested = undefined;
        } });
      } catch {
        if (requested === request) {
          requested = undefined;
          update("error");
        }
      }
    });

    const source = element("details", "sample-source");
    source.append(
      element("summary", "", "出典と利用条件"),
      element("p", "", sample.source),
      element("p", "", sample.license),
    );
    actions.append(button, status, add);
    card.append(title, element("p", "", sample.listeningCue), actions, compareStatus, choices, source);
    return card;
  }

  function renderResults() {
    requested = undefined;
    pendingChoice = undefined;
    stop(owner);
    const cards = [];
    let sampleCount = 0;
    for (const bird of birds) {
      if (habitat.select.value && !bird.habitatTags.includes(habitat.select.value)) continue;
      const matchingSamples = listSamples(bird.birdId)
        .filter((sample) => !pattern.select.value || sample.patternTags.includes(pattern.select.value));
      if (matchingSamples.length === 0) continue;

      const card = element("article", "bird-card");
      const sampleList = element("div", "samples");
      sampleList.append(...matchingSamples.map((sample) => sampleCard(bird, sample)));
      const related = element("details", "sample-source related-notes");
      const notesContainer = element("div");
      const notes = createNotesList(notesContainer);
      related.append(element("summary", "", "この鳥の聞き分けメモ"), notesContainer);
      related.addEventListener("toggle", () => {
        if (related.open) notes.load({ birdId: bird.birdId });
      });
      card.append(
        element("h2", "", bird.nameJa),
        element("p", "habitats", bird.habitatTags.join("・")),
        sampleList,
        related,
      );
      sampleCount += matchingSamples.length;
      cards.push(card);
    }

    count.textContent = `${cards.length}種・${sampleCount}音源`;
    if (cards.length) {
      list.replaceChildren(...cards);
      return;
    }

    const empty = element("div", "empty-state");
    const reset = element("button", "button button-secondary", "絞り込みを解除");
    reset.type = "button";
    reset.addEventListener("click", () => {
      habitat.select.value = "";
      pattern.select.value = "";
      renderResults();
      habitat.select.focus();
    });
    empty.append(element("p", "", "条件に合う鳴き声がありません。"), reset);
    list.replaceChildren(empty);
  }

  habitat.select.addEventListener("change", renderResults);
  pattern.select.addEventListener("change", renderResults);
  renderResults();
  return {
    dispose() {
      disposed = true;
      requested = undefined;
      stop(owner);
    },
  };
}
