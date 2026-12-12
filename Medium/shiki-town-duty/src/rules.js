import { ISSUES, PLACES, SEASONS, WEEKS } from "./master.js";

const WATER_LOCATION = "商店街の休憩所";

export function createInitialTown() {
  const collectionWeekday = SEASONS[0].collectionWeekday;
  return {
    collectionWeekday,
    postedWeekday: collectionWeekday,
    problems: [newProblem(ISSUES[0])],
  };
}

function newProblem(issue) {
  return {
    problemId: issue.id,
    placeId: issue.placeId,
    status: "pending",
    interview: null,
    correctionNotice: false,
  };
}

export function startNextWeek(town, week) {
  const weekIndex = WEEKS.findIndex(item => item.weekId === week.weekId);
  const nextWeek = WEEKS[weekIndex + 1];
  if (weekIndex < 0 || !nextWeek) return null;

  const events = [];
  const nextTown = structuredClone(town);
  for (const problem of nextTown.problems) {
    if (problem.status === "resolved") continue;
    const recurs = problem.status === "temporary";
    if (recurs) problem.status = problem.correctionNotice ? "progress" : "pending";
    events.push({
      problemId: problem.problemId,
      placeId: problem.placeId,
      type: recurs ? "recurrence" : "carryover",
    });
  }

  if (nextWeek.seasonId !== week.seasonId) {
    nextTown.collectionWeekday = SEASONS.find(season => season.id === nextWeek.seasonId).collectionWeekday;
    if (nextWeek.seasonId !== "autumn") nextTown.postedWeekday = nextTown.collectionWeekday;
  }
  const newIssue = ISSUES.find(issue => issue.weekId === nextWeek.weekId);
  if (newIssue) nextTown.problems.push(newProblem(newIssue));
  return { week: nextWeek, town: nextTown, events };
}

function judgeProblem(problem, definition, tokens, town) {
  const effects = [];
  const addEffect = (tokenId, message) => effects.push({ tokenId, message });
  const complete = definition.requiredTokens.every(tokenId => tokens.has(tokenId));

  if (complete) {
    problem.status = "resolved";
    if (problem.problemId === "summer-water") {
      problem.interview = WATER_LOCATION;
      addEffect("ask", `${WATER_LOCATION}が給水場所だと確認しました。`);
      addEffect("notice", definition.effect);
    } else if (problem.problemId === "autumn-bags") {
      town.postedWeekday = town.collectionWeekday;
      problem.correctionNotice = false;
      addEffect("clean", "集積所の袋を回収しました。");
      addEffect("notice", `収集案内を${town.postedWeekday}に更新しました。`);
    } else {
      addEffect("clean", definition.effect);
    }
  } else if (problem.problemId === "summer-water" && tokens.has("ask")) {
    problem.interview = WATER_LOCATION;
    problem.status = "progress";
    addEffect("ask", `${WATER_LOCATION}が給水場所だと確認しました。`);
  } else if (problem.problemId === "autumn-bags") {
    if (tokens.has("clean")) {
      problem.status = "temporary";
      addEffect("clean", "袋を回収しました。収集案内の訂正が残っています。");
    }
    if (tokens.has("notice")) {
      problem.correctionNotice = true;
      problem.status = "progress";
      addEffect("notice", "収集案内に訂正の予告を出しました。");
    }
  }
  return effects;
}

export function snapshotPlaces(town, seasonId) {
  const season = SEASONS.find(item => item.id === seasonId);
  const summer = town.problems.find(problem => problem.problemId === "summer-water");
  const autumn = town.problems.find(problem => problem.problemId === "autumn-bags");
  return PLACES.map(({ id: placeId }) => {
    const problems = town.problems.filter(problem => problem.placeId === placeId);
    const details = [];
    for (const problem of problems) {
      const issue = ISSUES.find(item => item.id === problem.problemId);
      if (problem.problemId === "autumn-bags") {
        details.push(["resolved", "temporary"].includes(problem.status)
          ? "集積所の袋は回収済みです。"
          : "集積所に袋が残っています。");
      } else if (problem.status === "resolved") {
        details.push(issue.effect);
      } else {
        details.push(issue.label);
        if (problem.interview) details.push(`聞き込みで分かった給水場所は${problem.interview}です。`);
      }
    }

    const notices = [];
    if (placeId === "board" || placeId === "station") {
      notices.push(`収集日は${town.postedWeekday}です。`);
      if (autumn?.correctionNotice) notices.push("収集案内の訂正を予定しています。");
    }
    if (placeId === "board" && summer?.status === "resolved") {
      notices.push(`給水場所は${WATER_LOCATION}です。`);
    }
    return {
      placeId,
      seasonId,
      scenery: season.scenery,
      details,
      notices,
      collectionWeekday: town.collectionWeekday,
      postedWeekday: town.postedWeekday,
      problems: structuredClone(problems),
    };
  });
}

export function describePlacements(placements, problemResults) {
  const creditedByPlace = new Map(PLACES.map(({ id }) => [id, new Set()]));
  return placements.map(({ playerId, placeId, tokenId }) => {
    const credited = creditedByPlace.get(placeId);
    const duplicate = credited.has(tokenId);
    credited.add(tokenId);
    const effects = problemResults
      .filter(problem => problem.placeId === placeId)
      .flatMap(problem => problem.effects
        .filter(effect => effect.tokenId === tokenId)
        .map(({ message }) => ({ problemId: problem.problemId, message })));
    return {
      playerId,
      kind: duplicate ? "shared" : effects.length ? "effect" : "none",
      summary: duplicate ? "同じ作業を分担" : effects.length ? effects.map(effect => effect.message).join(" ") : "今回の変化なし",
      effects,
    };
  });
}

export function resolveWeek(weekStartTown, placements, week) {
  const town = structuredClone(weekStartTown);
  const tokensByPlace = new Map(PLACES.map(({ id }) => [id, new Set()]));
  for (const { placeId, tokenId } of placements) tokensByPlace.get(placeId).add(tokenId);

  const problemResults = [];
  for (const problem of town.problems) {
    if (problem.status === "resolved") continue;
    const definition = ISSUES.find(issue => issue.id === problem.problemId);
    const beforeStatus = problem.status;
    const tokens = tokensByPlace.get(problem.placeId);
    const effects = judgeProblem(problem, definition, tokens, town);
    problemResults.push({
      ...problem,
      label: definition.label,
      beforeStatus,
      effects,
      hasPlacement: tokens.size > 0,
    });
  }

  return {
    town,
    problemResults,
    placementEffects: describePlacements(placements, problemResults),
    placeSnapshots: snapshotPlaces(town, week.seasonId),
    unresolvedProblems: problemResults.filter(problem => problem.status !== "resolved")
      .map(({ problemId, placeId, label, status }) => ({ problemId, placeId, label, status })),
  };
}
