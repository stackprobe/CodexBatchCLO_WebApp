import { FEATURE_OPTIONS, UNKNOWN, fromLocalDateTime, toLocalDateTime } from '../core/model.js';

export const FEATURE_LABELS = {
  pitch: '音の高さ',
  interval: '鳴く間隔',
  repetition: '節の繰り返し',
};

export function matchObservationClips(catalog, environmentId, features) {
  const known = Object.keys(FEATURE_OPTIONS).filter(key => features[key] !== UNKNOWN);
  return catalog.clips
    .filter(clip => environmentId === UNKNOWN || catalog.getBird(clip.birdId).environmentIds.includes(environmentId))
    .map(clip => ({ clip, matches: known.filter(key => clip.features[key] === features[key]) }))
    .filter(result => result.matches.length > 0)
    .sort((a, b) => b.matches.length - a.matches.length);
}

export function validateObservation(draft, baseline, now = new Date()) {
  const errors = {};
  const observedAt = baseline && draft.localTime === toLocalDateTime(baseline.observedAt) ?
    baseline.observedAt : fromLocalDateTime(draft.localTime);
  if (!observedAt) errors.localTime = '実在する観察日時を入力してください。';
  else if (new Date(observedAt) > now) errors.localTime = '現在より後の日時は保存できません。';
  if (Object.keys(FEATURE_OPTIONS).every(key => draft.features[key] === UNKNOWN)) {
    errors.pitch = '音の高さ、鳴く間隔、節の繰り返しから、わかる特徴を1項目以上選んでください。';
  }
  const note = draft.note.trim();
  if (note.length > 500) errors.note = '自由メモは前後の空白を除いて500文字以内で入力してください。';
  if (draft.status === 'decided' && !draft.candidateClipIds.includes(draft.decidedClipId)) {
    errors.decidedClipId = '候補に追加した音声例から1つ選んでください。';
  }
  const { localTime, ...record } = draft;
  return {
    errors,
    record: {
      ...record,
      observedAt,
      note,
      decidedClipId: record.status === 'decided' ? record.decidedClipId : null,
      updatedAt: now.toISOString(),
    },
  };
}
