import { describe, expect, it, vi } from "vitest";
import {
  ArchitectCodexEntriesSchema,
  synopsisWorksetBinding,
  type SynopsisCandidateSetV3,
  type SynopsisCoverageBasis,
} from "@muses/writing-contracts";
import { loadPromptFragment } from "@muses/writing-prompts";
import type {
  AgentRuntime,
  AgentRuntimeStreamCallbacks,
} from "@muses/writing-core";
import {
  SynopsisAgent,
  SynopsisV3ValidationError,
  type SynopsisInput,
} from "./synopsis.js";
import { WriterAgent } from "./writer.js";
import { compileSynopsisWorkset } from "./synopsis-workset.js";
import {
  makeContext,
  openingContractParams,
  scriptedRuntime,
  storyFrameDocV2,
  toolCall,
  volumeMapParams,
} from "./architect.tool-fixtures.js";

const GOOD_TEXT =
  "理工科毕业生沈砚睁开眼，已成了北境宗门里三日后就要被灭口的外门弟子；案发地那场永不融化的大雪，也让《雪尽处》成了他唯一能追到真相的地方。宗门正在清洗所有见过旧案卷的人，若不能赶在巡查使抵达前找出凶手，和他一同藏匿证据的三个同门都会死。他唯一的依仗，是一本能在谎言旁浮出残缺墨迹的旧案簿，它能把互相矛盾的证词钉在同一页，却不能直接告诉他谁在撒谎。更麻烦的是，每让案簿显出一条线索，他就会失去一段与死者有关的记忆，查得越深，越可能忘掉自己为何复仇。当最后一页提前浮出沈砚的名字，他才发现追杀也许并非为了封口：在大雪融尽之前，他究竟能找到真凶，还是会先忘记自己是谁？";

const GOOD_SUBMISSION = {
  text: GOOD_TEXT,
  coverage: {
    titleExplanation:
      "案发地那场永不融化的大雪，也让《雪尽处》成了他唯一能追到真相的地方",
    crisis:
      "若不能赶在巡查使抵达前找出凶手，和他一同藏匿证据的三个同门都会死",
    cheatMechanism:
      "它能把互相矛盾的证词钉在同一页，却不能直接告诉他谁在撒谎",
    hook:
      "在大雪融尽之前，他究竟能找到真凶，还是会先忘记自己是谁",
  },
};
const GOOD_CANDIDATE_SET = {
  schemaVersion: 2 as const,
  candidates: [
    {
      id: "A" as const,
      presentation: "scene" as const,
      ...GOOD_SUBMISSION,
    },
    {
      id: "B" as const,
      presentation: "reaction" as const,
      ...GOOD_SUBMISSION,
      text: GOOD_TEXT.replace(
        "理工科毕业生沈砚睁开眼",
        "“最后一页为什么是我的名字？”\n\n理工科毕业生沈砚睁开眼",
      ),
    },
    {
      id: "C" as const,
      presentation: "progression" as const,
      ...GOOD_SUBMISSION,
      text: GOOD_TEXT.replace(
        "理工科毕业生",
        "只剩三天自救时间的理工科毕业生",
      ),
    },
  ],
};

