import { ISSUES, PLACES, SEASONS, TOKENS, WEEKS } from "./master.js";
import { createInitialTown, describePlacements, resolveWeek, snapshotPlaces, startNextWeek } from "./rules.js";

export const SCHEMA_VERSION = 1;
export const DEFAULT_DISPLAY_NAMES = Object.freeze(["プレイヤー1", "プレイヤー2"]);

const ok = session => ({ ok: true, session });
const reject = message => ({ ok: false, message });
const hasId = (entries, id) => entries.some(entry => entry.id === id);
const statuses = ["pending", "temporary", "progress", "resolved"];

export function validateDisplayNames(displayNames) {
  if (!Array.isArray(displayNames) || displayNames.length < 2 || displayNames.length > 4) {
    return { ok: false, names: [], errors: [], message: "人数は2〜4人にしてください。" };
  }
  const names = Array.from(displayNames, name => typeof name === "string" ? name.trim() : "");
  const errors = names.map((name, index) => {
    if (typeof displayNames[index] === "string" && /[\p{Cc}\u2028\u2029]/u.test(displayNames[index])) {
      return "改行や制御文字は入力できません。";
    }
    if (!name || [...name].length > 12) return "表示名は1〜12文字で入力してください。";
    if (names.indexOf(name) !== names.lastIndexOf(name)) return "別の表示名を入力してください。";
    return null;
  });
  return {
    ok: errors.every(error => error === null),
    names,
    errors,
  };
}

function createWeek(week, town, startEvents = []) {
  return {
    ...week,
    visitedPlaceIds: [],
    noticeDiscoveries: [],
    placements: [],
    weekStartTown: structuredClone(town),
    startEvents,
  };
}

export function createSession(displayNames = DEFAULT_DISPLAY_NAMES) {
  const validation = validateDisplayNames(displayNames);
  if (!validation.ok) return { ...validation, message: validation.message ?? "表示名を確認してください。" };

  const town = createInitialTown();
  const sessionId = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, "0")).join("");
  return ok({
    sessionId,
    schemaVersion: SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    players: validation.names.map((displayName, order) => ({ playerId: `p${order + 1}`, displayName, order })),
    phase: "observation",
    currentWeek: createWeek(WEEKS[0], town),
    turnIndex: 0,
    town,
    weekRecords: [],
  });
}

function discoverNotices(week, visitedPlaceIds, town) {
  const seasonIndex = SEASONS.findIndex(season => season.id === week.seasonId);
  if (!visitedPlaceIds.includes("board") || seasonIndex === 0) return [];
  const previousWeekday = SEASONS[seasonIndex - 1].collectionWeekday;
  const discoveries = [];
  if (previousWeekday !== town.postedWeekday) {
    discoveries.push({ type: "seasonal-change", fromWeekday: previousWeekday, toWeekday: town.postedWeekday });
  }
  if (week.seasonId === "autumn" && town.postedWeekday !== town.collectionWeekday) {
    discoveries.push({
      type: "schedule-mismatch",
      fromWeekday: town.postedWeekday,
      toWeekday: town.collectionWeekday,
    });
  }
  return discoveries;
}

function confirmPlacement(session, command) {
  const { currentWeek, players, turnIndex } = session;
  if (session.phase !== "placement" ||
      players[turnIndex]?.playerId !== command.playerId ||
      currentWeek.placements.some(placement => placement.playerId === command.playerId) ||
      !hasId(TOKENS, command.tokenId) || !hasId(PLACES, command.placeId)) {
    return reject("手番と当番駒・場所の選択を確認してください。");
  }
  const { weekId, seasonId, weekNumber, visitedPlaceIds, noticeDiscoveries, startEvents } = currentWeek;
  const placements = [...currentWeek.placements, {
    weekId, playerId: command.playerId, tokenId: command.tokenId, placeId: command.placeId,
  }];
  const next = {
    ...session,
    phase: "handoff",
    turnIndex: turnIndex + 1,
    currentWeek: { ...currentWeek, placements },
  };
  if (next.turnIndex < players.length) return ok(next);

  const { town, ...result } = resolveWeek(currentWeek.weekStartTown, placements, currentWeek);
  const record = structuredClone({
    weekId, seasonId, weekNumber, visitedPlaceIds, noticeDiscoveries, placements, startEvents,
    collectionWeekday: town.collectionWeekday,
    ...result,
  });
  return ok({ ...next, phase: "result", town, weekRecords: [...session.weekRecords, record] });
}

