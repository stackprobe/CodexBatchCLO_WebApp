const rules = [
  {
    id: "distinct-evidence-types",
    label: "根拠には異なる種類の資料を使う",
    description: "根拠1と根拠2に、種類が異なる資料を置く。",
    slotIds: ["evidence-1", "evidence-2"],
  },
  {
    id: "older-supplement",
    label: "補足には導入より古い資料を使う",
    description: "補足に、導入の資料より年が古い資料を置く。",
    slotIds: ["intro", "supplement"],
  },
  {
    id: "chronological-evidence",
    label: "根拠を古い順に並べる",
    description: "根拠1の資料年を根拠2の資料年以下にする。同年の資料も使える。",
    slotIds: ["evidence-1", "evidence-2"],
  },
  {
    id: "shared-evidence-location",
    label: "二つの根拠は同じ場所の資料を使う",
    description: "根拠1と根拠2に、場所が同じ資料を置く。",
    slotIds: ["evidence-1", "evidence-2"],
  },
  {
    id: "distinct-intro-supplement-types",
    label: "導入と補足には異なる種類の資料を使う",
    description: "導入と補足に、種類が異なる資料を置く。",
    slotIds: ["intro", "supplement"],
  },
  {
    id: "required-topic-in-evidence",
    label: "根拠で必須論点を一つ以上支える",
    description: "根拠1か根拠2に、問いの必須論点を一つ以上含む資料を置く。",
    slotIds: ["evidence-1", "evidence-2"],
  },
];

