function freezeEntries(entries) {
  return Object.freeze(entries.map(Object.freeze));
}

export const SEASONS = freezeEntries([
  { id: "spring", label: "春", collectionWeekday: "火曜", scenery: "花が咲き始めた商店街" },
  { id: "summer", label: "夏", collectionWeekday: "水曜", scenery: "日差しが降り注ぐ商店街" },
  { id: "autumn", label: "秋", collectionWeekday: "金曜", scenery: "木々が色づいた商店街" },
  { id: "winter", label: "冬", collectionWeekday: "土曜", scenery: "冬の冷たい空気に包まれた商店街" },
]);

export const WEEKS = freezeEntries(SEASONS.flatMap(({ id: seasonId }) =>
  [1, 2].map(weekNumber => ({ weekId: `${seasonId}-${weekNumber}`, seasonId, weekNumber }))));

export const PLACES = freezeEntries([
  { id: "station", label: "集積所" },
  { id: "board", label: "掲示板" },
  { id: "park", label: "公園" },
]);

export const TOKENS = freezeEntries([
  { id: "clean", label: "片づけ" },
  { id: "notice", label: "掲示" },
  { id: "ask", label: "聞き込み" },
]);

export const ISSUES = freezeEntries([
  {
    id: "spring-leaves", weekId: "spring-1", placeId: "park",
    label: "花壇に落ち葉がたまる", requiredTokens: Object.freeze(["clean"]),
    effect: "落ち葉を片づけ、花壇が見えるようになりました。",
  },
  {
    id: "summer-water", weekId: "summer-1", placeId: "board",
    label: "給水場所の案内がない", requiredTokens: Object.freeze(["ask", "notice"]),
    effect: "商店街の休憩所が給水場所だと掲示しました。",
  },
  {
    id: "autumn-bags", weekId: "autumn-1", placeId: "station",
    label: "曜日変更を知らずに袋が出される", requiredTokens: Object.freeze(["clean", "notice"]),
    effect: "袋を回収し、現在の収集曜日を掲示しました。",
  },
  {
    id: "winter-branches", weekId: "winter-1", placeId: "park",
    label: "通路に落ち枝が積もる", requiredTokens: Object.freeze(["clean"]),
    effect: "落ち枝を片づけ、通路が通れるようになりました。",
  },
]);
