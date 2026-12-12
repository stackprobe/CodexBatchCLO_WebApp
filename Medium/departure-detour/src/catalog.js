import { createId, PLAN_STATUS, validateMinutes, validateName, ValidationError } from './model.js';
import { parseLocalDateTime } from './time.js';

function requireRow(rows, id, field, message) {
  const row = rows.find((item) => item.id === id);
  if (!row) throw new ValidationError(field, message);
  return row;
}

function editingRow(rows, id) {
  return id == null ? null : requireRow(rows, id, 'form', '編集対象が見つかりません。');
}

function stationFor(data, stationId) {
  return requireRow(data.stations, stationId, 'stationId', '駅を選択してください。');
}

function writeRow(rows, previous, values) {
  if (previous) {
    Object.assign(previous, values);
    return previous;
  }
  const row = { id: createId(), ...values };
  rows.push(row);
  return row;
}

function uniqueName(rows, previous, input, stationId) {
  const name = validateName(input);
  if (rows.some((row) => row !== previous && row.stationId === stationId && row.name.trim() === name)) {
    throw new ValidationError('name', '同じ名称が登録されています。');
  }
  return name;
}

export function saveStation(data, input, id) {
  const previous = editingRow(data.stations, id);
  const name = uniqueName(data.stations, previous, input.name);
  return writeRow(data.stations, previous, previous ? { name } : { name, gateId: createId() });
}

export function saveDirection(data, input, id) {
  const previous = editingRow(data.directions, id);
  const { id: stationId } = stationFor(data, input.stationId);
  if (previous && previous.stationId !== stationId && data.trains.some((train) => train.directionId === id)) {
    throw new ValidationError('stationId', 'この方面の便が登録されているため、所属駅を変更できません。');
  }
  const name = uniqueName(data.directions, previous, input.name, stationId);
  return writeRow(data.directions, previous, { stationId, name });
}

export function saveTrain(data, input, id) {
  const previous = editingRow(data.trains, id);
  const { id: stationId } = stationFor(data, input.stationId);
  const direction = data.directions.find((row) => row.id === input.directionId && row.stationId === stationId);
  if (!direction) throw new ValidationError('directionId', '同じ駅に登録した方面を選択してください。');
  if (previous && previous.stationId !== stationId
    && data.plans.some((plan) => plan.status === PLAN_STATUS.draft && plan.trainId === id && plan.placeIds.length)) {
    throw new ValidationError('stationId', '下書きの行程に訪問先があるため、便の所属駅を変更できません。');
  }
  const { date, time } = input;
  const departure = previous?.departure.localDate === date && previous.departure.localTime === time
    ? previous.departure : parseLocalDateTime(date, time);
  if (data.trains.some((row) => row !== previous && row.stationId === stationId
    && row.directionId === direction.id && row.departure.epochMs === departure.epochMs)) {
    throw new ValidationError('time', '同じ駅・方面・発車日時の便が登録されています。');
  }
  const preparationMinutes = validateMinutes(input.preparationMinutes, 'preparationMinutes');
  return writeRow(data.trains, previous, {
    stationId, directionId: direction.id, serviceDate: departure.localDate, departure, preparationMinutes,
  });
}

export function getTrains(data, { date, stationId, directionId } = {}) {
  return data.trains.filter((train) => (!date || train.serviceDate === date)
    && (!stationId || train.stationId === stationId)
    && (!directionId || train.directionId === directionId))
    .sort((a, b) => a.departure.epochMs - b.departure.epochMs);
}

export function findNextTrain(data, train, afterMs = -Infinity) {
  const earliest = Math.max(train.departure.epochMs, afterMs);
  let next = null;
  for (const candidate of data.trains) {
    if (candidate.stationId === train.stationId && candidate.directionId === train.directionId
      && candidate.departure.epochMs > earliest && (!next || candidate.departure.epochMs < next.departure.epochMs)) {
      next = candidate;
    }
  }
  return next;
}

export function savePlace(data, input, id) {
  const previous = editingRow(data.places, id);
  const { id: stationId } = stationFor(data, input.stationId);
  if (previous && previous.stationId !== stationId && data.segments.some((segment) => touches(segment, id))) {
    throw new ValidationError('stationId', '接続する区間があるため、訪問先の所属駅を変更できません。');
  }
  if (previous && previous.stationId !== stationId
    && data.plans.some((plan) => plan.status === PLAN_STATUS.draft && plan.placeIds.includes(id))) {
    throw new ValidationError('stationId', '下書きが参照しているため、訪問先の所属駅を変更できません。');
  }
  const name = uniqueName(data.places, previous, input.name, stationId);
  const stayMinutes = validateMinutes(input.stayMinutes, 'stayMinutes');
  return writeRow(data.places, previous, { stationId, name, stayMinutes });
}

