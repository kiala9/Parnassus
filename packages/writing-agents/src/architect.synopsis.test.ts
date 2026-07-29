import { describe, expect, it } from "vitest";
import { ArchitectCodexEntriesSchema } from "@muses/writing-contracts";
import {
  ArchitectAgent,
  type ArchitectSynopsisInput as ArchitectSynopsisAgentInput,
} from "./architect.js";
import {
  makeContext,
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

function synopsisInput(): ArchitectSynopsisAgentInput {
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
  } as ArchitectSynopsisAgentInput["storyFrameDocument"];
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
  return {
    bookTitle: "雪尽处",
    genre: "玄幻同人",
    platform: "起点",
    currentSynopsis: "旧简介基线",
    instruction: "突出开篇追杀，不要剧透",
    storyFrameDocument,
    openingVolume,
    codexEntries,
  };
}

describe("ArchitectAgent.invokeSynopsis", () => {
  it("uses one synopsis-only tool round and sends only public opening context", async () => {
    const runtime = scriptedRuntime([
      {
        toolCalls: [toolCall("submit_synopsis", GOOD_SUBMISSION)],
      },
    ]);

    const output = await new ArchitectAgent().invokeSynopsis(
      synopsisInput(),
      makeContext(runtime),
    );

    expect(output).toEqual(GOOD_SUBMISSION);
    expect(runtime.requests).toHaveLength(1);
    expect(runtime.requests[0]!.tools?.map((tool) => tool.name)).toEqual([
      "submit_synopsis",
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

  it("rejects meta copy and uses the validation result as bounded repair feedback", async () => {
    const runtime = scriptedRuntime([
      {
        toolCalls: [toolCall("submit_synopsis", {
          ...GOOD_SUBMISSION,
          text: `本书讲述${GOOD_TEXT}`,
        })],
      },
      {
        toolCalls: [toolCall("submit_synopsis", GOOD_SUBMISSION)],
      },
    ]);

    const output = await new ArchitectAgent().invokeSynopsis(
      synopsisInput(),
      makeContext(runtime),
    );

    expect(output).toEqual(GOOD_SUBMISSION);
    expect(runtime.requests).toHaveLength(2);
    expect(runtime.requests[1]!.messages.at(-1)!.content).toContain(
      "本书/本文/本作",
    );
  });

  it("falls back to one bare JSON object for a known non-tool transport", async () => {
    const runtime = scriptedRuntime(
      [{ text: JSON.stringify(GOOD_SUBMISSION) }],
      { api: "legacy-text-api" },
    );

    const output = await new ArchitectAgent().invokeSynopsis(
      synopsisInput(),
      makeContext(runtime),
    );

    expect(output).toEqual(GOOD_SUBMISSION);
    expect(runtime.requests).toHaveLength(1);
    expect(runtime.requests[0]!.tools).toBeUndefined();
  });
});
