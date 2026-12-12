import { getTravelMinutes, savePlace } from './catalog.js';
import { getDayVisits } from './day.js';
import { MAX_MINUTES, PLAN_STATUS, ValidationError } from './model.js';
import { getElapsedSeconds } from './time.js';

const MINUTE_MS = 60_000;

export function listFinishedPlans(data) {
  return data.plans.filter(({ status }) => status === PLAN_STATUS.finished)
    .sort((a, b) => b.endedAtMs - a.endedAtMs);
}

function measuredStay(data, visit) {
  if (visit.arrivedAtMs === null || visit.completedAtMs === null) return null;
  const elapsedMs = visit.completedAtMs - visit.arrivedAtMs;
  const minutes = Math.round(elapsedMs / MINUTE_MS);
  const place = data.places.find(({ id }) => id === visit.placeId);
  let reason;
  if (elapsedMs > MAX_MINUTES * MINUTE_MS || minutes > MAX_MINUTES) {
    reason = `実測滞在時間または反映後の値が上限（${MAX_MINUTES}分）を超えています。`;
  } else if (!place) {
    reason = '訪問先が削除されているため反映できません。';
  }
  return {
    seconds: getElapsedSeconds(visit.arrivedAtMs, visit.completedAtMs),
    minutes, place, reason,
  };
}

export function getReview(data, planId) {
  const plan = data.plans.find(({ id, status }) => id === planId && status === PLAN_STATUS.finished);
  if (!plan) return null;
  const { stationId, gateId } = plan.original.train;
  const history = data.actions.filter((entry) => entry.planId === planId);
  const gateArrival = history.findLast(({ type, pointId }) => type === 'arrived' && pointId === gateId);
  const visits = getDayVisits(data, planId).map((visit) => ({ ...visit, measured: measuredStay(data, visit) }));
  const points = [gateId, ...plan.placeIds, gateId];
  const legs = points.slice(1).map((toPointId, index) => {
    const fromPointId = points[index];
    return { fromPointId, toPointId,
      travelMinutes: getTravelMinutes(plan.original.segments, stationId, fromPointId, toPointId),
      stayMinutes: visits[index]?.stayMinutes };
  });
  return {
    plan, visits, legs,
    gateArrivalAtMs: gateArrival?.atMs
      ?? (plan.lastArrival.atMs > plan.actualStartAtMs ? plan.lastArrival.atMs : null),
    trainChanges: history.filter(({ type }) => type === 'trainChanged'),
    arrivalsByPoint: new Map(history.filter(({ type }) => type === 'arrived')
      .map(({ pointId, atMs }) => [pointId, atMs])),
  };
}

export function applyMeasuredStay(data, planId, visitId) {
  const review = getReview(data, planId);
  const visit = review?.visits.find(({ id }) => id === visitId);
  if (!visit?.measured) {
    throw new ValidationError('stayMinutes', '終了済みの計画で到着と完了を記録した訪問を選んでください。');
  }
  const { minutes, place, reason } = visit.measured;
  if (reason) throw new ValidationError('stayMinutes', reason);
  return savePlace(data, { ...place, stayMinutes: minutes }, place.id);
}
