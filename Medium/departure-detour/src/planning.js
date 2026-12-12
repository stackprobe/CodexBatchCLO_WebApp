import { getTravelMinutes } from './catalog.js';
import { createId, PLAN_STATUS, ValidationError, VISIT_STATUS } from './model.js';
import { captureLocalDateTime, getElapsedSeconds, getGateDeadlineMs, getLocalDateTime, isEpochMs, parseLocalDateTime,
  validateStoredDateTime } from './time.js';

export function defaultPlannedStart(train, nowMs) {
  if (getLocalDateTime(nowMs).localDate !== train.serviceDate) return null;
  const now = new Date(nowMs);
  return captureLocalDateTime(nowMs - now.getSeconds() * 1000 - now.getMilliseconds());
}

export function resolvePlannedStart(date, time, previous) {
  if (!date && !time) return null;
  if (previous?.localDate === date && previous.localTime === time) return previous;
  return parseLocalDateTime(date, time);
}

function getDraft(data, planId) {
  const draft = data.plans.find(({ id }) => id === planId);
  if (draft?.status !== PLAN_STATUS.draft) {
    throw new ValidationError('form', '編集できる下書きが見つかりません。');
  }
  return draft;
}

function draftRoute(data, { trainId, placeIds }) {
  const train = data.trains.find(({ id }) => id === trainId);
  const station = train && data.stations.find(({ id }) => id === train.stationId);
  const direction = station && data.directions.find(({ id, stationId }) =>
    id === train.directionId && stationId === station.id);
  if (!direction) throw new ValidationError('trainId', '登録済みの便を選択してください。');

  if (new Set(placeIds).size !== placeIds.length) {
    throw new ValidationError('placeIds', '同じ訪問先は一度だけ追加できます。');
  }
  const stationPlaces = data.places.filter(({ stationId }) => stationId === station.id);
  const byId = new Map(stationPlaces.map((place) => [place.id, place]));
  const places = placeIds.map((id) => {
    const place = byId.get(id);
    if (!place) throw new ValidationError('placeIds', '選んだ便と同じ駅の訪問先を指定してください。');
    return place;
  });
  return { train, station, direction, stationPlaces, places };
}

export function calculateDraft(data, draft) {
  const { train, station, places } = draftRoute(data, draft);
  const points = [station.gateId, ...draft.placeIds, station.gateId];
  const legs = points.slice(1).map((toPointId, index) => ({
    stationId: station.id, fromPointId: points[index], toPointId,
    travelMinutes: getTravelMinutes(data.segments, station.id, points[index], toPointId),
    stayMinutes: places[index]?.stayMinutes ?? 0,
  }));
  const missingSegments = legs.filter(({ travelMinutes }) => travelMinutes === null);
  const travelSeconds = missingSegments.length ? null
    : legs.reduce((sum, leg) => sum + leg.travelMinutes * 60, 0);
  const staySeconds = places.reduce((sum, place) => sum + place.stayMinutes * 60, 0);
  const durationSeconds = travelSeconds === null ? null : travelSeconds + staySeconds;
  const deadlineMs = getGateDeadlineMs(train);
  const holdingSeconds = draft.plannedStart
    ? getElapsedSeconds(draft.plannedStart.epochMs, train.departure.epochMs) : null;
  const availableSeconds = draft.plannedStart ? getElapsedSeconds(draft.plannedStart.epochMs, deadlineMs) : null;
  const marginSeconds = availableSeconds === null || durationSeconds === null ? null : availableSeconds - durationSeconds;
  return { legs, missingSegments, deadlineMs, holdingSeconds, availableSeconds,
    travelSeconds, staySeconds, durationSeconds, marginSeconds };
}

export function saveDraft(data, input, nowMs, planId) {
  const previous = planId == null ? null : getDraft(data, planId);
  draftRoute(data, input);
  if (input.plannedStart !== null) validateStoredDateTime(input.plannedStart, 'date');
  const values = { trainId: input.trainId, plannedStart: input.plannedStart,
    placeIds: [...input.placeIds], updatedAtMs: nowMs };
  if (previous) return Object.assign(previous, values);
  const draft = { id: createId(), status: PLAN_STATUS.draft, ...values };
  data.plans.push(draft);
  return draft;
}

export function startPlan(data, planId, nowMs) {
  const draft = getDraft(data, planId);
  const { train, station, direction, stationPlaces, places } = draftRoute(data, draft);
  if (data.plans.some(({ status }) => status === PLAN_STATUS.active)) {
    throw new ValidationError('form', '進行中の計画があります。その計画を終了してから開始してください。');
  }
  if (!isEpochMs(nowMs)) throw new ValidationError('form', '端末の現在時刻を確認してください。');
  if (nowMs >= train.departure.epochMs) {
    throw new ValidationError('trainId', 'この便は発車済みです。発車前の便を選択してください。');
  }
  if (!draft.plannedStart) throw new ValidationError('date', '開始予定の日付と時刻を入力してください。');
  validateStoredDateTime(draft.plannedStart, 'date');
  if (draft.plannedStart.epochMs >= train.departure.epochMs) {
    throw new ValidationError('time', '発車より前の開始予定を入力してください。');
  }
  const { missingSegments, holdingSeconds, travelSeconds, staySeconds, durationSeconds, availableSeconds, marginSeconds }
    = calculateDraft(data, draft);
  if (missingSegments.length) throw new ValidationError('placeIds', '行程に必要な区間時間をすべて入力してください。');

  const original = structuredClone({
    train: { ...train, stationName: station.name, directionName: direction.name, gateId: station.gateId },
    plannedStart: draft.plannedStart,
    places: stationPlaces.map(({ id, name, stayMinutes }) => ({ id, name, stayMinutes })),
    segments: data.segments.filter(({ stationId }) => stationId === station.id),
    calculation: { holdingSeconds, travelSeconds, staySeconds, durationSeconds, availableSeconds, marginSeconds },
  });
  Object.assign(draft, {
    status: PLAN_STATUS.active,
    updatedAtMs: nowMs,
    original,
    currentTrain: structuredClone(original.train),
    knownSegments: structuredClone(original.segments),
    actualStartAtMs: nowMs,
    lastArrival: { pointId: station.gateId, atMs: nowMs },
    movement: null,
  });
  data.visits.push(...places.map(({ id, name, stayMinutes }, order) => ({
    id: createId(), planId, placeId: id, name, stayMinutes, order, status: VISIT_STATUS.pending,
    arrivedAtMs: null, completedAtMs: null, skippedAtMs: null,
  })));
  return draft;
}