const bundledContent = {
  locations: [
    { id: "asahi-arcade", label: "旭通り商店街" },
    { id: "willow-river", label: "柳川河岸" },
    { id: "hill-station", label: "丘上駅前" },
  ],
  types: [
    { id: "notice", label: "掲示・配布物" },
    { id: "minutes", label: "会議録" },
    { id: "interview", label: "聞き書き" },
    { id: "photo", label: "写真の記録" },
    { id: "ledger", label: "台帳・日誌" },
  ],
  topics: [
    { id: "market-origin", label: "始まりのきっかけ" },
    { id: "market-continuity", label: "続いた理由" },
    { id: "river-damage", label: "増水の被害" },
    { id: "river-cooperation", label: "住民の協力" },
    { id: "station-access", label: "移動の不便" },
    { id: "station-use", label: "待合室の使われ方" },
    { id: "shared-space", label: "場所の使い方" },
    { id: "daily-routine", label: "日々の習慣" },
  ],
  requests: [
    {
      id: "morning-market",
      text: "なぜこの商店街に朝市が根づいたのか",
      requiredTopicIds: ["market-origin", "market-continuity"],
    },
    {
      id: "river-recovery",
      text: "柳川の増水後、住民はどうやって河岸を使えるようにしたのか",
      requiredTopicIds: ["river-damage", "river-cooperation"],
    },
    {
      id: "station-waiting-room",
      text: "丘上駅の待合室は、列車を待つ以外にどう使われてきたのか",
      requiredTopicIds: ["station-access", "station-use"],
    },
  ],
  rules,
  cards: [
    {
      id: "empty-stalls", title: "貸し台の貼り紙",
      excerpt: "青果店の改装で空いた軒先に、近郊の農家が土曜の朝だけ野菜を並べる。台は商店会で貸し出す。",
      source: "旭通り商店会掲示控え、1983年6月",
      locationId: "asahi-arcade", year: 1983, typeId: "notice",
      topicIds: ["market-origin", "shared-space"],
    },
    {
      id: "rainy-market", title: "雨天開催の取り決め",
      excerpt: "雨の日はアーケードの内側に売り台を寄せ、当番の店が片付けを受け持つ。雨天中止は月に一度もなかった。",
      source: "旭通り商店会月例会議録、1989年9月",
      locationId: "asahi-arcade", year: 1989, typeId: "minutes",
      topicIds: ["market-continuity"],
    },
    {
      id: "vegetable-baskets", title: "かごを返しに来る客",
      excerpt: "借りたかごは翌週に返す決まりだった。返しに来る顔ぶれが決まってから、出店する農家も収穫の見込みを立てやすくなった。",
      source: "旭通り聞き書き集、1997年、青果店主の談話",
      locationId: "asahi-arcade", year: 1997, typeId: "interview",
      topicIds: ["market-continuity", "daily-routine"],
    },
    {
      id: "first-market-neighbors", title: "最初の長い売り台",
      excerpt: "売れ残った野菜を駅へ運ぶ代わりに、店先で分けたのが始まり。毎週場所を出せるよう、三軒が軒先を順番に貸した。",
      source: "旭通り聞き書き集、2004年、仕立店主の談話",
      locationId: "asahi-arcade", year: 2004, typeId: "interview",
      topicIds: ["market-origin", "market-continuity"],
    },
    {
      id: "dawn-shutters", title: "開店前のアーケード",
      excerpt: "閉まったシャッターの脇に、人一人が通れる幅を残して木箱が並ぶ。通勤客が箱の間を駅へ抜けている。",
      source: "旭通り写真帳、2004年5月15日撮影",
      locationId: "asahi-arcade", year: 2004, typeId: "photo",
      topicIds: ["shared-space", "daily-routine"],
    },
    {
      id: "stall-key-log", title: "貸し台の鍵受け渡し簿",
      excerpt: "受取欄は午前六時台に集中する。鍵が返る正午までは、通りの西端の鍵箱を開けておく。",
      source: "旭通り商店会備品台帳、2012年4月",
      locationId: "asahi-arcade", year: 2012, typeId: "ledger",
      topicIds: ["daily-routine"],
    },
    {
      id: "mud-on-steps", title: "階段に残った泥の線",
      excerpt: "増水翌朝、河岸へ下りる石段の上から三段目まで泥が付く。下段の手すりは流木で外れた。",
      source: "柳川水辺写真帳、1986年8月22日撮影",
      locationId: "willow-river", year: 1986, typeId: "photo",
      topicIds: ["river-damage"],
    },
    {
      id: "riverside-rota", title: "河岸の泥出し当番",
      excerpt: "橋より上流を北町、下流の階段を南町が受け持つ。翌朝は両町が手押し車を階段の上に集める。",
      source: "柳川水辺連絡会の回覧、1986年8月23日",
      locationId: "willow-river", year: 1986, typeId: "notice",
      topicIds: ["river-cooperation"],
    },
    {
      id: "reopened-path", title: "川沿いの小道を開けた日",
      excerpt: "砂が積もって自転車が通れなかった。家から持ち寄った板を坂に渡して車輪の道を作り、脇から砂を運び出した。",
      source: "柳川水辺聞き書き、1995年、元自転車店主の談話",
      locationId: "willow-river", year: 1995, typeId: "interview",
      topicIds: ["river-damage", "river-cooperation"],
    },
    {
      id: "boat-shed-inventory", title: "共同物置の道具帳",
      excerpt: "水が引くまで柄の長い熊手は橋番の家で預かった。川の両岸から借りられるよう、返却先を一つにした。",
      source: "柳川水辺連絡会共同物置台帳、2001年7月",
      locationId: "willow-river", year: 2001, typeId: "ledger",
      topicIds: ["river-cooperation", "shared-space"],
    },
    {
      id: "riverside-bench", title: "階段上の腰掛け",
      excerpt: "川を正面に見るよう置いた台を九十度回した。体操に来た人が通る幅を手前に空けるためだ。",
      source: "柳川水辺連絡会配置会議録、2014年3月",
      locationId: "willow-river", year: 2014, typeId: "minutes",
      topicIds: ["shared-space", "daily-routine"],
    },
    {
      id: "river-level-book", title: "橋脚の目盛り記録",
      excerpt: "夜の雨で目盛りの赤線を越え、荷下ろし場まで水が入った。赤線を下回ったのは翌日の夕方だった。",
      source: "柳川橋番日誌、1978年9月",
      locationId: "willow-river", year: 1978, typeId: "ledger",
      topicIds: ["river-damage"],
    },
    {
      id: "last-bus-gap", title: "夕方の乗り継ぎ調べ",
      excerpt: "列車が五時四十分に着く。坂を上るバスは五時半が最終で、荷物のある日は迎えが来るまで駅で待つ人が多い。",
      source: "丘上駅前交通会議録、1979年11月",
      locationId: "hill-station", year: 1979, typeId: "minutes",
      topicIds: ["station-access"],
    },
    {
      id: "station-study", title: "窓際に並ぶノート",
      excerpt: "待合室の窓台に宿題を広げ、坂の上から迎えが来るまで順番に鉛筆を借りた。",
      source: "丘上駅前聞き書き、1991年、元通学客の談話",
      locationId: "hill-station", year: 1991, typeId: "interview",
      topicIds: ["station-use", "daily-routine"],
    },
    {
      id: "meeting-notice-board", title: "待合室の伝言板",
      excerpt: "坂道が凍る日は送迎の時刻がずれるため、迎えを頼む人の書き置きを待合室の黒板に残せるようにした。",
      source: "丘上駅利用案内、1999年12月",
      locationId: "hill-station", year: 1999, typeId: "notice",
      topicIds: ["station-access", "station-use"],
    },
    {
      id: "station-reading-shelf", title: "持ち寄り本の棚",
      excerpt: "雑誌と絵本が七冊ずつ。近所の人が散歩の途中に立ち寄り、読み終えた本を次の一冊と交換する。",
      source: "丘上駅前写真帳、2008年10月3日撮影",
      locationId: "hill-station", year: 2008, typeId: "photo",
      topicIds: ["station-use", "shared-space"],
    },
    {
      id: "snow-steps", title: "雪の日の階段巡回",
      excerpt: "朝の巡回時、駅前の坂道を歩けず引き返す人がいた。踏切側の遠回りを案内した。",
      source: "丘上駅保守日誌、1982年2月",
      locationId: "hill-station", year: 1982, typeId: "ledger",
      topicIds: ["station-access"],
    },
    {
      id: "corner-clock", title: "広場の時計の点検",
      excerpt: "時計を五分進めているという話が出たため、昼に駅の時計と照合した。差は一分にも満たなかった。",
      source: "丘上駅前広場点検簿、2016年6月",
      locationId: "hill-station", year: 2016, typeId: "ledger",
      topicIds: ["daily-routine"],
    },
  ],
};

