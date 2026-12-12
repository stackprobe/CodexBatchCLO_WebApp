import { createRecord, now } from './schema.js';
import { writeDiscovery } from '../domain/review.js';

export class MapEditError extends Error {}

const same = (first, second) => JSON.stringify(first) === JSON.stringify(second);

async function cardReferences(tx, pinIds, planId) {
  const [plans, sections, options, cards] = await Promise.all(
    ['plans', 'sections', 'options', 'cards'].map(store => tx.readAll(store)),
  );
  const affected = cards.filter(card => pinIds.has(card.pinId));
  if (!affected.length) return [];
  const affectedById = new Map(affected.map(card => [card.id, card]));
  const sectionsById = new Map(sections.map(section => [section.id, section]));
  const optionsById = new Map(options.map(option => [option.id, option]));
  const linked = new Set();
  const labels = new Set();
  for (const plan of plans) {
    if (planId && plan.id !== planId) continue;
    for (const sectionId of plan.sectionIds) {
      const section = sectionsById.get(sectionId);
      if (!section) continue;
      for (const optionId of [section.normalOptionId, ...section.alternativeOptionIds]) {
        const option = optionsById.get(optionId);
        if (!option) continue;
        for (const cardId of option.cardIds) {
          const card = affectedById.get(cardId);
          if (!card) continue;
          linked.add(cardId);
          labels.add(`${plan.name} ／ ${section.name} ／ ${option.name} ／ ${card.heading || '見出し未入力'}`);
        }
      }
    }
  }
  if (!planId) {
    for (const card of affected) {
      if (!linked.has(card.id)) labels.add(`保存済みカード「${card.heading || '見出し未入力'}」`);
    }
  }
  return [...labels];
}

function snapshotUsesPin(value, pinId) {
  if (!value || typeof value !== 'object') return false;
  if (value.pinId === pinId || (Array.isArray(value.pins) && value.pins.some(pin => pin?.id === pinId))) return true;
  return Object.values(value).some(child => snapshotUsesPin(child, pinId));
}

export function saveMapEdits(repository, { planId, base, map, images, originalPin, pin, removePin, discovery }) {
  const stores = ['plans', 'mapSets', 'mapImages', 'pins', 'sections', 'options', 'cards', 'walks', 'discoveries'];
  if (discovery) stores.push('operations');
  return repository.commit(stores, async (tx, previousRevision) => {
    const [latest, plan] = await Promise.all([
      tx.read('mapSets', base.id),
      planId ? tx.read('plans', planId) : null,
    ]);
    if (!same(latest, base) || (planId && plan?.mapSetId !== base.id)) {
      throw new MapEditError('地図セットが別のタブで変更されました。保存済みの内容を読み直してください。');
    }

    let savedMap = map;
    if (map.currentImageId !== base.currentImageId) {
      const oldPins = (await tx.readAll('pins')).filter(item => item.mapSetId === base.id);
      if (oldPins.length) {
        if (!plan) throw new MapEditError('別の現在地図を使うには、計画編集から地図を開いてください。');
        const references = await cardReferences(tx, new Set(oldPins.map(item => item.id)), plan.id);
        if (references.length) {
          throw new MapEditError(`次のカードで旧地図のピンの指定を解除してから、現在地図を切り替えてください。\n${references.join('\n')}`);
        }
        savedMap = createRecord('mapSets', {
          ...map, id: null, name: map.name === base.name ? `${map.name}（別セット）` : map.name,
        });
      }
    }

    const pinId = originalPin?.id ?? pin?.id;
    if (pinId) {
      const latestPin = await tx.read('pins', pinId);
      if (!same(latestPin, originalPin ?? undefined) || savedMap.currentImageId !== base.currentImageId) {
        throw new MapEditError('ピンの保存先が変更されました。保存済みの内容を読み直してください。');
      }
    }
    if (removePin) {
      const references = await cardReferences(tx, new Set([pinId]));
      const [walks, discoveries] = await Promise.all([tx.readAll('walks'), tx.readAll('discoveries')]);
      const relatedWalks = new Set(discoveries.filter(entry => entry.pinId === pinId).map(entry => entry.walkId));
      for (const walk of walks) {
        if (snapshotUsesPin(walk.snapshot, pinId) || relatedWalks.has(walk.id)) {
          const name = walk.snapshot?.planName ?? '散歩';
          const date = new Date(walk.startedAt).toLocaleString('ja-JP');
          references.push(`散歩履歴「${name}」（${date}）`);
        }
      }
      if (relatedWalks.size && !walks.some(walk => relatedWalks.has(walk.id))) references.push('保存済みの発見');
      if (references.length) throw new MapEditError(`このピンには参照元があります。\n${references.join('\n')}`);
      await tx.remove('pins', pinId);
    } else if (pin) {
      await tx.put('pins', pin);
      if (discovery) await writeDiscovery(tx, discovery, pin.id);
    }
    for (const image of images) await tx.put('mapImages', image);
    if (!same(savedMap, base)) await tx.put('mapSets', savedMap);
    if (plan) await tx.put('plans', { ...plan, mapSetId: savedMap.id, updatedAt: now() });
    return { map: savedMap, previousRevision };
  });
}
