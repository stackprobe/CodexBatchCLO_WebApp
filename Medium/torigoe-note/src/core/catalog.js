import {
  CALL_TYPES, DIFFICULTIES, freezeData, hasOption, isId, isRecord, isSeconds,
  isUnique, pairKey, validateFeatures,
} from './model.js';

const catalogUrl = new URL('../../data/catalog.json', import.meta.url);
const sourceUrl = new URL('../../', import.meta.url);
const audioPathPattern = /^assets\/audio\/[a-z0-9-]+\.(wav|mp3|ogg|m4a)$/;
const hasName = value => typeof value === 'string' && value.trim().length > 0;

function requireValid(condition, location) {
  if (!condition) throw new Error(`図鑑データの「${location}」に無効な項目があります。`);
}

function indexEntries(entries, idField, minimum, validate) {
  requireValid(Array.isArray(entries) && entries.length >= minimum, idField);
  const index = new Map();
  for (const entry of entries) {
    const id = entry?.[idField];
    requireValid(isRecord(entry) && isId(id) && !index.has(id), idField);
    requireValid(validate(entry), id);
    index.set(id, entry);
  }
  return index;
}

function validOrder(entry) {
  return Number.isSafeInteger(entry.displayOrder) && entry.displayOrder >= 0;
}

function validIntervals(intervals, duration) {
  return Array.isArray(intervals) && intervals.length > 0 &&
    intervals.every(range => isRecord(range) && isSeconds(range.startSec) &&
      isSeconds(range.endSec) && range.startSec < range.endSec && range.endSec <= duration);
}

function validClip(clip, birds) {
  return birds.has(clip.birdId) && hasOption(CALL_TYPES, clip.callType) &&
    typeof clip.audioPath === 'string' && audioPathPattern.test(clip.audioPath) &&
    isSeconds(clip.durationSec) && clip.durationSec > 0 && validOrder(clip) &&
    validateFeatures(clip.features) && validIntervals(clip.vocalIntervals, clip.durationSec) &&
    validIntervals(clip.phrases, clip.durationSec) &&
    Array.isArray(clip.pitchPoints) && clip.pitchPoints.length > 0 &&
    clip.pitchPoints.every((point, index, points) =>
      isRecord(point) && isSeconds(point.timeSec) && Number.isInteger(point.level) &&
      point.level >= 1 && point.level <= 5 &&
      (index === 0 || points[index - 1].timeSec < point.timeSec) &&
      clip.vocalIntervals.some(range => range.startSec <= point.timeSec && point.timeSec <= range.endSec));
}

function hasVocalOverlap(first, second, clips) {
  return clips.get(first.clipId).vocalIntervals.some(a =>
    clips.get(second.clipId).vocalIntervals.some(b =>
      Math.max(a.startSec + first.offsetSec, b.startSec + second.offsetSec) <
      Math.min(a.endSec + first.offsetSec, b.endSec + second.offsetSec)));
}

function validPrompt(prompt, clips, birds) {
  if (!hasOption(DIFFICULTIES, prompt.difficulty) || !Array.isArray(prompt.sources) ||
      prompt.sources.length !== (prompt.difficulty === 'single' ? 1 : 2) ||
      !prompt.sources.every(source => isRecord(source) && clips.has(source.clipId) &&
        isSeconds(source.offsetSec) && Number.isFinite(source.offsetSec + clips.get(source.clipId).durationSec))) return false;

  const answers = prompt.sources.map(source => clips.get(source.clipId).birdId);
  const choices = prompt.choiceBirdIds;
  return isUnique(answers) && Array.isArray(choices) && isUnique(choices) &&
    choices.every(id => birds.has(id)) && answers.every(id => choices.includes(id)) &&
    choices.length > answers.length &&
    (prompt.difficulty === 'single' || hasVocalOverlap(...prompt.sources, clips));
}

const inDisplayOrder = index => [...index.values()].sort((a, b) =>
  a.displayOrder - b.displayOrder);

export function validateCatalog(data) {
  requireValid(isRecord(data), '全体');
  const environments = indexEntries(data.environments, 'environmentId', 1,
    entry => hasName(entry.name) && validOrder(entry) && !['all', 'unknown'].includes(entry.environmentId));
  const birds = indexEntries(data.birds, 'birdId', 3,
    entry => hasName(entry.name) && validOrder(entry) &&
      Array.isArray(entry.environmentIds) && entry.environmentIds.length > 0 &&
      isUnique(entry.environmentIds) && entry.environmentIds.every(id => environments.has(id)));
  const clips = indexEntries(data.clips, 'clipId', birds.size, entry => validClip(entry, birds));
  const prompts = indexEntries(data.prompts, 'promptId', 2, entry => validPrompt(entry, clips, birds));

  const orderedBirds = inDisplayOrder(birds);
  const orderedClips = inDisplayOrder(clips);
  const promptsByPair = new Map();
  for (const prompt of prompts.values()) {
    if (prompt.difficulty === 'overlap') {
      const key = pairKey(...prompt.sources.map(source => source.clipId));
      if (!promptsByPair.has(key)) promptsByPair.set(key, []);
      promptsByPair.get(key).push(prompt);
    }
  }

  const clipsByBird = new Map(orderedBirds.map(bird =>
    [bird.birdId, orderedClips.filter(clip => clip.birdId === bird.birdId)]));
  requireValid([...environments.keys()].every(id =>
    orderedBirds.some(bird => bird.environmentIds.includes(id))), '環境ごとの掲載種');
  requireValid([...clipsByBird.values()].every(examples => examples.length > 0), '鳥ごとの音声例');
  requireValid([...clipsByBird.values()].some(examples =>
    new Set(examples.map(clip => clip.callType)).size === 2), 'さえずりと地鳴き');
  requireValid([...prompts.values()].some(prompt => prompt.difficulty === 'single') &&
    promptsByPair.size > 0, '難易度ごとの問題');

  const empty = Object.freeze([]);
  for (const examples of clipsByBird.values()) freezeData(examples);
  for (const examples of promptsByPair.values()) freezeData(examples);

  return freezeData({
    environments: inDisplayOrder(environments),
    birds: orderedBirds,
    clips: orderedClips,
    prompts: [...prompts.values()],
    getEnvironment: id => environments.get(id),
    getBird: id => birds.get(id),
    getClip: id => clips.get(id),
    getPrompt: id => prompts.get(id),
    getClipsForBird: id => clipsByBird.get(id) ?? empty,
    getPromptsForPair: key => promptsByPair.get(key) ?? empty,
    getAudioUrl: id => clips.has(id) ? new URL(clips.get(id).audioPath, sourceUrl).href : null,
  });
}

export async function loadCatalog({ fetcher = globalThis.fetch } = {}) {
  let response;
  try {
    response = await fetcher(catalogUrl, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (cause) {
    throw new Error('図鑑データ（data/catalog.json）を取得できませんでした。', { cause });
  }
  let data;
  try {
    data = await response.json();
  } catch (cause) {
    throw new Error('図鑑データ（data/catalog.json）のJSONを読み取れませんでした。', { cause });
  }
  return validateCatalog(data);
}
