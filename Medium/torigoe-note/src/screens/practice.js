import { SCENE_TARGET } from '../core/audio.js';
import { ANSWER_STATUSES, CALL_TYPES, DIFFICULTIES, UNKNOWN, createUuid } from '../core/model.js';
import {
  createPracticeQuestion, gradePractice, practicePrompts, recordPracticeAttempt,
  selectPracticePrompt, validatePracticeAnswers,
} from '../domain/practice.js';
import { button, element, linkTo } from '../ui/elements.js';
import { createTimeline } from '../ui/timeline.js';

const seconds = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 3 });
const timeLabel = value => `${seconds.format(value)}秒`;
const newRun = difficulty => ({ difficulty, lastPromptId: null, question: null });

function addOption(select, value, label) {
  const option = element('option', '', label);
  option.value = value;
  select.append(option);
}

function field(label, control) {
  const wrapper = element('label', 'stack-field');
  wrapper.append(element('span', '', label), control);
  return wrapper;
}

function flag(control, message, text = '') {
  message.textContent = text;
  control.setAttribute('aria-invalid', String(Boolean(text)));
}

function createAnswerFields(question, drafts, catalog) {
  return drafts.map((draft, index) => {
    const group = element('fieldset', 'practice-answer');
    const bird = element('select', 'field-control');
    addOption(bird, '', '選んでください');
    for (const id of question.choiceBirdIds) addOption(bird, id, catalog.getBird(id).name);
    addOption(bird, UNKNOWN, 'わからない');
    bird.value = draft.birdId;

    const time = element('input', 'field-control');
    time.type = 'number';
    time.min = '0';
    time.max = String(question.durationSec);
    time.step = '0.5';
    time.inputMode = 'decimal';
    time.value = draft.seconds;
    time.disabled = bird.value === UNKNOWN;
    const birdError = element('p', 'feedback');
    const timeError = element('p', 'feedback');
    for (const [control, message, key] of [[bird, birdError, 'bird'], [time, timeError, 'time']]) {
      message.id = `practice-${key}-error-${index}`;
      message.dataset.error = '';
      control.setAttribute('aria-describedby', message.id);
    }
    bird.addEventListener('change', () => {
      draft.birdId = bird.value;
      time.disabled = bird.value === UNKNOWN;
      flag(bird, birdError);
      if (time.disabled) flag(time, timeError);
    });
    time.addEventListener('input', () => {
      draft.seconds = time.value;
      draft.badTimeInput = time.validity.badInput;
      flag(time, timeError);
    });
    group.append(element('legend', '', `回答${index + 1}`),
      field('鳥', bird), birdError, field('聞こえ始めた時刻（秒）', time), timeError);
    return { group, bird, time, birdError, timeError };
  });
}

function createSceneControls(question, player, onStateChange = () => {}) {
  const controls = element('div', 'practice-flow');
  const row = element('div', 'control-row');
  const muted = new Set();
  const play = button('場面を再生', () =>
    void player.playScene(question.sources, { mutedClipIds: muted }), 'button button-primary');
  const stop = button('停止', () => player.stop());
  const status = element('span', 'clip-status');
  status.setAttribute('role', 'status');
  const position = element('p', 'timeline-position');
  row.append(play, stop, status);
  controls.append(row, position);
  let ready = false;
  let playbackBlocked = false;
  let state = player.getState();

  function update() {
    const matching = state.target === SCENE_TARGET;
    const busy = matching && ['loading', 'playing'].includes(state.status);
    const failed = matching && state.status === 'error';
    if (failed) playbackBlocked = true;
    else if (matching && state.status === 'playing') playbackBlocked = false;
    play.disabled = !ready || busy;
    stop.disabled = !busy;
    const label = failed ? '場面の再生を再試行' : '場面を再生';
    if (play.textContent !== label) play.textContent = label;
    const message = failed ? '場面の音声を再生できませんでした。' :
      busy ? (state.status === 'loading' ? '読み込み中' : '再生中') : '停止中';
    if (status.textContent !== message) status.textContent = message;
    const current = matching ? Math.min(question.durationSec, Math.round(state.positionSec * 10) / 10) : 0;
    const progress = `${timeLabel(current)} ／ ${timeLabel(question.durationSec)}`;
    if (position.textContent !== progress) position.textContent = progress;
    onStateChange(playbackBlocked);
  }

  const dispose = player.subscribe(next => {
    state = next;
    update();
  });
  return {
    controls,
    dispose,
    setReady(value) {
      ready = value;
      update();
    },
    setMuted(clipId, enabled) {
      if (enabled) muted.add(clipId);
      else muted.delete(clipId);
      player.setMuted(clipId, enabled);
    },
  };
}

