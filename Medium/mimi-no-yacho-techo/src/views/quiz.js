import { inspectSource, play, resolveSampleSource, stop } from "../audio.js";
import { getBird, getSample, listQuizPairs } from "../catalog-data.js";
import { setSlots } from "../compare-state.js";
import { listReviewItems, recordWrongAnswer, removeReviewItem } from "../storage.js";
import { button, element } from "./ui.js";

const reviewDate = new Intl.DateTimeFormat("ja", { dateStyle: "medium", timeStyle: "short" });

function sampleRef(sample) {
  return { kind: "sample", id: sample.sampleId };
}

function samplePair(sampleIds) {
  if (sampleIds?.length !== 2) return null;
  const [first, second] = sampleIds.map(getSample);
  return first && second && first.birdId !== second.birdId ? [first, second] : null;
}

function nameOf(sample) {
  return getBird(sample.birdId).nameJa;
}

function action(label, handler, className) {
  const control = button(label, className);
  control.addEventListener("click", handler);
  return control;
}

function focusHeading(heading) {
  heading.tabIndex = -1;
  heading.focus();
}

function nextQuestion(session) {
  const previous = session.question;
  session.question = null;
  let pair;
  let pairKey;
  if (session.mode === "review") {
    const item = session.remaining.shift();
    if (!item) {
      session.mode = "complete";
      return;
    }
    pair = item.pair;
    pairKey = item.pairKey;
  } else if (session.mode === "compare") {
    pair = session.comparison;
  } else {
    pair = session.regularPairs[session.regularIndex];
    if (!pair) return;
    session.regularIndex = (session.regularIndex + 1) % session.regularPairs.length;
  }

  let [prompt, other] = pair;
  if (session.mode !== "review") {
    const repeatedPrompt = pair.find((sample) => sample === previous?.prompt);
    const useSecond = repeatedPrompt ? repeatedPrompt === prompt : Math.random() < 0.5;
    if (useSecond) [prompt, other] = [other, prompt];
  }
  const choices = [...pair];
  const lastFirst = previous?.choices[0].birdId;
  const firstIndex = choices.findIndex((sample) => sample.birdId === lastFirst);
  const reverse = firstIndex === -1 ? session.reverseChoices : firstIndex === 0;
  if (reverse) choices.reverse();
  session.reverseChoices = !session.reverseChoices;
  session.question = { prompt, other, choices, pairKey, answer: null };
}

function createSession(sampleIds) {
  const comparison = samplePair(sampleIds);
  const session = {
    mode: comparison ? "compare" : "normal",
    comparison,
    regularPairs: listQuizPairs().map((pair) => samplePair(pair.sampleIds)).filter(Boolean),
    regularIndex: 0,
    reverseChoices: Math.random() < 0.5,
    remaining: [],
  };
  nextQuestion(session);
  return session;
}

function saveAnswer(question) {
  const { answer, prompt, other, pairKey } = question;
  if (answer.saveState !== "pending" && answer.saveState !== "error") return;
  answer.saveState = "saving";
  const write = answer.correct ? removeReviewItem(pairKey) : recordWrongAnswer({
    promptSampleId: prompt.sampleId,
    otherSampleId: other.sampleId,
    lastWrongAt: answer.answeredAt,
  });
  answer.write = write.then(() => {
    answer.saveState = "saved";
  }, () => {
    answer.saveState = "error";
  });
}