function synopsisInput(
  options: {
    readonly legacy?: boolean;
    readonly outputSchemaVersion?: 2 | 3;
  } = {},
): SynopsisInput {
  const storyFrameDocument = {
    ...storyFrameDocV2,
    cards: storyFrameDocV2.cards.map((card) =>
      card.id === "ending_objective"
        ? {
            ...card,
            finalImage: "FINAL_SECRET_IMAGE",
            objective: "FINAL_SECRET_OBJECTIVE",
          }
        : card,
    ),
  } as SynopsisInput["storyFrameDocument"];
  const openingVolume = {
    ...volumeMapParams.volumes[0]!,
    objective: "OPENING_OBJECTIVE",
    irreversibleEvent: "LATER_VOLUME_SPOILER",
  };
  const codexEntries = ArchitectCodexEntriesSchema.parse([
    {
      id: "codex:character:shen",
      kind: "character",
      name: "沈砚",
      description: "PUBLIC_PROTAGONIST_DESCRIPTION",
      data: {
        role: "protagonist",
        motivation: {
          surface: "PUBLIC_SURFACE_MOTIVE",
          hidden: "HIDDEN_MOTIVE",
        },
        weaknesses: ["PUBLIC_WEAKNESS"],
        behavioralConstraints: [],
        knownInfo: [],
        unknownInfo: ["UNKNOWN_INFORMATION"],
      },
    },
    {
      id: "codex:cheat:casebook",
      kind: "cheat",
      name: "旧案簿",
      data: {
        cheatType: "acquired",
        maxLevel: 3,
        abilities: ["PUBLIC_ABILITY"],
        usageConstraints: ["PUBLIC_LIMIT"],
        sideEffects: ["PUBLIC_COST"],
      },
    },
    {
      id: "codex:secret:culprit",
      kind: "secret",
      name: "真凶",
      data: {
        text: "SECRET_PAYOFF",
        secretKind: "culprit",
        status: "hidden",
        clues: [],
        authorApproved: false,
      },
    },
  ]);
  const workset = compileSynopsisWorkset({
    bookTitle: "雪尽处",
    currentSynopsis: "旧简介基线",
    instruction: "突出开篇追杀，不要剧透",
    storyFrameDocument,
    ...(options.legacy ? {} : { openingContract: openingContractParams }),
    openingVolume,
    codexEntries,
    pendingHooks: [{
      id: "H001",
      description: "门派高层与旧案真凶之间的关系",
      type: "mystery",
      status: "planted",
      startChapter: 1,
      lastAdvancedChapter: 1,
      expectedPayoff: "揭开高层与真凶的交易",
      payoffTiming: "mid-arc",
      coreHook: true,
      notes: "",
    }],
    revisionRefs: {
      book: "book:test",
      draft: "draft:1:revision:1",
      synopsis: "synopsis-version:1",
      instruction: "instruction:sha256:test",
    },
  });
  return {
    bookTitle: "雪尽处",
    genre: "玄幻同人",
    platform: "起点",
    ...(options.legacy ? {} : { openingContract: openingContractParams }),
    workset,
    ...(options.outputSchemaVersion
      ? { outputSchemaVersion: options.outputSchemaVersion }
      : {}),
  };
}

function supportingRef(
  input: SynopsisInput,
  basis: SynopsisCoverageBasis,
): string {
  const ref = input.workset.items.find(
    (item) => item.visibility === "public" && item.coverageBases.includes(basis),
  )?.ref;
  if (!ref) throw new Error(`test fixture has no public ${basis} ref`);
  return ref;
}

function goodV3CandidateSet(input: SynopsisInput): SynopsisCandidateSetV3 {
  const refs = {
    titleExplanation: supportingRef(input, "titleExplanation"),
    crisis: supportingRef(input, "crisis"),
    cheatMechanism: supportingRef(input, "cheatMechanism"),
    hook: supportingRef(input, "hook"),
  };
  const candidate = (
    id: "A" | "B" | "C",
    directionTitle: string,
    text: string,
    focusOrder: readonly string[],
  ) => ({
    id,
    directionTitle,
    text,
    focusOrder: [...focusOrder],
    coverage: {
      titleExplanation: {
        quote: GOOD_SUBMISSION.coverage.titleExplanation,
        itemRefs: [refs.titleExplanation],
      },
      crisis: {
        quote: GOOD_SUBMISSION.coverage.crisis,
        itemRefs: [refs.crisis],
      },
      cheatMechanism: {
        quote: GOOD_SUBMISSION.coverage.cheatMechanism,
        itemRefs: [refs.cheatMechanism],
      },
      hook: {
        quote: GOOD_SUBMISSION.coverage.hook,
        itemRefs: [refs.hook],
      },
    },
  });
  return {
    schemaVersion: 3,
    worksetBinding: synopsisWorksetBinding(input.workset),
    candidates: [
      candidate("A", "祭炉迫近", GOOD_TEXT, [
        refs.titleExplanation,
        refs.crisis,
        refs.cheatMechanism,
        refs.hook,
      ]),
      candidate("B", "证词反咬", GOOD_TEXT.replace(
        "理工科毕业生沈砚睁开眼",
        "“最后一页为什么是我的名字？”\n\n理工科毕业生沈砚睁开眼",
      ), [
        refs.crisis,
        refs.titleExplanation,
        refs.cheatMechanism,
        refs.hook,
      ]),
      candidate("C", "名字先现", GOOD_TEXT.replace(
        "理工科毕业生",
        "只剩三天自救时间的理工科毕业生",
      ), [
        refs.cheatMechanism,
        refs.crisis,
        refs.titleExplanation,
        refs.hook,
      ]),
    ],
  };
}

