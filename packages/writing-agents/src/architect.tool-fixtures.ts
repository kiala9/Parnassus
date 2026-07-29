/**
 * Shared fixtures for the architect tool-path tests (streaming + resume).
 *
 * The tool path delivers structured params, so these fixtures are **objects**,
 * not sentinel text — the canonical text is what the serializers produce from
 * them. `completeV2Text()` reproduces the old text-path document byte for byte
 * so tests can assert "tool path output === text path output".
 */
import type {
  AgentContext,
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  AgentRuntimeStreamCallbacks,
} from "@muses/writing-core";
import type {
  ArchitectOpeningContract,
  StoryFrameDocumentV2,
} from "@muses/writing-contracts";
import {
  encodeStoryFrameDocumentV2,
  serializeHookDocument,
  serializeVolumeMapDocument,
} from "@muses/writing-formats";
import type { ArchitectInput } from "./architect.js";

/** Structural mirror of pi-ai's ToolCall — writing-agents has no direct pi-ai
 *  dependency, and the loop only ever reads these four fields. */
interface ToolCall {
  readonly type: "toolCall";
  readonly id: string;
  readonly name: string;
  readonly arguments: Record<string, unknown>;
}

export const ARCHITECT_INPUT_V2: ArchitectInput = {
  bookTitle: "Test Book",
  genre: "玄幻",
  platform: "web",
  targetChapters: 100,
  chapterWordCount: 2000,
  foundationVersion: 2,
};

export const storyFrameDocV2: StoryFrameDocumentV2 = {
  schemaVersion: 2,
  cards: [
    {
      id: "theme_tone",
      // 7d: narrative fields are held to a prose floor during generation, so
      // fixtures have to read like real output or every tool call is rejected.
      theme: "成长的代价：一个人要走到什么地步，才配得上他想守住的东西",
      tone: "冷峻",
      emotionalPromise: "从孤身背债走到有人并肩，读者能亲眼看见他重新学会信任",
      protagonistDirection: "直面",
    },
    {
      id: "conflict_stakes",
      coreConflict: "灭门旧案的真凶就在他必须效忠的门派里，查下去等于自断退路",
      stakes: "查明真相要押上自己的身家性命，以及仅存的三个同门的活路",
      protagonistEntryId: "codex:character:shen",
      opponentEntryIds: ["codex:character:wang", "codex:character:li"],
    },
    { id: "stage_layers", frontstage: "江湖", backstage: "朝堂" },
    { id: "ending_objective", finalImage: "雪", objective: "真相公开" },
  ],
};

export const storyFrameSubmission = {
  storyFrameDocument: storyFrameDocV2,
};

/** Every scalar field of the four cards, in stream order. opponentEntryIds is
 *  one semantic field even though it holds two ids. */
export const STORY_FRAME_FIELD_COUNT = 4 + 4 + 2 + 2;

export const volume = (id: string, title = "卷名") => ({
  id,
  title,
  theme: "主题",
  emotionalArc: "升",
  objective: "目标",
  keyResults: ["a", "b", "c"],
  bridgePromise: "桥",
  irreversibleEvent: "不可逆",
});

export const fiveVolumes = ["V001", "V002", "V003", "V004", "V005"].map((id) =>
  volume(id),
);
export const sixPrinciples = ["p1", "p2", "p3", "p4", "p5", "p6"];

export const volumeMapParams = {
  volumes: fiveVolumes,
  pacingPrinciples: sixPrinciples,
};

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

/** Eight hooks: the generation depth floor, not the codec minimum of three. */
export const hooksParams = {
  hooks: Array.from({ length: 8 }, (_, index) =>
    hook(`H${String(index + 1).padStart(3, "0")}`, index === 0),
  ),
};

export const openingContractParams: ArchitectOpeningContract = {
  schemaVersion: 1,
  startChapter: 1,
  endChapter: 3,
  promises: [
    {
      id: "OP-TITLE",
      kind: "title-explanation",
      claim: "书名所指的灭门旧案将在开篇成为主角行动的直接原因",
      architectureRefs: ["story_frame.cards.conflict_stakes.coreConflict"],
      proofCriteria: ["主角因旧案作出不可撤回的选择"],
      dueByChapter: 1,
      targetStatus: "introduced",
    },
    {
      id: "OP-CRISIS",
      kind: "crisis",
      claim: "追查真凶会直接威胁主角与三名同门的活路",
      architectureRefs: ["story_frame.cards.conflict_stakes.stakes"],
      proofCriteria: ["威胁以具体阻挠或损失落到人物身上"],
      dueByChapter: 2,
      targetStatus: "demonstrated",
    },
    {
      id: "OP-CHEAT",
      kind: "cheat-mechanism",
      claim: "主角的破局能力必须通过行动展示边界与代价",
      architectureRefs: ["codex_entries.codex:character:shen"],
      proofCriteria: ["能力在场景中生效", "同时出现明确限制"],
      dueByChapter: 2,
      targetStatus: "demonstrated",
    },
    {
      id: "OP-HOOK",
      kind: "serial-hook",
      claim: "门派高层与旧案真凶之间的关系形成持续追读问题",
      architectureRefs: ["pending_hooks.H001"],
      proofCriteria: ["给出可验证线索但不揭晓真凶"],
      dueByChapter: 3,
      targetStatus: "established",
    },
  ],
};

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

