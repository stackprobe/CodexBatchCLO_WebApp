import { findNextTrain, getTravelMinutes, saveSegment } from './catalog.js';
import { createId, PLAN_STATUS, validateMinutes, ValidationError, VISIT_STATUS } from './model.js';
import { captureLocalDateTime, getGateDeadlineMs, isEpochMs, parseLocalDateTime } from './time.js';

const MINUTE_MS = 60_000;

export function getDayVisits(data, planId) {
  return data.visits.filter((visit) => visit.planId === planId).sort((a, b) => a.order - b.order);
}

function activePlan(data, planId) {
  const plan = data.plans.find(({ id, status }) => id === planId && status === PLAN_STATUS.active);
  if (!plan) throw new ValidationError('form', '進行中の計画が見つかりません。');
  return plan;
}

function trainSnapshot(data, train) {
  const station = data.stations.find(({ id }) => id === train.stationId);
  const direction = data.directions.find(({ id }) => id === train.directionId);
  return structuredClone({ ...train, stationName: station.name, directionName: direction.name, gateId: station.gateId });
}

function nextTrain(data, plan, nowMs) {
  const next = findNextTrain(data, plan.currentTrain, nowMs);
  if (next?.id !== plan.currentTrain.id) return next;
  return findNextTrain(data, next, nowMs);
}

export function calculateRemaining(plan, visits, nowMs, { skipPlaceId, train = plan.currentTrain } = {}) {
  const { lastArrival, movement } = plan;
  const { stationId, gateId } = plan.original.train;
  const pending = visits.filter(({ status, placeId }) => status === VISIT_STATUS.pending && placeId !== skipPlaceId);
  const staying = visits.find(({ status }) => status === VISIT_STATUS.staying);
  const steps = [];
  const missingSegments = [];
  let elapsedMs = 0;
  let fromPointId = lastArrival.pointId;

  function add(type, remainingMs, details) {
    if (remainingMs !== null) elapsedMs += remainingMs;
    steps.push({ type, seconds: remainingMs === null ? null : Math.ceil(remainingMs / 1000), ...details });
  }

  function travel(toPointId) {
    if (fromPointId === toPointId) return;
    const segment = { stationId, fromPointId, toPointId };
    const minutes = getTravelMinutes(plan.knownSegments, stationId, fromPointId, toPointId);
    if (minutes === null) missingSegments.push(segment);
    add('travel', minutes === null ? null : minutes * MINUTE_MS, segment);
    fromPointId = toPointId;
  }

  if (movement) {
    add('moving', Math.max(0, movement.eta.epochMs - nowMs), { fromPointId, toPointId: movement.toPointId });
    fromPointId = movement.toPointId;
  }
  if (staying) {
    const usedMs = Math.max(0, nowMs - staying.arrivedAtMs);
    add('staying', Math.max(0, staying.stayMinutes * MINUTE_MS - usedMs), { pointId: staying.placeId });
  }
  for (const visit of pending) {
    travel(visit.placeId);
    add('stay', visit.stayMinutes * MINUTE_MS, { pointId: visit.placeId });
  }
  travel(gateId);

  const deadlineMs = getGateDeadlineMs(train);
  return {
    steps, missingSegments, deadlineMs,
    durationSeconds: missingSegments.length ? null : Math.ceil(elapsedMs / 1000),
    marginSeconds: missingSegments.length ? null : Math.floor((deadlineMs - nowMs - elapsedMs) / 1000),
  };
}

export function buildOptions(data, planId, nowMs) {
  const plan = activePlan(data, planId);
  const visits = getDayVisits(data, planId);
  const next = nextTrain(data, plan, nowMs);
  const nextSnapshot = next && trainSnapshot(data, next);
  return {
    current: { train: plan.currentTrain, ...calculateRemaining(plan, visits, nowMs) },
    skips: visits.filter(({ status }) => status === VISIT_STATUS.pending).map((visit) => ({
      visit, train: plan.currentTrain, ...calculateRemaining(plan, visits, nowMs, { skipPlaceId: visit.placeId }),
    })),
    next: nextSnapshot && { train: nextSnapshot, ...calculateRemaining(plan, visits, nowMs, { train: nextSnapshot }) },
  };
}

export function getActualTrainChoices(data, plan, nowMs) {
  const { stationId, directionId } = plan.original.train;
  const changes = data.actions.filter(({ planId, type }) => planId === plan.id && type === 'trainChanged').reverse();
  const registered = data.trains.filter((train) => train.stationId === stationId && train.directionId === directionId
    && train.departure.epochMs <= nowMs).map((train) => trainSnapshot(data, train));
  const choices = new Map();
  for (const train of [plan.currentTrain, plan.original.train, ...changes.flatMap(({ fromTrain, toTrain }) =>
    [toTrain, fromTrain]), ...registered]) {
    if (!choices.has(train.id)) choices.set(train.id, train);
  }
  return [...choices.values()].sort((a, b) => a.departure.epochMs - b.departure.epochMs);
}

