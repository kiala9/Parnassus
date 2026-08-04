import { describe, expect, it } from "vitest";
import { ArchitectCodexEntriesSchema } from "@muses/writing-contracts";
import { SynopsisAgent, type SynopsisInput } from "./synopsis.js";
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

function synopsisInput(options: { readonly legacy?: boolean } = {}): SynopsisInput {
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
  };
}

describe("SynopsisAgent", () => {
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
});
