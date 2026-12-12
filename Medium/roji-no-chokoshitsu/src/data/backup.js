import { computeAlignment, readMapImage } from '../domain/map.js';
import { optionIds, validateStart } from '../domain/plan.js';
import { walkProgress } from '../domain/walk.js';
import { now, stores, validateValue } from './schema.js';

const format = 'roji-no-chokoshitsu';
const schemaVersion = 1;
export const backupStores = stores.filter(store => store !== 'metadata');

export class BackupError extends Error {}

function requireValid(valid, location, reason = '必須項目の型、値、重複を確認してください。') {
  if (!valid) throw new BackupError(`${location}：${reason}`);
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const uuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value);
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const text = value => typeof value === 'string';
const nonblank = value => text(value) && Boolean(value.trim());
const boolean = value => typeof value === 'boolean';
const nullable = predicate => value => value === null || predicate(value);
const list = predicate => value => Array.isArray(value) && value.every(predicate) && new Set(value).size === value.length;
const ids = list(uuid);
const tags = list(value => nonblank(value) && value === value.trim());
const sameList = (first, second) => first.length === second.length && first.every((id, index) => id === second[index]);
const field = (name, type) => value => typeof value === type && validateValue(name, value).ok;
const number = name => field(name, 'number');
const choice = name => value => text(value) && validateValue(name, value).value === value;
const dated = { createdAt: timestamp, updatedAt: timestamp };
const point = value => object(value) && Number.isFinite(value.x) && Number.isFinite(value.y);

const shapes = {
  mapSets: { name: nonblank, currentImageId: nullable(uuid), historicImageId: nullable(uuid),
    controlPointPairs: value => Array.isArray(value) && (value.length === 0 || (value.length === 2 &&
      value.every(pair => object(pair) && point(pair.current) && point(pair.historic)))),
    opacityPercent: number('opacityPercent') },
  mapImages: { fileName: nonblank, mimeType: choice('mimeType'), width: number('width'), height: number('height'), base64: nonblank },
  pins: { mapSetId: uuid, x: number('x'), y: number('y'), name: nonblank, kind: choice('pinKind'), note: text, ...dated },
  discoveries: { pinId: uuid, walkId: uuid, body: nonblank, recordedAt: timestamp },
  plans: { name: text, mapSetId: uuid, companionIds: ids, sectionIds: ids, targetMinutes: nullable(number('targetMinutes')), ...dated },
  companions: { planId: uuid, displayName: text, interestTags: tags, walkingLimitMinutes: nullable(number('walkingLimitMinutes')),
    stopLimitMinutes: nullable(number('stopLimitMinutes')), restTargetMinutes: nullable(number('restTargetMinutes')),
    strictWalking: boolean, strictStop: boolean, strictRest: boolean },
  sections: { planId: uuid, name: text, pointLimit: nullable(number('pointLimit')), normalOptionId: uuid,
    alternativeOptionIds: ids, selectedOptionId: uuid },
  options: { sectionId: uuid, name: text, cardIds: ids },
  cards: { kind: nullable(choice('cardKind')), heading: text, plannedMinutes: nullable(number('plannedMinutes')),
    points: nullable(number('points')), pinId: nullable(uuid), standingPlace: text, viewingDirection: text,
    trace: text, interestTags: tags },
  walks: { planId: uuid, snapshot: object, status: choice('walkStatus'), startedAt: timestamp, endedAt: nullable(timestamp),
    currentSectionId: uuid, selectedOptionIdsBySection: object, remainingCardIds: ids, operationIds: ids },
  operations: { walkId: uuid, sectionId: uuid, kind: choice('operationKind'), sequence: number('plannedMinutes'),
    recordedAt: timestamp, optionId: nullable(uuid), cardId: nullable(uuid), actualMinutes: nullable(number('actualMinutes')),
    note: text, fromOptionId: nullable(uuid), toOptionId: nullable(uuid), reason: text },
};

