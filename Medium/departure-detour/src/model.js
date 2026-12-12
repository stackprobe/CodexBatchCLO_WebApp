import { isEpochMs, validateStoredDateTime, ValidationError } from './time.js';

export { ValidationError } from './time.js';
export const SCHEMA_VERSION = 1;
export const MAX_MINUTES = 1440;
export const PLAN_STATUS = Object.freeze({ draft: 'draft', active: 'active', finished: 'finished' });
export const VISIT_STATUS = Object.freeze({
  pending: 'pending', staying: 'staying', completed: 'completed', skipped: 'skipped',
});
const COLLECTIONS = ['stations', 'directions', 'trains', 'places', 'segments', 'plans', 'visits', 'actions'];
const UUID = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

export function createId() {
  if (typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function validateName(value, field = 'name') {
  const name = typeof value === 'string' ? value.trim() : '';
  requireValue(name.length > 0 && [...name].length <= 80, field, '名称を1〜80文字で入力してください。');
  return name;
}

export function validateMinutes(value, field = 'minutes') {
  if (value == null || (typeof value === 'string' && value.trim() === '')) {
    throw new ValidationError(field, '分数を入力してください。');
  }
  const minutes = typeof value === 'string' && /^[+-]?\d+$/.test(value.trim()) ? Number(value) : value;
  requireValue(Number.isInteger(minutes) && minutes >= 0 && minutes <= MAX_MINUTES,
    field, `0〜${MAX_MINUTES}の整数を入力してください。`);
  return minutes;
}

export function createEmptyData() {
  return Object.fromEntries(COLLECTIONS.map((key) => [key, []]));
}

function requireValue(condition, field, message = '保存された項目の形式が正しくありません。') {
  if (!condition) throw new ValidationError(field, message);
}

function invalidReference(field) {
  throw new ValidationError(field, '参照先が存在しないか、所属する駅が一致しません。');
}

function record(value, field) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value), field);
}

function unique(values, field) {
  requireValue(new Set(values).size === values.length, field, 'データが重複しています。');
}

function id(value, field) {
  requireValue(typeof value === 'string' && UUID.test(value), field, 'IDの形式が正しくありません。');
  return value.toLowerCase();
}

function reference(map, key, field) {
  return map.get(key) ?? invalidReference(field);
}

function savedMinutes(value, field) {
  requireValue(typeof value === 'number', field);
  validateMinutes(value, field);
}

function validateTrain(train, field) {
  record(train, field);
  id(train.id, field);
  id(train.stationId, field);
  id(train.directionId, field);
  validateStoredDateTime(train.departure, `${field}.departure`);
  requireValue(train.serviceDate === train.departure.localDate, `${field}.serviceDate`);
  savedMinutes(train.preparationMinutes, `${field}.preparationMinutes`);
}

function validateTrainSnapshot(train, field, originalTrain) {
  validateTrain(train, field);
  id(train.gateId, field);
  validateName(train.stationName, field);
  validateName(train.directionName, field);
  if (originalTrain && (train.stationId !== originalTrain.stationId
    || train.directionId !== originalTrain.directionId || train.gateId !== originalTrain.gateId)) {
    invalidReference(field);
  }
}

function validateSegments(segments, pointStations, field, stationId) {
  requireValue(Array.isArray(segments), field);
  const keys = [];
  for (const segment of segments) {
    record(segment, field);
    requireValue(segment.fromPointId !== segment.toPointId, field, '区間の起点と終点が同じです。');
    const fromStation = reference(pointStations, segment.fromPointId, field);
    const toStation = reference(pointStations, segment.toPointId, field);
    if (segment.stationId !== fromStation || segment.stationId !== toStation
      || (stationId && segment.stationId !== stationId)) invalidReference(field);
    savedMinutes(segment.travelMinutes, `${field}.travelMinutes`);
    keys.push(JSON.stringify([segment.stationId, segment.fromPointId, segment.toPointId]));
  }
  unique(keys, field);
}

function validateMasters(data) {
  const stations = new Map(data.stations.map((station) => [station.id, station]));
  const directions = new Map(data.directions.map((direction) => [direction.id, direction]));
  const places = new Map(data.places.map((place) => [place.id, place]));
  const trains = new Map(data.trains.map((train) => [train.id, train]));
  const pointStations = new Map(data.stations.map(({ id, gateId }) => [gateId, id]));
  unique(data.stations.map(({ name }) => validateName(name, 'stations.name')), 'stations.name');

  for (const [collection, rows] of [['directions', data.directions], ['places', data.places]]) {
    const names = rows.map(({ stationId, name }) => {
      reference(stations, stationId, `${collection}.stationId`);
      return JSON.stringify([stationId, validateName(name, `${collection}.name`)]);
    });
    unique(names, `${collection}.name`);
  }
  for (const place of data.places) {
    savedMinutes(place.stayMinutes, 'places.stayMinutes');
    pointStations.set(place.id, place.stationId);
  }
  const trainKeys = data.trains.map((train) => {
    validateTrain(train, 'trains');
    if (reference(directions, train.directionId, 'trains.directionId').stationId !== train.stationId) {
      invalidReference('trains.stationId');
    }
    return JSON.stringify([train.stationId, train.directionId, train.departure.epochMs]);
  });
  unique(trainKeys, 'trains.departure');
  validateSegments(data.segments, pointStations, 'segments');
  return { places, trains };
}