export function getPoints(data, stationId) {
  const station = data.stations.find(({ id }) => id === stationId);
  if (!station) return [];
  return [{ id: station.gateId, name: '改札' }, ...data.places.filter((place) => place.stationId === stationId)];
}

function matchSegment(a, b) {
  return a.stationId === b.stationId && a.fromPointId === b.fromPointId && a.toPointId === b.toPointId;
}

export function getTravelMinutes(segments, stationId, fromPointId, toPointId) {
  if (fromPointId === toPointId) return 0;
  return segments.find((segment) => matchSegment(segment, { stationId, fromPointId, toPointId }))?.travelMinutes ?? null;
}

export function saveSegment(data, input, originalKey) {
  const { stationId, fromPointId, toPointId } = input;
  stationFor(data, stationId);
  const points = getPoints(data, stationId);
  for (const field of ['fromPointId', 'toPointId']) {
    if (!points.some(({ id }) => id === input[field])) {
      throw new ValidationError(field, '同じ駅の改札または訪問先を選択してください。');
    }
  }
  if (fromPointId === toPointId) {
    throw new ValidationError('toPointId', '同じ地点間は0分です。区間の登録は不要です。');
  }
  const previous = originalKey && data.segments.find((segment) => matchSegment(segment, originalKey));
  if (originalKey && !previous) throw new ValidationError('form', '編集する区間が見つかりません。');
  if (data.segments.some((row) => row !== previous && matchSegment(row, input))) {
    throw new ValidationError('toPointId', 'この向きの区間は登録済みです。一覧から編集してください。');
  }
  const travelMinutes = validateMinutes(input.travelMinutes, 'travelMinutes');
  const segment = { stationId, fromPointId, toPointId, travelMinutes };
  if (previous) Object.assign(previous, segment);
  else data.segments.push(segment);
  return previous ?? segment;
}

export function deleteSegment(data, key) {
  const index = data.segments.findIndex((segment) => matchSegment(segment, key));
  if (index < 0) throw new ValidationError('form', '削除する区間が見つかりません。');
  data.segments.splice(index, 1);
}

function touches(segment, pointId) {
  return segment.fromPointId === pointId || segment.toPointId === pointId;
}

export function getDeletionImpact(data, collection, id) {
  const master = requireRow(data[collection], id, 'form', '削除対象が見つかりません。');
  const restrictions = [];
  const stationChildren = [
    ['directions', '方面'], ['trains', '便'], ['places', '訪問先'], ['segments', '区間'],
  ];
  if (collection === 'stations') {
    for (const [key, label] of stationChildren) {
      const count = data[key].filter((row) => row.stationId === id).length;
      if (count) restrictions.push(`${label}が${count}件登録されています。`);
    }
  }
  if (collection === 'directions' && data.trains.some((train) => train.directionId === id)) {
    restrictions.push('この方面の便が登録されています。');
  }
  const drafts = data.plans.filter((plan) => {
    if (plan.status !== PLAN_STATUS.draft) return false;
    if (collection === 'places') return plan.placeIds.includes(id);
    if (collection === 'trains') return plan.trainId === id;
    const train = data.trains.find(({ id: trainId }) => trainId === plan.trainId);
    return collection === 'stations' ? train?.stationId === id : train?.directionId === id;
  });
  const segments = collection === 'places' ? data.segments.filter((segment) => touches(segment, master.id)) : [];
  return { restrictions, drafts, segments };
}

export function deleteMaster(data, collection, id) {
  const { restrictions, drafts, segments } = getDeletionImpact(data, collection, id);
  if (restrictions.length || drafts.length) {
    const referenceMessage = drafts.length ? ['参照している下書きから先に参照を外してください。'] : [];
    throw new ValidationError('form', [...restrictions, ...referenceMessage].join(' '));
  }
  data[collection] = data[collection].filter((row) => row.id !== id);
  if (segments.length) data.segments = data.segments.filter((segment) => !segments.includes(segment));
}