const ID_PATTERN = /^[a-z0-9-]+$/;

function assertContent(condition, message) {
  if (!condition) {
    throw new Error(`コンテンツ読み込みエラー：${message}`);
  }
}

function requireText(item, fields) {
  for (const field of fields) {
    assertContent(typeof item[field] === "string" && item[field].trim(),
      `${item.id} の ${field} に表示文が必要です。`);
  }
}

function indexItems(items, name, minimum) {
  assertContent(Array.isArray(items) && items.length >= minimum,
    `${name} は ${minimum} 件以上必要です。`);
  const byId = Object.create(null);
  for (const item of items) {
    assertContent(item && typeof item.id === "string" && ID_PATTERN.test(item.id),
      `${name} に無効なIDがあります。`);
    assertContent(!Object.hasOwn(byId, item.id), `${name} のID ${item.id} が重複しています。`);
    byId[item.id] = item;
  }
  return byId;
}

function requireReferences(item, field, byId, minimum) {
  const ids = item[field];
  assertContent(Array.isArray(ids) && ids.length >= minimum,
    `${item.id} の ${field} は ${minimum} 件以上必要です。`);
  assertContent(new Set(ids).size === ids.length, `${item.id} の ${field} に重複があります。`);
  for (const id of ids) {
    assertContent(typeof id === "string" && Object.hasOwn(byId, id),
      `${item.id} の ${field} に未定義のIDがあります。`);
  }
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
}

export function getDecade(year) {
  return Math.floor(year / 10) * 10;
}

export function loadContent(data = bundledContent) {
  assertContent(data && typeof data === "object", "データがありません。");
  const { locations, types, topics, requests, rules: ruleList, cards } = structuredClone(data);
  const locationsById = indexItems(locations, "場所", 2);
  const typesById = indexItems(types, "種類", 2);
  const topicsById = indexItems(topics, "論点", 2);
  const requestsById = indexItems(requests, "依頼", 3);
  const rulesById = indexItems(ruleList, "ルール", rules.length);
  const cardsById = indexItems(cards, "資料", 18);

  for (const attribute of [...locations, ...types, ...topics]) {
    requireText(attribute, ["label"]);
  }
  for (const request of requests) {
    requireText(request, ["text"]);
    requireReferences(request, "requiredTopicIds", topicsById, 2);
  }
  assertContent(ruleList.length === rules.length, "ルールの件数が一致しません。");
  for (const [index, rule] of ruleList.entries()) {
    const expected = rules[index];
    assertContent(rule.id === expected.id, "ルールのIDまたは順序が一致しません。");
    requireText(rule, ["label", "description"]);
    const slotsMatch = Array.isArray(rule.slotIds) && rule.slotIds.length === expected.slotIds.length
      && expected.slotIds.every((id, slotIndex) => rule.slotIds[slotIndex] === id);
    assertContent(slotsMatch, `${rule.id} の参照枠が判定条件と一致しません。`);
  }
  for (const card of cards) {
    requireText(card, ["title", "excerpt", "source"]);
    assertContent(typeof card.locationId === "string" && Object.hasOwn(locationsById, card.locationId),
      `${card.id} の場所が未定義です。`);
    assertContent(typeof card.typeId === "string" && Object.hasOwn(typesById, card.typeId),
      `${card.id} の種類が未定義です。`);
    assertContent(Number.isSafeInteger(card.year) && card.year > 0, `${card.id} の資料年が無効です。`);
    requireReferences(card, "topicIds", topicsById, 1);
  }
  assertContent(new Set(cards.map((card) => getDecade(card.year))).size >= 2,
    "資料年には複数の年代区分が必要です。");

  return deepFreeze({
    locations, locationsById, types, typesById, topics, topicsById,
    requests, requestsById, rules: ruleList, rulesById, cards, cardsById,
  });
}
