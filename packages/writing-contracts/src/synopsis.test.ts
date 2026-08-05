import { describe, expect, it } from "vitest";
import {
  SYNOPSIS_HARD_MAX_CHARS,
  SYNOPSIS_HARD_MIN_CHARS,
  SYNOPSIS_TARGET_MAX_CHARS,
  SYNOPSIS_TARGET_MIN_CHARS,
  SynopsisStateSchema,
  SynopsisCandidateSetSchema,
  SynopsisCandidateSetReadSchema,
  SynopsisCandidateSetV3Schema,
  SynopsisCandidateV3Schema,
  SynopsisCoverageEntrySchema,
  SynopsisFocusOrderSchema,
  SynopsisOpeningContractStateSchema,
  SynopsisSubmissionSchema,
  SynopsisWorksetBindingSchema,
  SynopsisWorksetItemRefSchema,
  activeSynopsisVersion,
  countSynopsisVisibleCharacters,
  openingContractTasksForChapter,
} from "./synopsis.js";

function validV3CandidateSet() {
  return {
    schemaVersion: 3 as const,
    worksetBinding: {
      compilerVersion: "synopsis-compiler@3.0.0",
      sourceRevisionRefs: ["revision:1", "revision:2"],
      worksetDigest: "sha256:workset",
    },
    candidates: [
      {
        id: "A" as const,
        directionTitle: "雪夜逼近",
        text: "候选甲把雪夜危机推到主角面前。",
        focusOrder: ["title:1", "crisis:1"],
        coverage: {
          titleExplanation: { quote: "雪夜危机", itemRefs: ["title:1"] },
          crisis: { quote: "危机推到主角面前", itemRefs: ["crisis:1"] },
          cheatMechanism: { quote: "主角的旧案簿", itemRefs: ["cheat:1"] },
          hook: { quote: "真相仍未揭开", itemRefs: ["hook:1"] },
        },
      },
      {
        id: "B" as const,
        directionTitle: "失忆追查",
        text: "候选乙从失忆代价切入主角的追查。",
        focusOrder: ["crisis:2", "cheat:2"],
        coverage: {
          titleExplanation: { quote: "追查旧案", itemRefs: ["title:2"] },
          crisis: { quote: "失忆代价", itemRefs: ["crisis:2"] },
          cheatMechanism: { quote: "追查", itemRefs: ["cheat:2"] },
          hook: { quote: "主角仍要选择", itemRefs: ["hook:2"] },
        },
      },
      {
        id: "C" as const,
        directionTitle: "名字先现",
        text: "候选丙把最后一页的名字留成追读悬念。",
        focusOrder: ["hook:3", "title:3"],
        coverage: {
          titleExplanation: { quote: "最后一页", itemRefs: ["title:3"] },
          crisis: { quote: "追读悬念", itemRefs: ["crisis:3"] },
          cheatMechanism: { quote: "旧案簿", itemRefs: ["cheat:3"] },
          hook: { quote: "名字留成追读悬念", itemRefs: ["hook:3"] },
        },
      },
    ],
  };
}

