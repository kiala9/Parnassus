import { describe, expect, it } from "vitest";
import type {
  ArchitectCodexEntries,
  StoryFrameDocumentV2,
} from "@muses/writing-contracts";
import {
  ArchitectValidationError,
  projectArchitectBookRulesFromCodex,
  projectArchitectRolesFromCodex,
  validateArchitectFoundationV2,
} from "./architect-v2-validation.js";

const storyFrame: StoryFrameDocumentV2 = {
  schemaVersion: 2,
  cards: [
    {
      id: "theme_tone",
      theme: "成长",
      tone: "冷峻",
      emotionalPromise: "破局",
      protagonistDirection: "从逃到直面",
    },
    {
      id: "conflict_stakes",
      coreConflict: "灭门案",
      stakes: "身家",
      protagonistEntryId: "codex:character:shen",
      opponentEntryIds: ["codex:character:wang", "codex:character:li"],
    },
    { id: "stage_layers", frontstage: "江湖", backstage: "朝堂" },
    {
      id: "ending_objective",
      finalImage: "雪落空庭",
      objective: "真相公开且主角活着",
    },
  ],
};

function majorCharacter(
  id: string,
  name: string,
  role: "protagonist" | "antagonist" | "ally",
): ArchitectCodexEntries[number] {
  return {
    id,
    kind: "character",
    name,
    data: {
      role,
      contrastDetail: "反差",
      motivation: { surface: "面", hidden: "隐" },
      weaknesses: ["弱"],
      blindSpots: ["盲"],
      quirkAllowlist: ["咬唇"],
      signatureTics: ["轻叩桌面"],
      voice: { sentenceLength: "short" },
      growthArc: {
        initialFlaw: "flaw",
        currentStage: "denial",
        milestoneChapters: [],
      },
      behavioralConstraints: ["不滥杀"],
      knownInfo: [],
      unknownInfo: [],
    },
  };
}

function validEntries(): ArchitectCodexEntries {
  return [
    majorCharacter("codex:character:shen", "沈砚", "protagonist"),
    majorCharacter("codex:character:wang", "王长老", "antagonist"),
    majorCharacter("codex:character:li", "李捕头", "ally"),
  ];
}