export function saveDaySegment(data, planId, input) {
  const plan = activePlan(data, planId);
  const { stationId, gateId } = plan.original.train;
  const { fromPointId, toPointId } = input;
  if (input.stationId !== stationId || fromPointId === toPointId
    || ![fromPointId, toPointId].every((pointId) => pointId === gateId || plan.placeIds.includes(pointId))) {
    throw new ValidationError('form', 'この計画の行程にある異なる二地点を指定してください。');
  }
  if (getTravelMinutes(plan.knownSegments, stationId, fromPointId, toPointId) !== null) {
    throw new ValidationError('form', 'この計画には区間時間が取り込み済みです。');
  }
  const travelMinutes = validateMinutes(input.travelMinutes, 'travelMinutes');
  const segment = { stationId, fromPointId, toPointId, travelMinutes };
  // 削除・移籍済みの地点は、計画の写しで引き続き使用する。
  if ([fromPointId, toPointId].every((pointId) => pointId === gateId
    || data.places.some(({ id, stationId: placeStation }) => id === pointId && placeStation === stationId))) {
    const existing = data.segments.find((row) => row.stationId === stationId
      && row.fromPointId === fromPointId && row.toPointId === toPointId);
    saveSegment(data, segment, existing);
  }
  plan.knownSegments.push(segment);
}

export function applyDayAction(data, planId, action, nowMs) {
  const plan = activePlan(data, planId);
  const previous = data.actions.findLast((entry) => entry.planId === planId);
  if (!isEpochMs(nowMs) || nowMs < (previous?.atMs ?? plan.actualStartAtMs)) {
    throw new ValidationError('form', '端末の現在時刻が前の記録より前です。端末の時刻を確認してください。');
  }
  const { stationId, gateId } = plan.original.train;
  const { lastArrival, movement } = plan;
  const visits = getDayVisits(data, planId);
  const pending = visits.filter(({ status }) => status === VISIT_STATUS.pending);
  const staying = visits.find(({ status }) => status === VISIT_STATUS.staying);
  const log = (type, details) => data.actions.push({ id: createId(), planId, atMs: nowMs, type, ...details });
  const skip = (visit) => {
    visit.status = VISIT_STATUS.skipped;
    visit.skippedAtMs = nowMs;
    log('visitSkipped', { pointId: visit.placeId });
  };

  switch (action.type) {
    case 'moveStarted': {
      const fromPointId = lastArrival.pointId;
      const toPointId = pending[0]?.placeId ?? gateId;
      if (movement || staying || fromPointId === toPointId || action.toPointId !== toPointId) {
        throw new ValidationError('form', '現在の行程では指定の移動を開始できません。');
      }
      const minutes = getTravelMinutes(plan.knownSegments, stationId, fromPointId, toPointId);
      if (minutes === null) throw new ValidationError('form', '移動前に区間時間を入力してください。');
      const eta = captureLocalDateTime(nowMs + minutes * MINUTE_MS);
      plan.movement = { fromPointId, toPointId, startedAtMs: nowMs, eta };
      log(action.type, { fromPointId, toPointId, eta });
      break;
    }
    case 'etaChanged': {
      if (!movement) throw new ValidationError('form', '移動中に到着見込みを変更できます。');
      const eta = parseLocalDateTime(action.date, action.time);
      if (eta.epochMs < nowMs) throw new ValidationError('time', '現在以降の到着見込みを入力してください。');
      if (eta.epochMs === movement.eta.epochMs) throw new ValidationError('time', '変更する到着見込みを入力してください。');
      movement.eta = eta;
      log(action.type, { eta });
      break;
    }
    case 'arrived': {
      if (!movement) throw new ValidationError('form', '到着を記録できる移動がありません。');
      const pointId = movement.toPointId;
      const visit = pending.find(({ placeId }) => placeId === pointId);
      if (visit) {
        visit.status = VISIT_STATUS.staying;
        visit.arrivedAtMs = nowMs;
      }
      plan.lastArrival = { pointId, atMs: nowMs };
      plan.movement = null;
      log(action.type, { pointId });
      break;
    }
    case 'visitCompleted':
      if (!staying) throw new ValidationError('form', '完了を記録できる滞在がありません。');
      staying.status = VISIT_STATUS.completed;
      staying.completedAtMs = nowMs;
      log(action.type, { pointId: staying.placeId });
      break;
    case 'visitSkipped': {
      const visit = pending.find(({ placeId }) => placeId === action.pointId);
      if (!visit) throw new ValidationError('form', '見送りできるのは未訪問の訪問先です。');
      skip(visit);
      break;
    }
    case 'skipRemaining':
      if (!pending.length) throw new ValidationError('form', '未訪問の訪問先はありません。');
      pending.forEach(skip);
      break;
    case 'trainChanged': {
      const candidate = nextTrain(data, plan, nowMs);
      if (!candidate || candidate.id !== action.trainId) {
        throw new ValidationError('form', '表示されていた次便に変更できません。最新の比較案を確認してください。');
      }
      const toTrain = trainSnapshot(data, candidate);
      log(action.type, { fromTrain: plan.currentTrain, toTrain });
      plan.currentTrain = toTrain;
      break;
    }
    case 'planFinished': {
      if (movement || lastArrival.pointId !== gateId) {
        throw new ValidationError('form', '改札に戻ってから終了してください。');
      }
      const actualTrain = action.trainId === null ? null
        : getActualTrainChoices(data, plan, nowMs).find(({ id }) => id === action.trainId);
      if (actualTrain === undefined || (actualTrain && actualTrain.departure.epochMs > nowMs)) {
        throw new ValidationError('actualTrain', '実際に利用した発車済みの便、または「利用なし」を選んでください。');
      }
      pending.forEach(skip);
      Object.assign(plan, { status: PLAN_STATUS.finished, endedAtMs: nowMs, actualTrain });
      log(action.type);
      break;
    }
    default:
      throw new ValidationError('form', '指定された操作を記録できません。');
  }
  plan.updatedAtMs = nowMs;
  return plan;
}