describe("synopsis contracts", () => {
  it("accepts one prose body plus four validation evidence fields", () => {
    const submission = SynopsisSubmissionSchema.parse({
      text: "一段自然简介",
      coverage: {
        titleExplanation: "书名来自主角必须破解的命题",
        crisis: "危机迫使主角立即行动",
        cheatMechanism: "金手指提供能力但不能替主角选择",
        hook: "结尾留下尚未揭晓的核心问题",
      },
    });
    expect(submission.text).toBe("一段自然简介");
  });

  it("models an empty pre-Bible state with activeVersion 0", () => {
    const state = SynopsisStateSchema.parse({
      schemaVersion: 1,
      phase: "pre-bible",
      activeVersion: 0,
      versions: [],
      pendingProposals: [],
    });
    expect(activeSynopsisVersion(state)).toBeUndefined();
  });

  it("rejects an active version that is absent from the linear chain", () => {
    const result = SynopsisStateSchema.safeParse({
      schemaVersion: 1,
      phase: "canonical",
      activeVersion: 2,
      versions: [{
        version: 1,
        text: "第一版",
        source: "author",
        createdAt: "2026-07-29T00:00:00.000Z",
      }],
      pendingProposals: [],
    });
    expect(result.success).toBe(false);
  });

  it("rejects branching or gapped version arrays instead of treating them as a linear history", () => {
    const olderActive = SynopsisStateSchema.safeParse({
      schemaVersion: 1,
      phase: "canonical",
      activeVersion: 1,
      versions: [
        {
          version: 1,
          text: "第一版",
          source: "author",
          createdAt: "2026-07-29T00:00:00.000Z",
        },
        {
          version: 2,
          text: "第二版",
          source: "author",
          createdAt: "2026-07-29T01:00:00.000Z",
          baseVersion: 1,
        },
      ],
      pendingProposals: [],
    });
    const gapped = SynopsisStateSchema.safeParse({
      schemaVersion: 1,
      phase: "canonical",
      activeVersion: 3,
      versions: [
        {
          version: 1,
          text: "第一版",
          source: "author",
          createdAt: "2026-07-29T00:00:00.000Z",
        },
        {
          version: 3,
          text: "跳号版本",
          source: "author",
          createdAt: "2026-07-29T01:00:00.000Z",
          baseVersion: 1,
        },
      ],
      pendingProposals: [],
    });

    expect(olderActive.success).toBe(false);
    expect(gapped.success).toBe(false);
  });

  it("requires three genuinely distinct synopsis presentations", () => {
    const candidate = {
      presentation: "scene" as const,
      text: "一段足够具体而且可直接上架的候选简介文本",
      coverage: {
        titleExplanation: "足够具体",
        crisis: "直接上架",
        cheatMechanism: "候选简介",
        hook: "文本",
      },
    };
    const result = SynopsisCandidateSetSchema.safeParse({
      schemaVersion: 2,
      candidates: [
        { id: "A", ...candidate },
        { id: "B", ...candidate },
        { id: "C", ...candidate },
      ],
    });
    expect(result.success).toBe(false);
  });

  it("accepts V3 workset-bound candidates without a presentation enum", () => {
    const v3 = validV3CandidateSet();
    const result = SynopsisCandidateSetV3Schema.safeParse(v3);
    expect(result.success).toBe(true);
    const read = SynopsisCandidateSetReadSchema.parse(v3);
    expect(read.schemaVersion).toBe(3);
    expect("presentation" in read.candidates[0]!).toBe(false);
  });

  it("keeps the V2 candidate set readable without reinterpreting it as V3", () => {
    const v2 = {
      schemaVersion: 2 as const,
      candidates: [
        {
          id: "A" as const,
          presentation: "scene" as const,
          text: "候选甲",
          coverage: {
            titleExplanation: "书名解释",
            crisis: "核心危机",
            cheatMechanism: "能力机制",
            hook: "追读钩子",
          },
        },
        {
          id: "B" as const,
          presentation: "reaction" as const,
          text: "候选乙",
          coverage: {
            titleExplanation: "书名解释二",
            crisis: "核心危机二",
            cheatMechanism: "能力机制二",
            hook: "追读钩子二",
          },
        },
        {
          id: "C" as const,
          presentation: "progression" as const,
          text: "候选丙",
          coverage: {
            titleExplanation: "书名解释三",
            crisis: "核心危机三",
            cheatMechanism: "能力机制三",
            hook: "追读钩子三",
          },
        },
      ],
    };
    expect(SynopsisCandidateSetSchema.safeParse(v2).success).toBe(true);
    expect(SynopsisCandidateSetV3Schema.safeParse(v2).success).toBe(false);
    const read = SynopsisCandidateSetReadSchema.parse(v2);
    expect(read.schemaVersion).toBe(2);
    if (read.schemaVersion !== 2) return;
    expect(read.candidates[0].presentation).toBe("scene");
  });

  it("rejects V3 candidate IDs that do not match the A/B/C tuple order", () => {
    const invalid = validV3CandidateSet();
    invalid.candidates[1].id = "A";
    expect(SynopsisCandidateSetV3Schema.safeParse(invalid).success).toBe(false);
  });

  it("rejects duplicate V3 candidate prose", () => {
    const invalid = validV3CandidateSet();
    invalid.candidates[1].text = invalid.candidates[0].text;
    expect(SynopsisCandidateSetV3Schema.safeParse(invalid).success).toBe(false);
  });

  it("rejects duplicate V3 focus paths", () => {
    const invalid = validV3CandidateSet();
    invalid.candidates[1].focusOrder = [...invalid.candidates[0].focusOrder];
    expect(SynopsisCandidateSetV3Schema.safeParse(invalid).success).toBe(false);
  });

  it("rejects duplicate V3 direction titles but reads early V3 artifacts without them", () => {
    const duplicate = validV3CandidateSet();
    duplicate.candidates[1].directionTitle = duplicate.candidates[0].directionTitle;
    expect(SynopsisCandidateSetV3Schema.safeParse(duplicate).success).toBe(false);

    const legacy = validV3CandidateSet();
    for (const candidate of legacy.candidates) {
      Reflect.deleteProperty(candidate, "directionTitle");
    }
    expect(SynopsisCandidateSetV3Schema.safeParse(legacy).success).toBe(true);
  });

  it("rejects a V3 focus ref outside the candidate coverage union", () => {
    const invalid = validV3CandidateSet();
    invalid.candidates[2].focusOrder = ["not-covered"];
    expect(SynopsisCandidateSetV3Schema.safeParse(invalid).success).toBe(false);
  });

  it("rejects duplicate source revision refs", () => {
    const duplicateRefs = validV3CandidateSet();
    duplicateRefs.worksetBinding.sourceRevisionRefs = ["revision:1", "revision:1"];
    expect(SynopsisCandidateSetV3Schema.safeParse(duplicateRefs).success).toBe(false);
  });

  it("rejects duplicate refs within one V3 coverage list", () => {
    const duplicateRefs = validV3CandidateSet();
    duplicateRefs.candidates[0].coverage.crisis.itemRefs = ["crisis:1", "crisis:1"];
    expect(SynopsisCandidateSetV3Schema.safeParse(duplicateRefs).success).toBe(false);
  });

  it("rejects duplicate refs within one V3 focusOrder list", () => {
    const duplicateRefs = validV3CandidateSet();
    duplicateRefs.candidates[0].focusOrder = ["title:1", "title:1"];
    expect(SynopsisCandidateSetV3Schema.safeParse(duplicateRefs).success).toBe(false);
  });

  it("does not permit copied source bodies in V3 candidate-set metadata", () => {
    const copiedSource = { ...validV3CandidateSet(), sourceBodies: { "revision:1": "原文" } };
    expect(SynopsisCandidateSetV3Schema.safeParse(copiedSource).success).toBe(false);
  });

  it("counts visible Unicode code points after NFC, line-ending, whitespace, and zero-width normalization", () => {
    expect(countSynopsisVisibleCharacters("中\r\n文\r字\n" + "\u00a0")).toBe(3);
    expect(countSynopsisVisibleCharacters("e\u0301")).toBe(1);
    expect(countSynopsisVisibleCharacters("\u200b\u200c\u200d\u2060\ufeff")).toBe(0);
    expect(countSynopsisVisibleCharacters("\u034F")).toBe(0);
    expect(countSynopsisVisibleCharacters("♥️♥️")).toBe(2);
    expect(countSynopsisVisibleCharacters("\uFE00\uFE0F\u{E0100}\u{E01EF}\u180B\u180C\u180D\u180F")).toBe(0);
    expect(countSynopsisVisibleCharacters("😀🪐")).toBe(2);
  });

  it("rejects a zero-visible Workset item ref", () => {
    expect(SynopsisWorksetItemRefSchema.safeParse("\u200B\uFE0F").success).toBe(false);
  });

  it("rejects a U+034F-only Workset item ref", () => {
    expect(SynopsisWorksetItemRefSchema.safeParse("\u034F").success).toBe(false);
  });

  it("rejects a zero-visible coverage quote", () => {
    expect(SynopsisCoverageEntrySchema.safeParse({
      quote: "\u200B\uFE0F",
      itemRefs: ["item:1"],
    }).success).toBe(false);
  });

  it("rejects a zero-visible coverage item ref", () => {
    expect(SynopsisCoverageEntrySchema.safeParse({
      quote: "可见原句",
      itemRefs: ["\u200B\uFE0F"],
    }).success).toBe(false);
  });

  it("rejects a zero-visible candidate text", () => {
    const candidate = validV3CandidateSet().candidates[0];
    expect(SynopsisCandidateV3Schema.safeParse({
      ...candidate,
      text: "\u200B\uFE0F",
    }).success).toBe(false);
  });

  it("rejects a zero-visible focus-order ref", () => {
    expect(SynopsisFocusOrderSchema.safeParse(["\u200B\uFE0F"]).success).toBe(false);
  });

  it("rejects zero-visible workset binding strings", () => {
    const binding = validV3CandidateSet().worksetBinding;
    expect(SynopsisWorksetBindingSchema.safeParse({
      ...binding,
      compilerVersion: "\u200B\uFE0F",
    }).success).toBe(false);
    expect(SynopsisWorksetBindingSchema.safeParse({
      ...binding,
      worksetDigest: "\u200B\uFE0F",
    }).success).toBe(false);
  });

  it("rejects a zero-visible source revision ref", () => {
    const binding = validV3CandidateSet().worksetBinding;
    expect(SynopsisWorksetBindingSchema.safeParse({
      ...binding,
      sourceRevisionRefs: ["\u200B\uFE0F"],
    }).success).toBe(false);
  });

  it("exports the AI guidance and hard generation boundaries without constraining manual saves", () => {
    expect({
      targetMin: SYNOPSIS_TARGET_MIN_CHARS,
      targetMax: SYNOPSIS_TARGET_MAX_CHARS,
      hardMin: SYNOPSIS_HARD_MIN_CHARS,
      hardMax: SYNOPSIS_HARD_MAX_CHARS,
    }).toEqual({ targetMin: 140, targetMax: 240, hardMin: 80, hardMax: 320 });
    expect(countSynopsisVisibleCharacters("a".repeat(SYNOPSIS_HARD_MIN_CHARS - 1))).toBe(79);
    expect(countSynopsisVisibleCharacters("a".repeat(SYNOPSIS_HARD_MIN_CHARS))).toBe(80);
    expect(countSynopsisVisibleCharacters("a".repeat(SYNOPSIS_HARD_MAX_CHARS))).toBe(320);
    expect(countSynopsisVisibleCharacters("a".repeat(SYNOPSIS_HARD_MAX_CHARS + 1))).toBe(321);
    expect(SynopsisSubmissionSchema.safeParse({
      text: "作者手写",
      coverage: {
        titleExplanation: "书名",
        crisis: "危机",
        cheatMechanism: "能力",
        hook: "悬念",
      },
    }).success).toBe(true);
  });

  it("keeps a force-accepted miss overdue after Architect's N", () => {
    const contract = SynopsisOpeningContractStateSchema.parse({
      schemaVersion: 1,
      architectDraftIndex: 2,
      architectRevision: 3,
      publishedWithSynopsisVersion: 1,
      definition: {
        schemaVersion: 1,
        startChapter: 1,
        endChapter: 3,
        promises: [
          {
            id: "title",
            kind: "title-explanation",
            claim: "解释书名",
            architectureRefs: ["story_frame.theme"],
            proofCriteria: ["正文解释"],
            dueByChapter: 1,
            targetStatus: "introduced",
          },
          {
            id: "crisis",
            kind: "crisis",
            claim: "危机落地",
            architectureRefs: ["story_frame.stakes"],
            proofCriteria: ["危机造成损失"],
            dueByChapter: 2,
            targetStatus: "demonstrated",
          },
          {
            id: "cheat",
            kind: "cheat-mechanism",
            claim: "展示金手指",
            architectureRefs: ["codex_entries.cheat"],
            proofCriteria: ["能力生效"],
            dueByChapter: 2,
            targetStatus: "demonstrated",
          },
          {
            id: "hook",
            kind: "serial-hook",
            claim: "建立追读钩子",
            architectureRefs: ["pending_hooks.H001"],
            proofCriteria: ["留下未解问题"],
            dueByChapter: 3,
            targetStatus: "established",
          },
        ],
      },
      progress: [
        { promiseId: "title", status: "introduced" },
        { promiseId: "crisis", status: "pending" },
        { promiseId: "cheat", status: "pending" },
        { promiseId: "hook", status: "pending" },
      ],
      deviations: [{
        chapter: 3,
        promiseIds: ["hook"],
        reason: "forced-accept",
        createdAt: "2026-07-29T00:00:00.000Z",
      }],
    });

    const tasks = openingContractTasksForChapter(contract, 4);
    expect(tasks.map((task) => task.promiseId)).toEqual([
      "crisis",
      "cheat",
      "hook",
    ]);
    expect(tasks.every((task) => task.overdue)).toBe(true);
  });
});