describe("validateArchitectFoundationV2", () => {
  it("accepts a complete coherent foundation", () => {
    expect(() =>
      validateArchitectFoundationV2({
        storyFrameDocument: storyFrame,
        codexEntries: validEntries(),
      }),
    ).not.toThrow();
  });

  it("rejects duplicate codex ids", () => {
    const entries = validEntries();
    entries.push({ ...entries[0]! });
    expect(() =>
      validateArchitectFoundationV2({
        storyFrameDocument: storyFrame,
        codexEntries: entries,
      }),
    ).toThrow(ArchitectValidationError);
    expect(() =>
      validateArchitectFoundationV2({
        storyFrameDocument: storyFrame,
        codexEntries: entries,
      }),
    ).toThrow(/duplicate codex entry id/);
  });

  it("rejects blank or whitespace-padded codex identity", () => {
    const blankId: ArchitectCodexEntries = [
      ...validEntries(),
      {
        id: "   ",
        kind: "glossary",
        name: "术语",
        data: { fields: { 定义: "空白 id 不可成为稳定标识" } },
      },
    ];
    expect(() =>
      validateArchitectFoundationV2({
        storyFrameDocument: storyFrame,
        codexEntries: blankId,
      }),
    ).toThrow(/id must be stable non-blank canonical text/);

    const paddedName: ArchitectCodexEntries = [
      ...validEntries(),
      {
        id: "codex:glossary:term",
        kind: "glossary",
        name: " 术语 ",
        data: { fields: { 定义: "名称不得依赖隐式 trim" } },
      },
    ];
    expect(() =>
      validateArchitectFoundationV2({
        storyFrameDocument: storyFrame,
        codexEntries: paddedName,
      }),
    ).toThrow(/name must be non-blank canonical text/);
  });

  it("rejects unresolved link targets", () => {
    const entries = validEntries();
    (entries[0] as { links?: { targetId: string; role: string }[] }).links = [
      { targetId: "codex:character:missing", role: "knows" },
    ];
    expect(() =>
      validateArchitectFoundationV2({
        storyFrameDocument: storyFrame,
        codexEntries: entries,
      }),
    ).toThrow(/missing targetId/);
  });

  it("rejects unresolved story_frame protagonist / opponents", () => {
    const badFrame: StoryFrameDocumentV2 = {
      ...storyFrame,
      cards: [
        storyFrame.cards[0]!,
        {
          id: "conflict_stakes",
          coreConflict: "x",
          stakes: "y",
          protagonistEntryId: "codex:character:ghost",
          opponentEntryIds: ["codex:character:wang", "codex:character:missing-opp"],
        },
        storyFrame.cards[2]!,
        storyFrame.cards[3]!,
      ],
    };
    expect(() =>
      validateArchitectFoundationV2({
        storyFrameDocument: badFrame,
        codexEntries: validEntries(),
      }),
    ).toThrow(/protagonistEntryId not found|opponentEntryId not found/);
  });

  it("rejects protagonist ref that is wrong role or non-character kind", () => {
    // role=antagonist used as protagonistEntryId
    const wrongRole: StoryFrameDocumentV2 = {
      ...storyFrame,
      cards: [
        storyFrame.cards[0]!,
        {
          id: "conflict_stakes",
          coreConflict: "x",
          stakes: "y",
          protagonistEntryId: "codex:character:wang",
          opponentEntryIds: ["codex:character:shen", "codex:character:li"],
        },
        storyFrame.cards[2]!,
        storyFrame.cards[3]!,
      ],
    };
    expect(() =>
      validateArchitectFoundationV2({
        storyFrameDocument: wrongRole,
        codexEntries: validEntries(),
      }),
    ).toThrow(/role=protagonist/);

    const withRule: ArchitectCodexEntries = [
      ...validEntries(),
      {
        id: "codex:world_rule:w1",
        kind: "world_rule",
        name: "天道",
        data: {
          ruleType: "general",
          scope: "universal",
          constraints: ["不可逆"],
        },
      },
    ];
    const wrongKind: StoryFrameDocumentV2 = {
      ...storyFrame,
      cards: [
        storyFrame.cards[0]!,
        {
          id: "conflict_stakes",
          coreConflict: "x",
          stakes: "y",
          protagonistEntryId: "codex:character:shen",
          opponentEntryIds: ["codex:character:wang", "codex:world_rule:w1"],
        },
        storyFrame.cards[2]!,
        storyFrame.cards[3]!,
      ],
    };
    expect(() =>
      validateArchitectFoundationV2({
        storyFrameDocument: wrongKind,
        codexEntries: withRule,
      }),
    ).toThrow(/kind=character/);
  });

  it("rejects major cast missing seven-layer depth (and extra hard fields)", () => {
    const shallow: ArchitectCodexEntries = [
      {
        id: "codex:character:shen",
        kind: "character",
        name: "沈砚",
        data: { role: "protagonist", knownInfo: [], unknownInfo: [] },
      },
      majorCharacter("codex:character:wang", "王", "antagonist"),
      majorCharacter("codex:character:li", "李", "ally"),
    ];
    expect(() =>
      validateArchitectFoundationV2({
        storyFrameDocument: storyFrame,
        codexEntries: shallow,
      }),
    ).toThrow(/missing depth layer/);

    // seven layers present but missing extra hard fields
    const noExtras: ArchitectCodexEntries = [
      {
        id: "codex:character:shen",
        kind: "character",
        name: "沈砚",
        data: {
          role: "protagonist",
          motivation: { surface: "面", hidden: "隐" },
          voice: { sentenceLength: "short" },
          weaknesses: ["弱"],
          blindSpots: ["盲"],
          quirkAllowlist: ["咬唇"],
          signatureTics: ["轻叩"],
          growthArc: {
            initialFlaw: "f",
            currentStage: "denial",
            milestoneChapters: [],
          },
          knownInfo: [],
          unknownInfo: [],
        },
      },
      majorCharacter("codex:character:wang", "王", "antagonist"),
      majorCharacter("codex:character:li", "李", "ally"),
    ];
    expect(() =>
      validateArchitectFoundationV2({
        storyFrameDocument: storyFrame,
        codexEntries: noExtras,
      }),
    ).toThrow(/contrastDetail|behavioralConstraints/);
  });

  it("rejects whitespace-only array depth and empty voice arrays", () => {
    const entries = validEntries();
    const protagonist = entries[0]!;
    if (protagonist.kind !== "character") throw new Error("fixture");
    protagonist.data.voice = { catchphrases: [] };
    protagonist.data.weaknesses = ["   "];
    protagonist.data.behavioralConstraints = ["   "];
    expect(() =>
      validateArchitectFoundationV2({
        storyFrameDocument: storyFrame,
        codexEntries: entries,
      }),
    ).toThrow(/voice|weaknesses|behavioralConstraints/);
  });

  it("rejects model-generated author approval even with a reveal schedule", () => {
    const entries: ArchitectCodexEntries = [
      ...validEntries(),
      {
        id: "codex:secret:s1",
        kind: "secret",
        name: "真相",
        data: {
          text: "灭门真凶是…",
          secretKind: "identity",
          status: "hidden",
          authorApproved: true,
          revealSchedule: "第 80 章揭晓",
          clues: [],
        },
      },
    ];
    expect(() =>
      validateArchitectFoundationV2({
        storyFrameDocument: storyFrame,
        codexEntries: entries,
      }),
    ).toThrow(/authorApproved=false|Workshop confirmation/);
  });

  it("roles projection surfaces seven depth layers", () => {
    const entries = validEntries();
    const protagonist = entries[0]!;
    if (protagonist.kind !== "character") throw new Error("fixture");
    protagonist.data.knownInfo = ["王长老在场"];
    protagonist.data.unknownInfo = ["真凶身份"];
    protagonist.data.growthArc!.milestoneChapters = [30, 90];
    const text = projectArchitectRolesFromCodex(entries);
    expect(text).toContain("### 沈砚");
    expect(text).toContain("motivation:");
    expect(text).toContain("voice:");
    expect(text).toContain("weaknesses:");
    expect(text).toContain("blindSpots:");
    expect(text).toContain("quirkAllowlist:");
    expect(text).toContain("signatureTics:");
    expect(text).toContain("growthArc:");
    expect(text).toContain("contrastDetail:");
    expect(text).toContain("behavioralConstraints:");
    expect(text).toContain("milestoneChapters=30,90");
    expect(text).toContain("knownInfo: 王长老在场");
    expect(text).toContain("unknownInfo: 真凶身份");
  });

  it("bookRules projection includes cheat/glossary/secret (not only world_rule)", () => {
    const entries: ArchitectCodexEntries = [
      ...validEntries(),
      {
        id: "codex:world_rule:w1",
        kind: "world_rule",
        name: "天道代价",
        data: {
          ruleType: "cost_rule",
          scope: "universal",
          constraints: ["施法耗血"],
          forbiddenAbilities: ["无代价瞬移"],
          raw: "代价不可豁免",
        },
      },
      {
        id: "codex:cheat:c1",
        kind: "cheat",
        name: "残缺面板",
        data: {
          cheatType: "system",
          maxLevel: 3,
          currentLevel: 1,
          progress: "初启",
          abilities: ["鉴物"],
          usageConstraints: ["每日一次"],
          sideEffects: ["头痛"],
        },
      },
      {
        id: "codex:glossary:g1",
        kind: "glossary",
        name: "灵石",
        data: { fields: { 定义: "货币" } },
      },
      {
        id: "codex:secret:s1",
        kind: "secret",
        name: "灭门真凶",
        data: {
          text: "是王",
          secretKind: "culprit",
          status: "hidden",
          authorApproved: false,
          revealChapter: 80,
          clues: [
            {
              id: "codex:secret-clue:ash",
              text: "残灰",
              plantedChapter: 12,
            },
          ],
        },
      },
    ];
    const text = projectArchitectBookRulesFromCodex(entries);
    expect(text).toContain("## world_rule");
    expect(text).toContain("forbiddenAbilities=无代价瞬移");
    expect(text).toContain("raw=代价不可豁免");
    expect(text).toContain("## cheat");
    expect(text).toContain("残缺面板");
    expect(text).toContain("currentLevel=1");
    expect(text).toContain("progress=初启");
    expect(text).toContain("sideEffects=头痛");
    expect(text).toContain("## glossary");
    expect(text).toContain("灵石");
    expect(text).toContain("## secret");
    expect(text).toContain("authorApproved=false");
    expect(text).toContain("revealChapter=80");
    expect(text).toContain("残灰");
  });

  it("rejects duplicate opponent ids and protagonist included in opponents", () => {
    const dupOpps: StoryFrameDocumentV2 = {
      ...storyFrame,
      cards: [
        storyFrame.cards[0]!,
        {
          id: "conflict_stakes",
          coreConflict: "x",
          stakes: "y",
          protagonistEntryId: "codex:character:shen",
          opponentEntryIds: ["codex:character:wang", "codex:character:wang"],
        },
        storyFrame.cards[2]!,
        storyFrame.cards[3]!,
      ],
    };
    expect(() =>
      validateArchitectFoundationV2({
        storyFrameDocument: dupOpps,
        codexEntries: validEntries(),
      }),
    ).toThrow(/duplicate id/);

    const protagInOpps: StoryFrameDocumentV2 = {
      ...storyFrame,
      cards: [
        storyFrame.cards[0]!,
        {
          id: "conflict_stakes",
          coreConflict: "x",
          stakes: "y",
          protagonistEntryId: "codex:character:shen",
          opponentEntryIds: ["codex:character:shen", "codex:character:wang"],
        },
        storyFrame.cards[2]!,
        storyFrame.cards[3]!,
      ],
    };
    expect(() =>
      validateArchitectFoundationV2({
        storyFrameDocument: protagInOpps,
        codexEntries: validEntries(),
      }),
    ).toThrow(/must not include protagonistEntryId/);
  });
});