/** Three named characters plus filler terms to clear the coverage floor. */
export const codexParams = {
  entries: [
    major("codex:character:shen", "沈砚", "protagonist"),
    major("codex:character:wang", "王长老", "antagonist"),
    major("codex:character:li", "李捕头", "ally"),
    ...Array.from({ length: 12 }, (_, index) => ({
      id: `codex:glossary:term-${index}`,
      kind: "glossary" as const,
      name: `术语${index}`,
      data: { fields: { 定义: `第 ${index} 个术语的定义` } },
    })),
  ],
};

let toolCallSeq = 0;
export function toolCall(name: string, args: Record<string, unknown>): ToolCall {
  toolCallSeq += 1;
  return { type: "toolCall", id: `call_${toolCallSeq}`, name, arguments: args };
}

export interface ScriptedRound {
  /** Streamed tool-arg snapshots. rawDelta "" marks toolcall_start. */
  readonly deltas?: ReadonlyArray<{
    readonly toolName?: string;
    readonly partialArgs?: Record<string, unknown>;
    readonly rawDelta?: string;
  }>;
  readonly toolCalls?: readonly ToolCall[];
  readonly text?: string;
}

export interface ScriptedRuntime extends AgentRuntime {
  readonly requests: AgentRuntimeRequest[];
  readonly roundsRun: () => number;
}

/**
 * Replays a fixed script of rounds. Each `stream()` call consumes the next
 * round: fires its deltas through onToolCallDelta, then resolves with its
 * toolCalls/text. Running past the end is a hard error — a test that needs
 * more rounds than it scripted is a test whose assumption broke.
 */
export function scriptedRuntime(
  rounds: readonly ScriptedRound[],
  options: { readonly api?: string; readonly repeatLast?: boolean } = {},
): ScriptedRuntime {
  const requests: AgentRuntimeRequest[] = [];
  let index = 0;
  const runtime = {
    requests,
    roundsRun: () => index,
    async execute(): Promise<AgentRuntimeResult> {
      throw new Error("scriptedRuntime: execute() is not used by the tool path");
    },
    async stream(
      req: AgentRuntimeRequest,
      callbacks: AgentRuntimeStreamCallbacks,
    ): Promise<AgentRuntimeResult> {
      requests.push(req);
      const round = options.repeatLast
        ? (rounds[index] ?? rounds.at(-1))
        : rounds[index];
      index += 1;
      if (!round) {
        throw new Error(`scriptedRuntime: no round scripted for index ${index - 1}`);
      }
      for (const delta of round.deltas ?? []) {
        callbacks.onToolCallDelta?.({
          toolName: delta.toolName,
          partialArgs: delta.partialArgs,
          rawDelta: delta.rawDelta ?? "{",
        });
      }
      if (round.text) callbacks.onTextDelta?.(round.text);
      return {
        content: round.text ?? "",
        ...(round.toolCalls ? { toolCalls: [...round.toolCalls] } : {}),
        sessionId: "session-1",
      };
    },
    cachePricing() {
      const api = options.api ?? "anthropic-messages";
      return { input: 1, cacheRead: 1, api } as never;
    },
  };
  return runtime as unknown as ScriptedRuntime;
}

export function makeContext(runtime: AgentRuntime): AgentContext {
  return {
    runtime,
    bus: { emit() {} } as never,
    bookId: "book-1",
    chapter: 0,
    stage: "architecting",
    route: {
      matched: true,
      provider: "test",
      model: "test-model",
      temperature: 0.7,
    },
  } as unknown as AgentContext;
}

/**
 * Progressive partialArgs snapshots for submit_story_frame, mimicking what
 * pi-ai's partial-json parser yields as the args stream in. Each snapshot adds
 * one field; the tracker settles a field once a later key/element appears.
 */
export function storyFrameDeltaSnapshots(): ReadonlyArray<Record<string, unknown>> {
  const snapshots: Record<string, unknown>[] = [];
  const cards: Record<string, unknown>[] = [];
  const push = () =>
    snapshots.push({
      storyFrameDocument: {
        schemaVersion: 2,
        cards: cards.map((card) => ({ ...card })),
      },
    });

  for (const card of storyFrameDocV2.cards) {
    const partial: Record<string, unknown> = {};
    cards.push(partial);
    for (const [key, value] of Object.entries(card)) {
      partial[key] = value;
      push();
    }
  }
  // Final snapshot equals the complete document.
  push();
  return snapshots;
}

export function completeV2Text(): string {
  return [
    "=== SECTION: story_frame ===",
    encodeStoryFrameDocumentV2(storyFrameDocV2),
    "=== SECTION: volume_map ===",
    volumeMapText(),
    "=== SECTION: codex_entries ===",
    JSON.stringify(codexParams.entries, null, 2),
    "=== SECTION: pending_hooks ===",
    hooksText(),
    "=== SECTION: opening_contract ===",
    JSON.stringify(openingContractParams, null, 2),
  ].join("\n");
}

/** Canonical text for the fixture volume map / hooks — produced by the same
 *  serializers the tool handlers use, so "expected" can never drift from "actual". */
export function volumeMapText(): string {
  return serializeVolumeMapDocument(volumeMapParams);
}

export function hooksText(): string {
  return serializeHookDocument(hooksParams.hooks);
}