function epoch(value, field, earliest = -Infinity, latest = Infinity) {
  requireValue(isEpochMs(value) && value >= earliest && value <= latest, field, '記録日時が正しくありません。');
}

function validateStartedPlan(plan) {
  const { original, lastArrival, movement } = plan;
  record(original, 'plans.original');
  validateTrainSnapshot(original.train, 'plans.original.train');
  requireValue(plan.trainId === original.train.id, 'plans.trainId');
  validateStoredDateTime(original.plannedStart, 'plans.original.plannedStart');
  requireValue(plan.plannedStart !== null && ['epochMs', 'localDate', 'localTime', 'utcOffsetMinutes']
    .every((key) => plan.plannedStart[key] === original.plannedStart[key])
    && original.plannedStart.epochMs < original.train.departure.epochMs, 'plans.original.plannedStart');
  requireValue(Array.isArray(original.places), 'plans.original.places');
  const points = new Map([[original.train.gateId, original.train.stationId]]);
  unique([original.train.gateId, ...original.places.map((place) => {
    record(place, 'plans.original.places');
    validateName(place.name, 'plans.original.places.name');
    savedMinutes(place.stayMinutes, 'plans.original.places.stayMinutes');
    points.set(place.id, original.train.stationId);
    return id(place.id, 'plans.original.places.id');
  })].map((pointId) => pointId.toLowerCase()), 'plans.original.places.id');
  for (const pointId of plan.placeIds) {
    if (pointId === original.train.gateId) invalidReference('plans.placeIds');
    reference(points, pointId, 'plans.placeIds');
  }
  validateSegments(original.segments, points, 'plans.original.segments', original.train.stationId);
  validateSegments(plan.knownSegments, points, 'plans.knownSegments', original.train.stationId);
  record(original.calculation, 'plans.original.calculation');
  for (const key of ['travelSeconds', 'staySeconds', 'durationSeconds', 'availableSeconds', 'marginSeconds']) {
    requireValue(Number.isSafeInteger(original.calculation[key]), `plans.original.calculation.${key}`);
  }
  validateTrainSnapshot(plan.currentTrain, 'plans.currentTrain', original.train);
  epoch(plan.actualStartAtMs, 'plans.actualStartAtMs', -Infinity, original.train.departure.epochMs - 1);
  record(lastArrival, 'plans.lastArrival');
  reference(points, lastArrival.pointId, 'plans.lastArrival.pointId');
  epoch(lastArrival.atMs, 'plans.lastArrival.atMs', plan.actualStartAtMs);
  if (movement !== null) {
    record(movement, 'plans.movement');
    requireValue(movement.fromPointId === lastArrival.pointId && movement.fromPointId !== movement.toPointId,
      'plans.movement');
    reference(points, movement.toPointId, 'plans.movement.toPointId');
    epoch(movement.startedAtMs, 'plans.movement.startedAtMs', lastArrival.atMs);
    validateStoredDateTime(movement.eta, 'plans.movement.eta', { allowWithinMinute: true });
  }
  if (plan.status === PLAN_STATUS.finished) {
    requireValue(movement === null && lastArrival.pointId === original.train.gateId, 'plans.lastArrival');
    epoch(plan.endedAtMs, 'plans.endedAtMs', lastArrival.atMs);
    if (plan.actualTrain !== null) {
      validateTrainSnapshot(plan.actualTrain, 'plans.actualTrain', original.train);
      requireValue(plan.actualTrain.departure.epochMs <= plan.endedAtMs, 'plans.actualTrain');
    }
  } else {
    requireValue(plan.endedAtMs == null && plan.actualTrain == null, 'plans.status');
  }
  return { plan, points, train: original.train, places: new Map(original.places.map((place) => [place.id, place])) };
}

function validatePlans(rows, { trains, places }) {
  const started = new Map();
  let activeCount = 0;
  for (const plan of rows) {
    requireValue(typeof plan.status === 'string' && Object.hasOwn(PLAN_STATUS, plan.status), 'plans.status');
    epoch(plan.updatedAtMs, 'plans.updatedAtMs');
    requireValue(Array.isArray(plan.placeIds), 'plans.placeIds');
    unique(plan.placeIds, 'plans.placeIds');
    if (plan.plannedStart !== null) validateStoredDateTime(plan.plannedStart, 'plans.plannedStart');
    if (plan.status === PLAN_STATUS.draft) {
      const train = reference(trains, plan.trainId, 'plans.trainId');
      for (const placeId of plan.placeIds) {
        if (reference(places, placeId, 'plans.placeIds').stationId !== train.stationId) {
          invalidReference('plans.placeIds');
        }
      }
    } else {
      started.set(plan.id, validateStartedPlan(plan));
      if (plan.status === PLAN_STATUS.active) activeCount++;
    }
  }
  requireValue(activeCount <= 1, 'plans.status', '進行中の計画は1件までです。');
  return started;
}