function checkShape(record, shape, label) {
  requireValid(object(record), label);
  for (const [key, check] of Object.entries(shape)) {
    requireValid(Object.hasOwn(record, key) && check(record[key]), `${label} / ${key}`);
  }
}

function index(records, store, seen, label = store) {
  requireValid(Array.isArray(records), label);
  const indexed = new Map();
  for (const [i, record] of records.entries()) {
    const path = `${label}[${i + 1}]`;
    checkShape(record, { id: uuid, ...shapes[store] }, path);
    requireValid(!seen.has(record.id), path, 'ID が重複しています。');
    seen.add(record.id);
    if (store === 'cards' && record.kind === 'rest') requireValid(record.points === 0, path);
    indexed.set(record.id, record);
  }
  return indexed;
}

function reference(map, id, label) {
  const record = map.get(id);
  requireValid(record, label, '参照先が見つかりません。');
  return record;
}

function checkMapSet(map, images, label) {
  const current = map.currentImageId === null ? null : reference(images, map.currentImageId, label);
  const historic = map.historicImageId === null ? null : reference(images, map.historicImageId, label);
  if (map.controlPointPairs.length) {
    const alignment = computeAlignment(map.controlPointPairs, { current, historic });
    requireValid(alignment.ok, label, alignment.reason);
  }
}

function checkPlanGraph(plan, maps, seen, label) {
  const claim = (store, id, ownerKey, ownerId) => {
    const record = reference(maps[store], id, label);
    requireValid(!seen[store].has(id) && record[ownerKey] === ownerId, label, '所属先または順序列に不整合があります。');
    seen[store].add(id);
    return record;
  };
  for (const id of plan.companionIds) claim('companions', id, 'planId', plan.id);
  for (const id of plan.sectionIds) {
    const section = claim('sections', id, 'planId', plan.id);
    const candidates = optionIds(section);
    requireValid(candidates.includes(section.selectedOptionId), label, '採用案が区間の候補にありません。');
    for (const optionId of candidates) {
      const option = claim('options', optionId, 'sectionId', id);
      for (const cardId of option.cardIds) {
        const card = reference(maps.cards, cardId, label);
        seen.cards.add(cardId);
        if (card.pinId !== null) {
          const pin = reference(maps.pins, card.pinId, label);
          requireValid(pin.mapSetId === plan.mapSetId, label, '別の地図セットのピンが指定されています。');
          seen.pins?.add(pin.id);
        }
      }
    }
  }
}

const graphChildren = ['companions', 'sections', 'options', 'cards'];

function trackReferences(stores) {
  return Object.fromEntries(stores.map(store => [store, new Set()]));
}

function checkCoverage(maps, seen, label) {
  for (const [store, used] of Object.entries(seen)) {
    requireValid(used.size === maps[store].size, `${label} / ${store}`, '所属先のないデータがあります。');
  }
}

function checkSnapshot(walk, maps, label) {
  const { snapshot } = walk;
  checkShape(snapshot, { planName: nonblank, targetMinutes: shapes.plans.targetMinutes, mapSet: object }, label);
  const { mapSet } = snapshot;
  checkShape(mapSet, { id: uuid, ...shapes.mapSets }, `${label} / mapSet`);
  reference(maps.mapSets, mapSet.id, label);
  checkMapSet(mapSet, maps.mapImages, label);
  const seen = new Set([mapSet.id, walk.planId, walk.id]);
  const children = [...graphChildren, 'pins'];
  const snapshotMaps = Object.fromEntries(children.map(store => [store, index(snapshot[store], store, seen, label + ' / ' + store)]));
  for (const pin of snapshot.pins) {
    requireValid(mapSet.currentImageId && pin.mapSetId === mapSet.id &&
      reference(maps.pins, pin.id, label).mapSetId === mapSet.id, label, '履歴のピンと地図セットに不整合があります。');
  }
  const plan = { id: walk.planId, name: snapshot.planName, mapSetId: mapSet.id, targetMinutes: snapshot.targetMinutes,
    companionIds: snapshot.companions.map(item => item.id), sectionIds: snapshot.sections.map(item => item.id) };
  const used = trackReferences(children);
  checkPlanGraph(plan, snapshotMaps, used, label);
  checkCoverage(snapshotMaps, used, label);
  requireValid(validateStart({ ...snapshot, plan }).ok, label, '開始時の採用案に不整合があります。');
  return snapshotMaps.options;
}

