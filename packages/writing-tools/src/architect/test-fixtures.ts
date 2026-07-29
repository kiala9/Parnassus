import type {
  StoryFrameDocumentV2,
  SynopsisSubmission,
} from "@muses/writing-contracts";
import {
  encodeStoryFrameDocumentV2,
  serializeHookDocument,
  serializeVolumeMapDocument,
} from "@muses/writing-formats";

export const volume = (id: string) => ({
  id,
  title: "卷名",
  theme: "主题",
  emotionalArc: "升",
  objective: "目标",
  keyResults: ["a", "b", "c"],
  bridgePromise: "桥",
  irreversibleEvent: "不可逆",
});

export const fiveVolumes = ["V001", "V002", "V003", "V004", "V005"].map(volume);
export const sixPrinciples = ["p1", "p2", "p3", "p4", "p5", "p6"];

export const major = (
  id: string,
  name: string,
  role: "protagonist" | "antagonist" | "ally",
) => ({
  id,
  kind: "character" as const,
  name,
  data: {
    role,
    contrastDetail: "反差",
    motivation: { surface: "面", hidden: "隐" },
    weaknesses: ["弱"],
    blindSpots: ["盲"],
    quirkAllowlist: ["咬唇"],
    signatureTics: ["轻叩"],
    voice: { sentenceLength: "short" as const },
    growthArc: {
      initialFlaw: "f",
      currentStage: "denial",
      milestoneChapters: [] as number[],
    },
    behavioralConstraints: ["锁"],
    knownInfo: [] as string[],
    unknownInfo: [] as string[],
  },
});

export const hook = (id: string, coreHook = true) => ({
  id,
  description: "描述",
  type: "identity",
  status: "planted" as const,
  startChapter: 0,
  lastAdvancedChapter: 0,
  expectedPayoff: "回收",
  payoffTiming: "mid-arc" as const,
  coreHook,
  notes: "",
});

export const storyFrame: StoryFrameDocumentV2 = {
  schemaVersion: 2 as const,
  cards: [
    {
      id: "theme_tone" as const,
      // Narrative fields carry the premise and are held to a prose floor during
      // generation, so the shared fixture has to read like real output.
      theme: "成长的代价：一个人要走到什么地步，才配得上他想守住的东西",
      tone: "冷峻",
      emotionalPromise: "从孤身背债走到有人并肩，读者能亲眼看见他重新学会信任",
      protagonistDirection: "直面",
    },
    {
      id: "conflict_stakes" as const,
      coreConflict: "灭门旧案的真凶就在他必须效忠的门派里，查下去等于自断退路",
      stakes: "查明真相要押上自己的身家性命，以及仅存的三个同门的活路",
      protagonistEntryId: "codex:character:shen",
      opponentEntryIds: ["codex:character:wang", "codex:character:li"],
    },
    { id: "stage_layers" as const, frontstage: "江湖", backstage: "朝堂" },
    { id: "ending_objective" as const, finalImage: "雪", objective: "真相公开" },
  ],
};

export const synopsisSubmission: SynopsisSubmission = {
  text: "《雪尽处》说的是沈砚追查灭门旧案时，必须一路走到旧秩序的尽头，才可能看见被大雪掩埋的真相。他被迫效忠的门派正是疑凶藏身之处，每查近一步，都会把仅存同门和自己的退路押上赌桌。唯一能帮他的，是一册会在谎言附近浮出残缺墨迹的旧案簿：它不能直接给出答案，却能把互相矛盾的证词钉在同一页上。可案簿每显出一条线索，沈砚就会遗忘一段与死者有关的记忆。当他终于发现最后一页写着自己的名字，他必须在真相彻底现形之前决定，究竟要救下仍活着的人，还是找回那个可能根本不值得纪念的自己。",
  coverage: {
    titleExplanation: "必须一路走到旧秩序的尽头，才可能看见被大雪掩埋的真相",
    crisis: "每查近一步，都会把仅存同门和自己的退路押上赌桌",
    cheatMechanism: "它不能直接给出答案，却能把互相矛盾的证词钉在同一页上",
    hook: "究竟要救下仍活着的人，还是找回那个可能根本不值得纪念的自己",
  },
};

export const storyFrameSubmission = {
  synopsis: synopsisSubmission,
  storyFrameDocument: storyFrame,
};

export function canonicalStoryFrame(): string {
  return encodeStoryFrameDocumentV2(storyFrame);
}

export function canonicalVolumeMap(): string {
  return serializeVolumeMapDocument({
    volumes: fiveVolumes,
    pacingPrinciples: sixPrinciples,
  });
}

export function canonicalHooks(): string {
  return serializeHookDocument(healthyHooks());
}

/** Hooks that clear the generation depth floor (8+), for tests asserting ok. */
export function healthyHooks() {
  return Array.from({ length: 8 }, (_, index) =>
    hook(`H${String(index + 1).padStart(3, "0")}`, index === 0),
  );
}

/** Codex entries that clear the generation coverage floor (15+). */
export function healthyEntries() {
  const base = [
    major("codex:character:shen", "沈砚", "protagonist"),
    major("codex:character:wang", "王长老", "antagonist"),
    major("codex:character:li", "李捕头", "ally"),
  ];
  const filler = Array.from({ length: 12 }, (_, index) => ({
    id: `codex:glossary:term-${index}`,
    kind: "glossary" as const,
    name: `术语${index}`,
    data: { fields: { 定义: `第 ${index} 个术语的定义` } },
  }));
  return [...base, ...filler];
}