function showResult({ panel, run, catalog, store, player, next }) {
  const { question, attempt } = run;
  const heading = element('h2', '', '採点結果');
  heading.tabIndex = -1;
  const summary = element('p', 'practice-summary', attempt.allCorrect ? 'すべて正解' :
    `${attempt.results.filter(result => result.status === 'correct').length} / ${attempt.results.length} 正解`);
  const answers = element('ol', 'practice-results');
  for (const [index, answer] of attempt.answers.entries()) {
    const result = attempt.results[index];
    const response = answer.kind === UNKNOWN ? 'わからない' :
      `${catalog.getBird(answer.birdId).name}、${timeLabel(answer.timeSec)}`;
    const difference = result.status === 'wrong-time' ?
      `（正答より${timeLabel(Math.abs(result.timeDifferenceSec))}${result.timeDifferenceSec < 0 ? '早い' : '遅い'}）` : '';
    const item = element('li');
    item.append(document.createTextNode(`${response}　`),
      element('strong', '', ANSWER_STATUSES[result.status]), document.createTextNode(difference));
    answers.append(item);
  }
  panel.append(heading, summary, answers);

  const note = element('section', 'practice-note');
  const noteText = element('p');
  note.append(element('h3', '', '聞き分けメモ'), noteText);
  function updateNote({ data }) {
    const saved = data.comparisonNotes.find(entry => entry.pairKey === question.pairKey);
    note.hidden = !saved;
    noteText.textContent = saved?.text ?? '';
  }
  updateNote(store.getSnapshot());
  const disposeNote = store.subscribe(updateNote);
  panel.append(note);

  const scene = createSceneControls(question, player);
  scene.setReady(true);
  panel.append(element('h2', '', '正答と音源'), scene.controls);
  const tracks = question.sources.map(({ clipId, offsetSec }, index) => {
    const clip = catalog.getClip(clipId);
    const { birdId, timeSec } = attempt.correctAnswers[index];
    const name = catalog.getBird(birdId).name;
    const title = `${name}（${CALL_TYPES[clip.callType]}）`;
    const track = element('section', 'compare-track');
    const row = element('div', 'control-row');
    const play = button('単独で再生', () => void player.playClip(clipId));
    play.setAttribute('aria-label', `${title}を単独で再生`);
    const stop = button('停止', () => player.stop());
    stop.setAttribute('aria-label', `${title}の単独再生を停止`);
    const status = element('span', 'clip-status');
    status.setAttribute('role', 'status');
    row.append(play, stop, status);
    if (question.sources.length > 1) {
      const mute = element('input');
      mute.type = 'checkbox';
      mute.addEventListener('change', () => scene.setMuted(clipId, mute.checked));
      const label = element('label', 'loop-field');
      label.append(mute, document.createTextNode(`場面で${name}をミュート`));
      row.append(label);
    }
    const { timeline, setPosition } = createTimeline(clip, { durationSec: question.durationSec, offsetSec });
    track.append(element('h3', '', title), element('p', '', `発声の開始　${timeLabel(timeSec)}`), row, timeline);
    panel.append(track);
    return state => {
      const matching = state.target === clipId;
      const busy = matching && ['loading', 'playing'].includes(state.status);
      const failed = matching && state.status === 'error';
      play.disabled = busy;
      stop.hidden = !busy;
      const label = failed ? '単独再生を再試行' : '単独で再生';
      if (play.textContent !== label) {
        play.textContent = label;
        play.setAttribute('aria-label', `${title}の${label}`);
      }
      const message = failed ? '音声を再生できませんでした。' :
        busy ? (state.status === 'loading' ? '読み込み中' : '再生中') : '';
      if (status.textContent !== message) status.textContent = message;
      setPosition(state.target === SCENE_TARGET ? state.positionSec : busy ? offsetSec + state.positionSec : 0);
    };
  });
  const disposeTracks = player.subscribe(state => tracks.forEach(update => update(state)));
  panel.append(next);
  return {
    heading,
    announcement: `採点結果を保存しました。${summary.textContent}。`,
    dispose() {
      disposeNote();
      scene.dispose();
      disposeTracks();
    },
  };
}