export function applyCommand(session, command) {
  if (!session || !command || command.sessionId !== session.sessionId ||
      command.weekId !== session.currentWeek.weekId) return reject("現在の週を開き直してください。");
  const { phase, currentWeek, town, turnIndex, players } = session;
  switch (command.type) {
    case "visitPlace": {
      if (phase !== "observation" || !hasId(PLACES, command.placeId)) break;
      if (currentWeek.visitedPlaceIds.includes(command.placeId)) return ok(session);
      const visitedPlaceIds = [...currentWeek.visitedPlaceIds, command.placeId];
      const noticeDiscoveries = discoverNotices(currentWeek, visitedPlaceIds, town);
      return ok({ ...session, currentWeek: { ...currentWeek, visitedPlaceIds, noticeDiscoveries } });
    }
    case "beginPlacement":
      if (phase === "observation") return ok({ ...session, phase: "handoff" });
      break;
    case "beginTurn":
      if (["handoff", "placement"].includes(phase) && command.playerId === players[turnIndex]?.playerId) {
        return ok(phase === "handoff" ? { ...session, phase: "placement" } : session);
      }
      break;
    case "confirmPlacement":
      return confirmPlacement(session, command);
    case "advanceWeek": {
      if (phase !== "result") break;
      const next = startNextWeek(town, currentWeek);
      if (!next) break;
      return ok({
        ...session, phase: "observation", turnIndex: 0, town: next.town,
        currentWeek: createWeek(next.week, next.town, next.events),
      });
    }
    case "finishYear":
      if (phase === "result" && currentWeek.weekId === WEEKS.at(-1).weekId) {
        return ok({ ...session, phase: "finished" });
      }
      break;
  }
  return reject("現在の進行ではこの操作を行えません。");
}

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isList = (value, predicate) => Array.isArray(value) && Array.from(value).every(predicate);

function sameValue(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) !== Array.isArray(right) ||
      typeof left !== "object" || typeof right !== "object" || !left || !right) return false;
  const keys = Object.keys(right);
  return Object.keys(left).length === keys.length &&
    keys.every(key => Object.hasOwn(left, key) && sameValue(left[key], right[key]));
}

function matchesWeek(value, week) {
  return isObject(value) && value.weekId === week.weekId && value.seasonId === week.seasonId &&
    value.weekNumber === week.weekNumber;
}

function validPlacement(value, weekId, playerId) {
  return isObject(value) && value.weekId === weekId && value.playerId === playerId &&
    hasId(TOKENS, value.tokenId) && hasId(PLACES, value.placeId);
}

function validObservation(value, town) {
  const { visitedPlaceIds, noticeDiscoveries } = value;
  return isList(visitedPlaceIds, id => hasId(PLACES, id)) &&
    new Set(visitedPlaceIds).size === visitedPlaceIds.length &&
    sameValue(noticeDiscoveries, discoverNotices(value, visitedPlaceIds, town));
}

function expectedIssues(week) {
  const index = WEEKS.indexOf(week);
  return ISSUES.filter(issue => WEEKS.findIndex(item => item.weekId === issue.weekId) <= index);
}

function validProblem(problem, issue) {
  if (!issue || !isObject(problem) || problem.problemId !== issue.id || problem.placeId !== issue.placeId) return false;
  switch (issue.id) {
    case "summer-water":
      return problem.correctionNotice === false && (
        (problem.status === "pending" && problem.interview === null) ||
        (["progress", "resolved"].includes(problem.status) &&
          typeof problem.interview === "string" && problem.interview.length > 0)
      );
    case "autumn-bags":
      return statuses.includes(problem.status) && problem.interview === null &&
        typeof problem.correctionNotice === "boolean" &&
        (problem.status === "temporary" || problem.correctionNotice === (problem.status === "progress"));
    default:
      return ["pending", "resolved"].includes(problem.status) &&
        problem.interview === null && problem.correctionNotice === false;
  }
}