function checkProgress(walk, options, maps, usedOperations, label) {
  const { sections } = walk.snapshot;
  const savedPosition = sections.findIndex(section => section.id === walk.currentSectionId);
  requireValid(savedPosition >= 0, label, '現在区間を確認してください。');
  const sectionPositions = new Map(sections.map((section, i) => [section.id, i]));
  const state = { ...walk, currentSectionId: sections[0].id,
    selectedOptionIdsBySection: Object.fromEntries(sections.map(section => [section.id, section.selectedOptionId])),
    remainingCardIds: [...options.get(sections[0].selectedOptionId).cardIds] };
  const history = [];
  let position = 0;
  let total = walkProgress(state, history).evaluation.totalMinutes;
  const cards = new Map(walk.snapshot.cards.map(card => [card.id, card]));
  function advance(target) {
    requireValid(target >= position && target <= savedPosition, label, '操作記録の区間順に不整合があります。');
    while (position < target) {
      requireValid(!state.remainingCardIds.length, label, '未処理の合図を残して次の区間に進んでいます。');
      const section = sections[++position];
      state.currentSectionId = section.id;
      state.remainingCardIds = [...options.get(section.selectedOptionId).cardIds];
    }
  }
  for (const [i, id] of walk.operationIds.entries()) {
    const record = reference(maps.operations, id, label);
    requireValid(!usedOperations.has(id) && record.walkId === walk.id && record.sequence === i + 1, label,
      '操作記録の所属先または連番に不整合があります。');
    usedOperations.add(id);
    advance(sectionPositions.get(record.sectionId));
    const activeId = state.selectedOptionIdsBySection[state.currentSectionId];
    if (record.kind === 'switch') {
      requireValid(record.optionId === null && record.cardId === null && record.actualMinutes === null && record.note === '' &&
        record.fromOptionId === activeId && record.toOptionId && record.toOptionId !== activeId, label, '切り替え記録に不整合があります。');
      const progress = walkProgress(state, history, record.toOptionId);
      requireValid(!progress.issues.length, label, '切り替え先の案を採用できません。');
      state.selectedOptionIdsBySection[state.currentSectionId] = record.toOptionId;
      state.remainingCardIds = progress.remainingCardIds;
      total = progress.evaluation.totalMinutes;
    } else {
      requireValid(record.fromOptionId === null && record.toOptionId === null && record.optionId === activeId &&
        record.cardId === state.remainingCardIds[0] && record.actualMinutes !== null &&
        (record.kind === 'skipped' ? record.actualMinutes === 0 : record.reason === ''), label, 'カードの記録順または実績に不整合があります。');
      total = total - cards.get(record.cardId).plannedMinutes + record.actualMinutes;
      requireValid(Number.isSafeInteger(total), label, '散歩時間の合計が範囲外です。');
      state.remainingCardIds.shift();
    }
    history.push(record);
  }
  advance(savedPosition);
  const selected = walk.selectedOptionIdsBySection;
  const endReached = savedPosition === sections.length - 1 && !state.remainingCardIds.length;
  requireValid(Object.keys(selected).length === sections.length &&
    sections.every(section => selected[section.id] === state.selectedOptionIdsBySection[section.id]) &&
    sameList(state.remainingCardIds, walk.remainingCardIds) &&
    (walk.status === 'active' ? walk.endedAt === null : walk.endedAt !== null && (walk.status === 'completed') === endReached),
  label, '保存された進行位置または終了状態が操作記録と一致しません。');
}

