import { pairKey, UNKNOWN } from '../core/model.js';

export function practicePrompts(catalog, difficulty, retryPairKey) {
  return retryPairKey ? catalog.getPromptsForPair(retryPairKey) :
    catalog.prompts.filter(prompt => prompt.difficulty === difficulty);
}

export function selectPracticePrompt(candidates, previousId, random = Math.random) {
  const alternatives = candidates.filter(prompt => prompt.promptId !== previousId);
  const choices = alternatives.length ? alternatives : candidates;
  return choices[Math.floor(random() * choices.length)];
}

export function createPracticeQuestion(catalog, prompt) {
  const correctAnswers = prompt.sources.map(({ clipId, offsetSec }) => {
    const clip = catalog.getClip(clipId);
    const firstVocalSec = Math.min(...clip.vocalIntervals.map(range => range.startSec));
    return { birdId: clip.birdId, timeSec: offsetSec + firstVocalSec };
  });
  return {
    ...prompt,
    correctAnswers,
    durationSec: Math.max(...prompt.sources.map(({ clipId, offsetSec }) =>
      offsetSec + catalog.getClip(clipId).durationSec)),
    pairKey: pairKey(...prompt.sources.map(source => source.clipId)),
  };
}

export function validatePracticeAnswers(question, drafts) {
  const errors = [];
  const answers = question.sources.map((_, index) => {
    const { birdId, seconds, badTimeInput } = drafts[index];
    if (birdId === UNKNOWN) return { kind: UNKNOWN };
    if (!question.choiceBirdIds.includes(birdId)) {
      errors.push({ index, field: 'bird', message: '鳥、または「わからない」を選んでください。' });
      return;
    }
    if (drafts.filter(answer => answer.birdId === birdId).length > 1) {
      errors.push({ index, field: 'bird', message: '同じ鳥は一つの欄にだけ選んでください。' });
    }
    const timeSec = Number(seconds);
    if (!badTimeInput && seconds.trim() === '') {
      errors.push({ index, field: 'time', message: '聞こえ始めた秒数を入力してください。' });
    } else if (badTimeInput || !Number.isInteger(timeSec * 2) || timeSec < 0 || timeSec > question.durationSec) {
      errors.push({ index, field: 'time', message: '0秒から場面の終了時刻まで、0.5秒刻みで入力してください。' });
    }
    return { birdId, timeSec };
  });
  return { answers, errors };
}

export function gradePractice(question, answers, attemptId, submittedAt) {
  const results = answers.map(answer => {
    if (answer.kind === UNKNOWN) return { status: 'unknown' };
    const correct = question.correctAnswers.find(({ birdId }) => birdId === answer.birdId);
    if (!correct) return { status: 'wrong-bird' };
    const timeDifferenceSec = answer.timeSec - correct.timeSec;
    const tolerance = 1 + Number.EPSILON * Math.max(answer.timeSec, correct.timeSec, 1);
    return Math.abs(timeDifferenceSec) <= tolerance ? { status: 'correct' } :
      { status: 'wrong-time', timeDifferenceSec };
  });
  return {
    attemptId,
    promptId: question.promptId,
    sources: question.sources.map(source => ({ ...source })),
    correctAnswers: question.correctAnswers.map(answer => ({ ...answer })),
    answers,
    results,
    allCorrect: results.every(result => result.status === 'correct'),
    submittedAt,
  };
}

export function recordPracticeAttempt(data, attempt) {
  if (data.practiceAttempts.some(record => record.attemptId === attempt.attemptId)) return data;
  data.practiceAttempts.push(attempt);
  if (attempt.sources.length === 1) return data;

  const key = pairKey(...attempt.sources.map(source => source.clipId));
  const current = data.pairReviews.find(record => record.pairKey === key);
  const missedBird = attempt.results.some(({ status }) => status === 'wrong-bird' || status === 'unknown');
  if (missedBird) {
    if (current) {
      current.status = 'needs-review';
      current.lastMissAt = attempt.submittedAt;
    } else {
      data.pairReviews.push({
        pairKey: key, status: 'needs-review', lastMissAt: attempt.submittedAt, lastAchievedAt: null,
      });
    }
  } else if (attempt.allCorrect && current?.status === 'needs-review') {
    current.status = 'achieved';
    current.lastAchievedAt = attempt.submittedAt;
  }
  return data;
}