function validTown(town, week, atWeekStart = false) {
  const season = SEASONS.find(item => item.id === week.seasonId);
  const issues = expectedIssues(week);
  if (!isObject(town) || town.collectionWeekday !== season.collectionWeekday ||
      !Array.isArray(town.problems) || town.problems.length !== issues.length ||
      !isList(town.problems, (problem, index) => validProblem(problem, issues[index]) &&
        (!atWeekStart || problem.status !== "temporary"))) return false;

  const autumn = town.problems.find(problem => problem.problemId === "autumn-bags");
  const postedWeekday = week.seasonId === "autumn" && autumn.status !== "resolved"
    ? SEASONS[1].collectionWeekday : season.collectionWeekday;
  return town.postedWeekday === postedWeekday;
}

function validProblemResult(result, problem, town, placements) {
  const issue = ISSUES.find(item => item.id === problem.problemId);
  const after = town.problems.find(item => item.problemId === problem.problemId);
  const localPlacements = placements.filter(placement => placement.placeId === problem.placeId);
  return isObject(result) && result.label === issue.label && result.problemId === problem.problemId &&
    result.placeId === problem.placeId && result.beforeStatus === problem.status &&
    result.status === after.status && result.interview === after.interview &&
    result.correctionNotice === after.correctionNotice && result.hasPlacement === (localPlacements.length > 0) &&
    isList(result.effects, effect => isObject(effect) && typeof effect.message === "string" &&
      localPlacements.some(placement => placement.tokenId === effect.tokenId)) &&
    new Set(result.effects.map(effect => effect.tokenId)).size === result.effects.length;
}

function validRecord(record, week, players, start) {
  if (!matchesWeek(record, week) || record.collectionWeekday !== start.town.collectionWeekday ||
      !validObservation(record, start.town) || !sameValue(record.startEvents, start.events) ||
      !Array.isArray(record.placements) || record.placements.length !== players.length ||
      !isList(record.placements, (placement, index) => validPlacement(placement, week.weekId, players[index].playerId)) ||
      !Array.isArray(record.placeSnapshots) || record.placeSnapshots.length !== PLACES.length ||
      !isList(record.placeSnapshots, (snapshot, index) => isObject(snapshot) &&
        snapshot.placeId === PLACES[index].id && Array.isArray(snapshot.problems))) return null;

  const town = {
    collectionWeekday: record.collectionWeekday,
    postedWeekday: record.placeSnapshots[0].postedWeekday,
    problems: expectedIssues(week).map(issue => record.placeSnapshots.find(snapshot =>
      snapshot.placeId === issue.placeId).problems.find(problem => problem?.problemId === issue.id)),
  };
  if (!validTown(town, week) || !sameValue(record.placeSnapshots, snapshotPlaces(town, week.seasonId))) return null;

  const active = start.town.problems.filter(problem => problem.status !== "resolved");
  const resolved = start.town.problems.filter(problem => problem.status === "resolved");
  if (resolved.some(problem => !sameValue(town.problems.find(item => item.problemId === problem.problemId), problem)) ||
      !Array.isArray(record.problemResults) || record.problemResults.length !== active.length ||
      !isList(record.problemResults, (result, index) =>
        validProblemResult(result, active[index], town, record.placements))) return null;

  const unresolved = record.problemResults.filter(problem => problem.status !== "resolved")
    .map(({ problemId, placeId, label, status }) => ({ problemId, placeId, label, status }));
  if (!sameValue(record.unresolvedProblems, unresolved) ||
      !sameValue(record.placementEffects, describePlacements(record.placements, record.problemResults))) return null;
  return town;
}