export function mount(container, context, navigate) {
  const session = context.quizSession ??= createSession(context.sampleIds);
  const owner = Symbol("quiz");
  let disposed = false;
  let probe;
  let renderVersion = 0;

  const heading = element("div", "page-heading");
  heading.append(element("h1", "", "耳ならしクイズ"));
  const toolbar = element("div", "quiz-toolbar");
  const normal = action("通常クイズ", startNormal);
  const reviews = action("復習リスト", () => {
    if (session.mode === "list") return;
    session.mode = "list";
    session.question = null;
    render(true);
  });
  toolbar.append(normal, reviews);
  const content = element("div", "quiz-content");
  container.replaceChildren(heading, toolbar, content);

  function startNormal() {
    if (session.mode === "normal") return;
    session.mode = "normal";
    nextQuestion(session);
    render(true);
  }

  function advance() {
    nextQuestion(session);
    render(true);
  }

  function pairActions(first, second) {
    const actions = element("div", "sample-actions");
    actions.append(
      action("聞き比べ", () => {
        setSlots({ a: sampleRef(first), b: sampleRef(second) });
        navigate("#/compare");
      }),
      action("観察を追加", () => navigate("#/journal/new", {
        candidateBirdIds: [first.birdId, second.birdId],
        returnHash: "#/quiz",
        returnContext: { quizSession: session },
      })),
    );
    return actions;
  }

  function render(focus = false) {
    const version = ++renderVersion;
    probe?.abort();
    stop(owner);
    normal.setAttribute("aria-pressed", String(session.mode === "normal"));
    reviews.setAttribute("aria-pressed", String(["list", "review", "complete"].includes(session.mode)));
    const panel = element("section", "quiz-panel");
    const titles = {
      normal: "どの鳥の声？",
      compare: "聞き比べクイズ",
      review: "復習問題",
      list: "復習リスト",
      complete: "復習完了",
    };
    const title = element("h2", "", titles[session.mode]);
    panel.append(title);
    content.replaceChildren(panel);
    if (session.mode === "list") showReviewList(panel, version);
    else if (session.mode === "complete") {
      panel.append(
        element("p", "", "今回の復習問題はすべて終了しました。"),
        action("通常クイズを始める", startNormal),
      );
    } else if (!session.question) {
      panel.append(element("p", "", "出題できる見本音がありません。"));
    } else if (session.question.answer) {
      showResult(panel, session.question, focus);
      return;
    } else {
      showQuestion(panel, session.question, version);
    }
    if (focus) focusHeading(title);
  }

  async function showReviewList(panel, version) {
    const status = element("p", "note-status", "復習リストを読み込み中です。");
    status.setAttribute("role", "status");
    panel.append(status);
    let items;
    try {
      items = await listReviewItems();
    } catch {
      if (disposed || renderVersion !== version) return;
      status.dataset.error = "true";
      status.textContent = "復習リストを読み込めませんでした。";
      panel.append(action("復習リストを再読み込み", () => render(true)));
      return;
    }
    if (disposed || renderVersion !== version) return;

    const available = items.map((item) => ({
      ...item, pair: samplePair([item.promptSampleId, item.otherSampleId]),
    })).filter((item) => item.pair);
    status.textContent = "";
    if (available.length !== items.length) {
      status.textContent = "見本音が見つからない組み合わせがあります。";
    }
    if (!available.length) {
      panel.append(
        element("p", "", "復習できる組み合わせはありません。"),
        action("通常クイズを始める", startNormal),
      );
      return;
    }

    panel.append(action("古い誤答から復習する", () => {
      session.mode = "review";
      session.remaining = [...available];
      advance();
    }, "button"));
    const list = element("ol", "quiz-review-list");
    for (const item of available) {
      const [first, second] = item.pair;
      const row = element("li");
      const time = element("time", "", reviewDate.format(new Date(item.lastWrongAt)));
      time.dateTime = item.lastWrongAt;
      const metadata = element("p", "note-status", `誤答 ${item.wrongCount}回 · 最終誤答 `);
      metadata.append(time);
      row.append(element("h3", "", `${nameOf(first)}と${nameOf(second)}`), metadata, pairActions(first, second));
      list.append(row);
    }
    panel.append(list);
  }

  function showQuestion(panel, question, version) {
    let source;
    let audioState;
    const status = element("p", "audio-status");
    status.setAttribute("role", "status");
    const playButton = action("出題音を再生", togglePlayback, "button");
    const retry = action("音源を再読み込み", load);
    const skip = action("次の問題", advance);
    const controls = element("div", "sample-actions");
    controls.append(playButton, retry, skip);

    const choices = element("fieldset", "quiz-choices");
    choices.append(element("legend", "", "聞こえた鳥を選ぶ"));
    for (const sample of question.choices) {
      choices.append(action(nameOf(sample), () => choose(sample)));
    }
    panel.append(controls, status, choices);

    function report(state, message) {
      audioState = state;
      const busy = state === "starting" || state === "playing";
      playButton.textContent = busy ? "出題音を停止" : "出題音を再生";
      playButton.disabled = state === "loading" || state === "error";
      retry.hidden = skip.hidden = state !== "error";
      choices.disabled = state !== "ready" && state !== "playing";
      status.dataset.error = String(state === "error");
      status.textContent = message;
    }

    async function load() {
      probe?.abort();
      const controller = new AbortController();
      probe = controller;
      report("loading", "出題音を読み込み中です。");
      try {
        source = resolveSampleSource(question.prompt.sampleId);
        await inspectSource(source, controller.signal);
        if (!controller.signal.aborted) report("ready", "出題音を再生できます。");
      } catch {
        if (!controller.signal.aborted) report("error", "出題音を読み込めませんでした。");
      }
    }

    function togglePlayback() {
      if (audioState === "starting" || audioState === "playing") {
        stop(owner);
      } else if (audioState === "ready") {
        play(owner, source, { onStatus({ state }) {
          if (disposed || renderVersion !== version) return;
          if (state === "loading") report("starting", "再生を準備中です。");
          if (state === "playing") report("playing", "再生中です。");
          if (state === "ended") report("ready", "再生が終了しました。");
          if (state === "stopped") report("ready", "再生を停止しました。");
          if (state === "error") report("error", "出題音を再生できませんでした。");
        } });
      }
    }

    function choose(sample) {
      if (choices.disabled || question.answer) return;
      const correct = sample === question.prompt;
      question.answer = {
        sample,
        correct,
        answeredAt: new Date().toISOString(),
        saveState: !correct || question.pairKey ? "pending" : "unchanged",
      };
      saveAnswer(question);
      render(true);
    }

    load();
  }

  function showResult(panel, question, focus) {
    const { answer, prompt, other } = question;
    const title = element("h3", "quiz-verdict", answer.correct ? "正解" : "不正解");
    const status = element("p", "note-status");
    status.setAttribute("role", "status");
    const retry = action("回答の保存を再試行", () => {
      saveAnswer(question);
      refreshSaveStatus();
    });
    const next = action("次の問題", advance, "button");
    const resultActions = pairActions(prompt, other);
    resultActions.prepend(next);
    panel.append(title);
    if (!answer.correct) panel.append(element("p", "", `あなたの回答は${nameOf(answer.sample)}でした。`));
    panel.append(
      element("p", "", `出題音は${nameOf(prompt)}の${prompt.callType}です。`),
      element("p", "", prompt.listeningCue),
      status, retry, resultActions,
    );

    function refreshSaveStatus() {
      if (disposed || session.question !== question || !panel.isConnected) return;
      const { saveState } = answer;
      retry.hidden = saveState !== "error";
      next.disabled = saveState === "saving";
      status.dataset.error = String(saveState === "error");
      const messages = {
        saving: "復習リストを更新中です。",
        saved: answer.correct ? "復習リストから外しました。" : "復習リストに記録しました。",
        error: "復習リストを更新できませんでした。",
        unchanged: "",
      };
      status.textContent = messages[saveState];
      if (saveState === "saving") answer.write.then(refreshSaveStatus);
    }

    refreshSaveStatus();
    if (focus) focusHeading(title);
  }

  render();
  return { dispose() {
    disposed = true;
    probe?.abort();
    stop(owner);
  } };
}