export function showPractice({ main, route, catalog, store, player, session, announce }) {
  const { pairKey } = route;
  const practice = session.state.practice;
  if (pairKey && !practice.retries.has(pairKey)) {
    practice.retries.set(pairKey, newRun('overlap'));
  }
  const run = pairKey ? practice.retries.get(pairKey) : practice.regular;
  const header = element('header', 'page-heading');
  header.append(element('h1', '', '耳の練習'));
  if (pairKey) {
    header.append(element('p', '', '組み合わせの再挑戦'),
      linkTo({ screen: 'practice' }, 'back-link', '通常の練習へ'));
  } else {
    const difficulty = element('select', 'field-control');
    for (const [id, label] of Object.entries(DIFFICULTIES)) addOption(difficulty, id, label);
    difficulty.value = run.difficulty;
    difficulty.addEventListener('change', () => {
      run.difficulty = difficulty.value;
      if (run.question) start();
    });
    header.append(field('難易度', difficulty));
  }
  const panel = element('section', 'panel practice-flow');
  main.append(header, panel);
  let disposePanel;

  function start(focus = true) {
    player.stop();
    announce('');
    const candidates = practicePrompts(catalog, run.difficulty, pairKey);
    const prompt = selectPracticePrompt(candidates, run.lastPromptId);
    run.question = prompt ? createPracticeQuestion(catalog, prompt) : null;
    run.answers = prompt?.sources.map(() => ({ birdId: '', seconds: '', badTimeInput: false })) ?? [];
    run.attempt = null;
    run.attemptId = null;
    run.pending = null;
    run.saveError = '';
    if (prompt) run.lastPromptId = prompt.promptId;
    render(focus, { missing: !prompt });
  }

  function showQuestion(focus) {
    const { question } = run;
    const heading = element('h2', '', '問題');
    heading.tabIndex = -1;
    const loadStatus = element('p', 'feedback');
    loadStatus.setAttribute('role', 'status');
    const form = element('form', 'practice-flow');
    form.noValidate = true;
    form.hidden = true;
    const fields = createAnswerFields(question, run.answers, catalog);
    const grid = element('div', 'practice-answers');
    grid.append(...fields.map(({ group }) => group));
    const submit = element('button', 'button button-primary', '採点する');
    submit.type = 'submit';
    const feedback = element('p', 'feedback');
    feedback.setAttribute('role', 'status');
    const actions = element('div', 'control-row');
    const another = button('別の問題を選ぶ', () => start());
    const hasAlternative = practicePrompts(catalog, run.difficulty, pairKey).length > 1;
    another.hidden = !hasAlternative;
    actions.append(submit);
    form.append(element('p', '', '鳥を選び、聞こえ始めた時刻を0.5秒刻みで入力してください。'),
      grid, actions, feedback);
    let ready = false;
    let playbackFailed = false;
    let mounted = true;
    const difficulty = header.querySelector('select');

    function updateSubmit() {
      const { writable, error } = store.getSnapshot();
      submit.disabled = !ready || playbackFailed || Boolean(run.pending) || !writable;
      submit.textContent = run.pending ? '保存中…' : run.saveError ? '保存を再試行' : '採点する';
      feedback.textContent = run.pending ? '採点結果を保存しています。' : run.saveError || error || '';
      if (run.saveError || error) feedback.dataset.error = '';
      else delete feedback.dataset.error;
      another.disabled = Boolean(run.pending);
      if (difficulty) difficulty.disabled = Boolean(run.pending);
      for (const { group } of fields) group.disabled = Boolean(run.pending);
    }

    const scene = createSceneControls(question, player, failed => {
      if (failed === playbackFailed) return;
      playbackFailed = failed;
      updateSubmit();
    });
    const reload = button('音声の読み込みを再試行', () => void prepare(true));
    reload.hidden = true;
    const loading = element('div', 'control-row');
    loading.append(loadStatus, reload);
    panel.append(heading, scene.controls, loading, form, another);

    async function prepare(retrying = false) {
      ready = false;
      scene.setReady(false);
      updateSubmit();
      reload.disabled = true;
      loadStatus.textContent = '問題の音声を確認しています。';
      delete loadStatus.dataset.error;
      try {
        await player.prepareScene(question.sources);
        if (!mounted) return;
        ready = true;
        form.hidden = false;
        scene.setReady(true);
        loadStatus.textContent = '';
        reload.hidden = true;
        if (retrying) heading.focus();
      } catch {
        if (!mounted) return;
        loadStatus.textContent = '問題に必要な音声を読み込めませんでした。';
        if (pairKey && !hasAlternative) loadStatus.textContent += '通常の練習で別の問題も選べます。';
        loadStatus.dataset.error = '';
        reload.hidden = false;
      } finally {
        if (mounted) {
          reload.disabled = false;
          updateSubmit();
          if (retrying && !ready) reload.focus();
        }
      }
    }

    function watchSubmission() {
      const pending = run.pending;
      if (!pending) return;
      void pending.then(() => {
        if (!mounted) return;
        if (run.attempt) {
          player.stop();
          render(true, { submitted: true });
        } else {
          updateSubmit();
          if (!submit.disabled) submit.focus();
        }
      });
    }

    form.addEventListener('submit', event => {
      event.preventDefault();
      if (submit.disabled || run.pending || run.attempt) return;
      for (const { bird, time, birdError, timeError } of fields) {
        flag(bird, birdError);
        flag(time, timeError);
      }
      const { answers, errors } = validatePracticeAnswers(question, run.answers);
      if (errors.length) {
        for (const { index, field: key, message } of errors) {
          const row = fields[index];
          flag(row[key], row[`${key}Error`], message);
        }
        fields[errors[0].index][errors[0].field].focus();
        return;
      }
      run.attemptId ??= createUuid();
      const attempt = gradePractice(question, answers, run.attemptId, new Date().toISOString());
      run.saveError = '';
      run.pending = (async () => {
        try {
          const saved = await store.commit(data => recordPracticeAttempt(data, attempt));
          if (saved.ok) run.attempt = saved.data.practiceAttempts.find(record => record.attemptId === attempt.attemptId);
          else run.saveError = saved.message;
        } catch {
          run.saveError = '採点結果を保存できませんでした。もう一度お試しください。';
        } finally {
          run.pending = null;
        }
      })();
      updateSubmit();
      watchSubmission();
    });
    const unsubscribe = store.subscribe(updateSubmit);
    disposePanel = () => {
      mounted = false;
      if (difficulty) difficulty.disabled = false;
      unsubscribe();
      scene.dispose();
    };
    watchSubmission();
    void prepare();
    if (focus) heading.focus();
  }

  function render(focus = false, { missing = false, submitted = false } = {}) {
    disposePanel?.();
    disposePanel = undefined;
    panel.replaceChildren();
    if (run.attempt) {
      const next = button(pairKey ? 'もう一度挑戦' : '次の問題', () => start());
      const result = showResult({ panel, run, catalog, store, player, next });
      disposePanel = result.dispose;
      if (focus) result.heading.focus();
      if (submitted) announce(result.announcement);
    } else if (run.question) {
      showQuestion(focus);
    } else {
      const message = missing ? '選べる問題がありません。もう一度お試しください。' :
        '場面を聞いて、鳥と聞こえ始めた時刻を答えます。';
      const begin = button(missing ? '出題を再試行' : '練習を始める', () => start(), 'button button-primary');
      panel.append(element('p', '', message), begin);
      if (focus) begin.focus();
    }
  }

  if (pairKey && !run.question) start(false);
  else render();
  return () => disposePanel?.();
}