export function validateSession(value) {
  if (!isObject(value) || value.schemaVersion !== SCHEMA_VERSION ||
      typeof value.sessionId !== "string" || !value.sessionId.trim() ||
      typeof value.savedAt !== "string" || !Number.isFinite(Date.parse(value.savedAt)) ||
      new Date(value.savedAt).toISOString() !== value.savedAt) return false;

  const { players, currentWeek, phase, turnIndex, weekRecords, town } = value;
  if (!Array.isArray(players) || players.length < 2 || players.length > 4 ||
      !isList(players, (player, index) => isObject(player) && player.playerId === `p${index + 1}` &&
        player.order === index && typeof player.displayName === "string" && player.displayName === player.displayName.trim()) ||
      !validateDisplayNames(players.map(player => player.displayName)).ok) return false;

  const weekIndex = WEEKS.findIndex(week => week.weekId === currentWeek?.weekId);
  const week = WEEKS[weekIndex];
  const published = phase === "result" || phase === "finished";
  if (!week || !matchesWeek(currentWeek, week) || !Number.isInteger(turnIndex) ||
      !Array.isArray(currentWeek.placements) || currentWeek.placements.length !== turnIndex ||
      !isList(currentWeek.placements, (placement, index) =>
        index < players.length && validPlacement(placement, week.weekId, players[index].playerId)) ||
      !Array.isArray(weekRecords) || weekRecords.length !== weekIndex + Number(published)) return false;

  if (published) {
    if (turnIndex !== players.length || (phase === "finished" && weekIndex !== WEEKS.length - 1)) return false;
  } else if (phase === "observation") {
    if (turnIndex !== 0) return false;
  } else if (!["handoff", "placement"].includes(phase) || turnIndex < 0 || turnIndex >= players.length) {
    return false;
  }

  let start = { town: createInitialTown(), events: [] };
  let publishedTown;
  for (let index = 0; index < weekRecords.length; index++) {
    publishedTown = validRecord(weekRecords[index], WEEKS[index], players, start);
    if (!publishedTown) return false;
    if (index < weekIndex) start = startNextWeek(publishedTown, WEEKS[index]);
  }
  if (!sameValue(currentWeek.weekStartTown, start.town) || !sameValue(currentWeek.startEvents, start.events) ||
      !validObservation(currentWeek, start.town) || !sameValue(town, published ? publishedTown : start.town)) return false;

  if (published) {
    const record = weekRecords.at(-1);
    return sameValue(currentWeek.placements, record.placements) &&
      sameValue(currentWeek.visitedPlaceIds, record.visitedPlaceIds) &&
      sameValue(currentWeek.noticeDiscoveries, record.noticeDiscoveries);
  }
  return true;
}

function weekModel(session) {
  const { weekId, seasonId, weekNumber } = session.currentWeek;
  return { weekId, seasonId, weekNumber };
}

export function getObservationModel(session) {
  const { currentWeek, town, weekRecords } = session;
  return {
    ...weekModel(session),
    places: PLACES,
    seasons: SEASONS,
    collectionWeekday: town.collectionWeekday,
    postedWeekday: town.postedWeekday,
    placeSnapshots: snapshotPlaces(town, currentWeek.seasonId),
    visitedPlaceIds: [...currentWeek.visitedPlaceIds],
    noticeDiscoveries: structuredClone(currentWeek.noticeDiscoveries),
    seasonSnapshots: SEASONS.flatMap(season => {
      const record = weekRecords.findLast(item => item.seasonId === season.id);
      return record ? [{
        seasonId: season.id,
        weekId: record.weekId,
        placeSnapshots: structuredClone(record.placeSnapshots),
      }] : [];
    }),
  };
}

export function getHandoffModel(session) {
  const player = session.players[session.turnIndex];
  if (!player) return null;
  return { ...weekModel(session), player: { ...player }, confirmedCount: session.turnIndex, playerCount: session.players.length };
}

export function getPlacementModel(session) {
  if (session.phase !== "placement") return null;
  const observation = getObservationModel(session);
  return {
    ...weekModel(session),
    player: { ...session.players[session.turnIndex] },
    tokens: TOKENS,
    places: PLACES,
    collectionWeekday: observation.collectionWeekday,
    postedWeekday: observation.postedWeekday,
    visitedPlaceIds: observation.visitedPlaceIds,
    noticeDiscoveries: observation.noticeDiscoveries,
    observedPlaces: observation.placeSnapshots.filter(place => observation.visitedPlaceIds.includes(place.placeId)),
  };
}

export function getResultModel(session) {
  if (session.phase !== "result") return null;
  return {
    players: structuredClone(session.players),
    record: structuredClone(session.weekRecords.at(-1)),
    nextWeek: WEEKS[WEEKS.findIndex(week => week.weekId === session.currentWeek.weekId) + 1] ?? null,
  };
}

export function getAlbumModel(session) {
  const finished = session.phase === "finished";
  return {
    players: structuredClone(session.players),
    weekRecords: structuredClone(session.weekRecords),
    finished,
    unresolvedProblems: finished ? structuredClone(session.weekRecords.at(-1).unresolvedProblems) : [],
  };
}