function validateVisits(visits, started) {
  const visitsByPlan = new Map();
  for (const visit of visits) {
    const { plan, places } = reference(started, visit.planId, 'visits.planId');
    const place = reference(places, visit.placeId, 'visits.placeId');
    requireValue(typeof visit.status === 'string' && Object.hasOwn(VISIT_STATUS, visit.status), 'visits.status');
    requireValue(Number.isInteger(visit.order) && plan.placeIds[visit.order] === visit.placeId, 'visits.order');
    requireValue(visit.name === place.name && visit.stayMinutes === place.stayMinutes, 'visits');

    const hasArrived = [VISIT_STATUS.staying, VISIT_STATUS.completed].includes(visit.status);
    const expectedTimes = {
      arrivedAtMs: hasArrived,
      completedAtMs: visit.status === VISIT_STATUS.completed,
      skippedAtMs: visit.status === VISIT_STATUS.skipped,
    };
    for (const [key, recorded] of Object.entries(expectedTimes)) {
      if (recorded) epoch(visit[key], `visits.${key}`, plan.actualStartAtMs, plan.endedAtMs ?? Infinity);
      else requireValue(visit[key] === null, `visits.${key}`);
    }
    if (expectedTimes.completedAtMs) {
      requireValue(visit.arrivedAtMs <= visit.completedAtMs, 'visits.completedAtMs');
    }
    if (!visitsByPlan.has(plan.id)) visitsByPlan.set(plan.id, []);
    visitsByPlan.get(plan.id).push(visit);
  }
  for (const { plan } of started.values()) {
    const group = visitsByPlan.get(plan.id) ?? [];
    unique(group.map(({ order }) => order), 'visits.order');
    requireValue(group.length === plan.placeIds.length, 'visits', '計画と訪問記録が一致しません。');
    const staying = group.filter(({ status }) => status === VISIT_STATUS.staying);
    requireValue(staying.length <= 1 && staying.every(({ placeId }) => !plan.movement
      && plan.lastArrival.pointId === placeId), 'visits.status');
    if (plan.status === PLAN_STATUS.finished) {
      requireValue(group.every(({ status }) => [VISIT_STATUS.completed, VISIT_STATUS.skipped].includes(status)), 'visits.status');
    }
  }
}

function validateActions(actions, started) {
  const previousTimes = new Map();
  const finished = new Set();
  for (const action of actions) {
    const { plan, points, train } = reference(started, action.planId, 'actions.planId');
    requireValue(!finished.has(plan.id), 'actions.type', '終了後に行動が記録されています。');
    epoch(action.atMs, 'actions.atMs', previousTimes.get(plan.id) ?? plan.actualStartAtMs, plan.endedAtMs ?? Infinity);
    previousTimes.set(plan.id, action.atMs);
    switch (action.type) {
      case 'moveStarted':
        requireValue(action.fromPointId !== action.toPointId, 'actions.toPointId');
        reference(points, action.fromPointId, 'actions.fromPointId');
        reference(points, action.toPointId, 'actions.toPointId');
        validateStoredDateTime(action.eta, 'actions.eta', { allowWithinMinute: true });
        break;
      case 'etaChanged':
        validateStoredDateTime(action.eta, 'actions.eta');
        break;
      case 'arrived':
        reference(points, action.pointId, 'actions.pointId');
        break;
      case 'visitCompleted':
      case 'visitSkipped':
        if (!plan.placeIds.includes(action.pointId)) invalidReference('actions.pointId');
        break;
      case 'trainChanged':
        validateTrainSnapshot(action.fromTrain, 'actions.fromTrain', train);
        validateTrainSnapshot(action.toTrain, 'actions.toTrain', train);
        break;
      case 'planFinished':
        requireValue(plan.status === PLAN_STATUS.finished && action.atMs === plan.endedAtMs, 'actions.type');
        finished.add(plan.id);
        break;
      default:
        throw new ValidationError('actions.type', '行動種別が正しくありません。');
    }
  }
}

export function validateData(data) {
  record(data, 'data');
  const ids = [];
  for (const collection of COLLECTIONS) {
    requireValue(Array.isArray(data[collection]), collection, '保存されたデータの一覧が正しくありません。');
    for (const row of data[collection]) {
      record(row, collection);
      if (collection !== 'segments') ids.push(id(row.id, `${collection}.id`));
      if (collection === 'stations') ids.push(id(row.gateId, 'stations.gateId'));
    }
  }
  unique(ids, 'id');
  const started = validatePlans(data.plans, validateMasters(data));
  validateVisits(data.visits, started);
  validateActions(data.actions, started);
  return data;
}