function validateGraph(data) {
  const idsSeen = new Set();
  const maps = Object.fromEntries(backupStores.map(store => [store, index(data[store], store, idsSeen)]));
  for (const map of data.mapSets) checkMapSet(map, maps.mapImages, `mapSets / ${map.name}`);
  for (const pin of data.pins) {
    requireValid(reference(maps.mapSets, pin.mapSetId, 'pins').currentImageId, 'pins', '現在地図がありません。');
  }
  const used = trackReferences(graphChildren);
  for (const plan of data.plans) {
    reference(maps.mapSets, plan.mapSetId, 'plans');
    checkPlanGraph(plan, maps, used, `plans / ${plan.name}`);
  }
  checkCoverage(maps, used, 'plans');
  requireValid(data.walks.filter(walk => walk.status === 'active').length <= 1, 'walks', '進行中の散歩は1件までです。');
  const operations = new Set();
  for (const walk of data.walks) {
    const label = `walks / ${walk.id}`;
    reference(maps.plans, walk.planId, label);
    checkProgress(walk, checkSnapshot(walk, maps, label), maps, operations, label);
  }
  checkCoverage(maps, { operations }, 'walks');
  for (const item of data.discoveries) {
    const pin = reference(maps.pins, item.pinId, 'discoveries');
    const walk = reference(maps.walks, item.walkId, 'discoveries');
    requireValid(walk.status !== 'active' && pin.mapSetId === walk.snapshot.mapSet.id, 'discoveries',
      '発見のピンと散歩履歴に不整合があります。');
  }
}

async function encodeImage({ blob, ...image }) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const parts = [];
  for (let i = 0; i < bytes.length; i += 0x4000) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x4000)));
  }
  return { ...image, base64: btoa(parts.join('')) };
}

export async function encode(data) {
  const payload = Object.fromEntries(backupStores.map(store => [store, data[store]]));
  payload.mapImages = [];
  for (const image of data.mapImages) payload.mapImages.push(await encodeImage(image));
  return JSON.stringify({ format, schemaVersion, exportedAt: now(), data: payload });
}

async function decodeImage({ base64, ...image }) {
  try {
    const binary = atob(base64);
    if (btoa(binary) !== base64) throw new Error();
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    const decoded = await readMapImage(new File([bytes], image.fileName, { type: image.mimeType }));
    if (decoded.width !== image.width || decoded.height !== image.height) throw new Error();
    return { ...image, blob: decoded.blob };
  } catch {
    throw new BackupError(`画像「${image.fileName}」の形式、画像本体、寸法を確認してください。`);
  }
}

export async function prepareImport(json) {
  let backup;
  try {
    backup = JSON.parse(json);
  } catch {
    throw new BackupError('UTF-8 の JSON ファイルを読み込めません。');
  }
  requireValid(object(backup) && backup.format === format, 'ファイル', '路地の調光室のバックアップを選んでください。');
  requireValid(backup.schemaVersion === schemaVersion, 'ファイル', 'このバックアップのバージョンには対応していません。');
  checkShape(backup, { exportedAt: timestamp, data: object }, 'ファイル');
  const { data } = backup;
  validateGraph(data);
  const images = [];
  for (const image of data.mapImages) images.push(await decodeImage(image));
  return Object.fromEntries(backupStores.map(store => [store, store === 'mapImages' ? images : data[store]]));
}

export function replaceWithBackup(repository, data, expectedRevision) {
  return repository.commit(backupStores, async (tx, revision) => {
    requireValid(revision === expectedRevision, '復元', '保存内容が変わりました。件数を確認し直してください。');
    for (const store of backupStores) {
      await tx.clear(store);
      await Promise.all(data[store].map(record => tx.put(store, record)));
    }
  });
}