class SynopsisPromptProbe extends SynopsisAgent {
  systemPrompt(): string {
    return this.loadOwnPrompt().systemPrompt;
  }
}

class WriterPromptProbe extends WriterAgent {
  systemPrompt(): string {
    return this.loadOwnPrompt().systemPrompt;
  }
}

function extractSharedProseQualityFragment(prompt: string): string {
  const startMarker = "## 去 AI 味铁律";
  const endMarker = "- 正文中禁止出现 hook_id / 账本式数据";
  const start = prompt.indexOf(startMarker);
  const end = prompt.indexOf(endMarker, start);
  if (start < 0 || end < 0) {
    throw new Error("assembled prompt is missing the shared prose-quality fragment");
  }
  return prompt.slice(start, end + endMarker.length);
}

describe("SynopsisAgent", () => {
  it("assembles the exact same canonical prose-quality bytes as Writer", () => {
    const canonicalFragment = loadPromptFragment("zh", "shared-prose-quality");
    const writerPrompt = new WriterPromptProbe().systemPrompt();
    const synopsisPrompt = new SynopsisPromptProbe().systemPrompt();
    const writerFragment = extractSharedProseQualityFragment(writerPrompt);
    const synopsisFragment = extractSharedProseQualityFragment(synopsisPrompt);

    expect(writerFragment.replace(/\r\n?|\n/g, "\n")).toBe(canonicalFragment);
    expect(synopsisFragment.replace(/\r\n?|\n/g, "\n")).toBe(canonicalFragment);
  });

  it("owns the synopsis identity and sends only public opening context", async () => {
    const runtime = scriptedRuntime([
      {
        toolCalls: [toolCall("submit_synopsis_candidates", GOOD_CANDIDATE_SET)],
      },
    ]);

    const output = await new SynopsisAgent().invoke(
      synopsisInput(),
      makeContext(runtime),
    );

    expect(output).toEqual(GOOD_CANDIDATE_SET);
    expect(runtime.requests).toHaveLength(1);
    expect(runtime.requests[0]!.agent).toBe("synopsis");
    expect(runtime.requests[0]!.tools?.map((tool) => tool.name)).toEqual([
      "submit_synopsis_candidates",
    ]);
    const userMessage = runtime.requests[0]!.messages[1]!.content;
    expect(userMessage).toContain("OPENING_OBJECTIVE");
    expect(userMessage).toContain("PUBLIC_ABILITY");
    expect(userMessage).toContain("旧简介基线");
    expect(userMessage).toContain("突出开篇追杀");
    expect(userMessage).not.toContain("FINAL_SECRET_IMAGE");
    expect(userMessage).not.toContain("FINAL_SECRET_OBJECTIVE");
    expect(userMessage).not.toContain("LATER_VOLUME_SPOILER");
    expect(userMessage).not.toContain("SECRET_PAYOFF");
    expect(userMessage).not.toContain("HIDDEN_MOTIVE");
    expect(userMessage).not.toContain("UNKNOWN_INFORMATION");
  });

  it("previews a compatible legacy revision without inventing Architect's N", async () => {
    const runtime = scriptedRuntime([
      {
        toolCalls: [toolCall("submit_synopsis_candidates", GOOD_CANDIDATE_SET)],
      },
    ]);
    const output = await new SynopsisAgent().invoke(
      synopsisInput({ legacy: true }),
      makeContext(runtime),
    );

    expect(output).toEqual(GOOD_CANDIDATE_SET);
    const userMessage = runtime.requests[0]!.messages[1]!.content;
    expect(userMessage).toContain("旧版 Architect revision");
    expect(userMessage).toContain("不得自行设定 N");
    expect(userMessage).toContain("正式定稿前必须由 Architect 回修");
    expect(userMessage).not.toContain('"endChapter"');
  });

  it("rejects internal metadata and uses validation as bounded repair feedback", async () => {
    const runtime = scriptedRuntime([
      {
        toolCalls: [toolCall("submit_synopsis_candidates", {
          ...GOOD_CANDIDATE_SET,
          candidates: GOOD_CANDIDATE_SET.candidates.map((candidate, index) => index === 0
            ? { ...candidate, text: `这份 Story Frame 的四要素如下：${GOOD_TEXT}` }
            : candidate),
        })],
      },
      {
        toolCalls: [toolCall("submit_synopsis_candidates", GOOD_CANDIDATE_SET)],
      },
    ]);

    const output = await new SynopsisAgent().invoke(
      synopsisInput(),
      makeContext(runtime),
    );

    expect(output).toEqual(GOOD_CANDIDATE_SET);
    expect(runtime.requests).toHaveLength(2);
    expect(runtime.requests[1]!.messages.at(-1)!.content).toContain(
      "内部创作或质检字段",
    );
  });

  it("falls back to one bare JSON object for a known non-tool transport", async () => {
    const runtime = scriptedRuntime(
      [{ text: JSON.stringify(GOOD_CANDIDATE_SET) }],
      { api: "legacy-text-api" },
    );

    const output = await new SynopsisAgent().invoke(
      synopsisInput(),
      makeContext(runtime),
    );

    expect(output).toEqual(GOOD_CANDIDATE_SET);
    expect(runtime.requests).toHaveLength(1);
    expect(runtime.requests[0]!.tools).toBeUndefined();
  });

  it("treats the current synopsis as authoritative intent and asks for three closest dynamic directions", async () => {
    const input = synopsisInput({ outputSchemaVersion: 3 });
    const runtime = scriptedRuntime([
      { toolCalls: [toolCall("submit_synopsis_candidates", goodV3CandidateSet(input))] },
    ]);

    await new SynopsisAgent().invoke(input, makeContext(runtime));

    const userMessage = runtime.requests[0]!.messages[1]!.content;
    expect(userMessage).toContain("作者当前稿");
    expect(userMessage).toContain("最相符的三个润色方向");
    expect(userMessage).toContain("directionTitle");
  });

  it("runs one V3 creative request and returns metadata from the final tool result", async () => {
    const input = synopsisInput({ outputSchemaVersion: 3 });
    const submission = goodV3CandidateSet(input);
    const runtime = scriptedRuntime([
      {
        toolCalls: [toolCall("submit_synopsis_candidates", submission)],
      },
    ]);

    const output = await new SynopsisAgent().invoke(input, makeContext(runtime));

    expect(output).toEqual(submission);
    expect(runtime.requests).toHaveLength(1);
    expect(runtime.requests[0]!.toolChoice).toBe("required");
    expect(runtime.requests[0]!.reasoningEffort).toBeUndefined();
    expect(runtime.requests[0]!.messages[0]!.content).not.toMatch(
      /`scene`|`progression`|`reaction`|`interface`|`compact`/,
    );
    expect(JSON.stringify(runtime.requests[0]!.tools)).not.toMatch(
      /presentation|emotionalAngle/,
    );
    expect(runtime.requests[0]!.messages[1]!.content).toContain(
      input.workset.worksetDigest,
    );
  });

  it("allows exactly one structured V3 repair with immutable binding and aggregated attribution", async () => {
    const input = synopsisInput({ outputSchemaVersion: 3 });
    const submission = goodV3CandidateSet(input);
    const invalid = {
      ...submission,
      worksetBinding: {
        ...submission.worksetBinding,
        worksetDigest: "stale-workset",
      },
      candidates: submission.candidates.map((candidate, index) =>
        index === 0
          ? {
              ...candidate,
              coverage: {
                ...candidate.coverage,
                titleExplanation: {
                  ...candidate.coverage.titleExplanation,
                  quote: "这不是最终正文里的证据",
                },
              },
            }
          : candidate
      ),
    };
    const runtime = scriptedRuntime([
      { toolCalls: [toolCall("submit_synopsis_candidates", invalid)] },
      { toolCalls: [toolCall("submit_synopsis_candidates", submission)] },
    ]);

    const onAgentDelta = vi.fn();
    const output = await new SynopsisAgent().invoke(input, {
      ...makeContext(runtime),
      onAgentDelta,
    });

    expect(output).toEqual(submission);
    expect(runtime.requests).toHaveLength(2);
    expect(runtime.requests.map((request) => ({
      agent: request.agent,
      stage: request.stage,
      bookId: request.bookId,
    }))).toEqual([
      { agent: "synopsis", stage: "architecting", bookId: "book-1" },
      { agent: "synopsis", stage: "architecting", bookId: "book-1" },
    ]);
    // The stable system/user brief and failed tool arguments remain as dialogue
    // history. Only the newly appended repair tail is contract-limited to the
    // immutable binding plus structured validation errors.
    expect(runtime.requests[1]!.messages.slice(0, 2)).toEqual(
      runtime.requests[0]!.messages,
    );
    expect(runtime.requests[1]!.messages.at(-2)).toMatchObject({
      role: "assistant",
    });
    const repairMessage = JSON.parse(
      runtime.requests[1]!.messages.at(-1)!.content,
    ) as Record<string, unknown>;
    expect(Object.keys(repairMessage).sort()).toEqual([
      "immutableBinding",
      "validationErrors",
    ]);
    expect(repairMessage.immutableBinding).toEqual(
      synopsisWorksetBinding(input.workset),
    );
    expect(runtime.requests[1]!.messages.filter((message) =>
      message.content.includes("## 本次冻结的公开 Workset items")
    )).toHaveLength(1);
    expect(onAgentDelta).not.toHaveBeenCalled();
  });

  it("feeds deterministic AI-flavor violations into the single V3 repair", async () => {
    const input = synopsisInput({ outputSchemaVersion: 3 });
    const submission = goodV3CandidateSet(input);
    const invalid = {
      ...submission,
      candidates: submission.candidates.map((candidate, index) => index === 0
        ? {
            ...candidate,
            text: candidate.text.replace(
              "他唯一的依仗",
              "这不是弑神宣言，而是把神拖回可质询的程序——他唯一的依仗",
            ),
          }
        : candidate),
    };
    const runtime = scriptedRuntime([
      { toolCalls: [toolCall("submit_synopsis_candidates", invalid)] },
      { toolCalls: [toolCall("submit_synopsis_candidates", submission)] },
    ]);

    const output = await new SynopsisAgent().invoke(input, makeContext(runtime));

    expect(output).toEqual(submission);
    expect(runtime.requests).toHaveLength(2);
    const repairMessage = runtime.requests[1]!.messages.at(-1)!.content;
    expect(repairMessage).toContain("不是……而是");
    expect(repairMessage).toContain("破折号");
    expect(repairMessage).toContain("不要只替换连接词");
  });

  it("fails closed after a second invalid V3 result without a third request", async () => {
    const input = synopsisInput({ outputSchemaVersion: 3 });
    const submission = goodV3CandidateSet(input);
    const invalid = {
      ...submission,
      worksetBinding: {
        ...submission.worksetBinding,
        worksetDigest: "stale-workset",
      },
    };
    const runtime = scriptedRuntime([
      { toolCalls: [toolCall("submit_synopsis_candidates", invalid)] },
      { toolCalls: [toolCall("submit_synopsis_candidates", invalid)] },
    ]);

    await expect(
      new SynopsisAgent().invoke(input, makeContext(runtime)),
    ).rejects.toBeInstanceOf(SynopsisV3ValidationError);
    expect(runtime.requests).toHaveLength(2);
  });

  it("does not request or forward V3 thinking/tool deltas", async () => {
    const input = synopsisInput({ outputSchemaVersion: 3 });
    const submission = goodV3CandidateSet(input);
    const baseRuntime = scriptedRuntime([
      { toolCalls: [toolCall("submit_synopsis_candidates", submission)] },
    ]);
    const callbacksSeen: AgentRuntimeStreamCallbacks[] = [];
    const runtime = {
      ...baseRuntime,
      async stream(request, callbacks) {
        callbacksSeen.push(callbacks);
        return baseRuntime.stream(request, callbacks);
      },
    } satisfies AgentRuntime;
    const onAgentDelta = vi.fn();
    const ctx = {
      ...makeContext(runtime),
      onAgentDelta,
    };

    await new SynopsisAgent().invoke(input, ctx);

    expect(callbacksSeen).toHaveLength(1);
    expect(callbacksSeen[0]!.onThinkingDelta).toBeUndefined();
    expect(callbacksSeen[0]!.onTextDelta).toBeUndefined();
    expect(callbacksSeen[0]!.onToolCallDelta).toBeUndefined();
    expect(onAgentDelta).not.toHaveBeenCalled();
  });

  it("refuses a V3 natural-language fallback before calling a non-tool transport", async () => {
    const input = synopsisInput({ outputSchemaVersion: 3 });
    const runtime = scriptedRuntime([], { api: "legacy-text-api" });

    await expect(
      new SynopsisAgent().invoke(input, makeContext(runtime)),
    ).rejects.toThrow(/tool-capable API/);
    expect(runtime.requests).toHaveLength(0);
  });
});
