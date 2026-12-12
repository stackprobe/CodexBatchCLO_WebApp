const birds = [
  { birdId: "japanese-bush-warbler", nameJa: "ウグイス", habitatTags: ["林・やぶ"] },
  { birdId: "warbling-white-eye", nameJa: "メジロ", habitatTags: ["林・やぶ", "公園・庭"] },
  { birdId: "eurasian-tree-sparrow", nameJa: "スズメ", habitatTags: ["公園・庭", "市街地"] },
];

const samples = [
  {
    sampleId: "bush-warbler-song",
    birdId: "japanese-bush-warbler",
    callType: "さえずり",
    patternTags: ["間をあける", "音が上下する"],
    listeningCue: "少し伸びる声に続いて、音が上下する短いまとまりを聞いてみましょう。",
  },
  {
    sampleId: "white-eye-song",
    birdId: "warbling-white-eye",
    callType: "さえずり",
    patternTags: ["短い声が続く", "音が上下する"],
    listeningCue: "高く細い声が続くなかで、音が上がるところと下がるところを探します。",
  },
  {
    sampleId: "white-eye-contact",
    birdId: "warbling-white-eye",
    callType: "地鳴き",
    patternTags: ["間をあける"],
    listeningCue: "細く短い声をひとつずつ数え、次の声までの間に耳を澄ませます。",
  },
  {
    sampleId: "tree-sparrow-contact",
    birdId: "eurasian-tree-sparrow",
    callType: "地鳴き",
    patternTags: ["短い声が続く"],
    listeningCue: "歯切れのよい短い声が、何回ずつまとまっているかを聞きます。",
  },
].map((sample) => ({
  ...sample,
  audioPath: `./assets/audio/${sample.sampleId}.wav`,
  source: "耳の野鳥手帖が制作した練習用合成音",
  license: "利用・改変・再配布可（クレジット不要）",
}));

const quizPairs = [
  {
    birdIds: ["warbling-white-eye", "eurasian-tree-sparrow"],
    sampleIds: ["white-eye-contact", "tree-sparrow-contact"],
  },
];

export function listBirds() {
  return [...birds];
}

export function getBird(birdId) {
  return birds.find((bird) => bird.birdId === birdId);
}

export function getSample(sampleId) {
  return samples.find((sample) => sample.sampleId === sampleId);
}

export function listSamples(birdId) {
  return birdId === undefined ? [...samples] : samples.filter((sample) => sample.birdId === birdId);
}

export function listQuizPairs() {
  return [...quizPairs];
}
