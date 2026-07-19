import { describe, expect, it } from "vitest";
import {
  CodexEntrySchema,
  RuntimeStateDeltaSchema,
  type CodexEntry,
} from "@muses/writing-contracts";
import {
  buildReconcilerCodexEmission,
  hashReconcilerEvidenceArtifact,
  hashReconcilerEvidenceSource,
  isReconcilerEvidenceQuoteSpan,
  stripCodexOwnedRuntimeDelta,
  type BuildReconcilerCodexEmissionInput,
  type ReconcilerEvidenceCatalogRecord,
} from "./reconciler-mutation-emitter.js";

const NOW = "2026-07-19T00:00:00.000Z";
const EVIDENCE_SOURCE_HASH = hashReconcilerEvidenceSource("unit-test-prose");

function character(
  id: string,
  name: string,
  options: {
    aliases?: string[];
    version?: number;
    currentLocation?: string;
    currentState?: string;
    growthStage?: string;
    knownInfo?: string[];
  } = {},
): CodexEntry {
  return CodexEntrySchema.parse({
    id,
    kind: "character",
    name,
    version: options.version ?? 1,
    aliases: options.aliases ?? [],
    tags: [],
    status: "active",
    links: [],
    source: "architect",
    legacyKeys: [],
    createdAt: NOW,
    updatedAt: NOW,
    data: {
      role: "protagonist",
      currentLocation: options.currentLocation,
      currentState: options.currentState,
      knownInfo: options.knownInfo ?? [],
      unknownInfo: [],
      ...(options.growthStage
        ? {
            growthArc: {
              initialFlaw: "逃避",
              currentStage: options.growthStage,
              milestoneChapters: [],
            },
          }
        : {}),
    },
  });
}

function hook(id: string, name: string, legacyKeys: string[] = []): CodexEntry {
  return CodexEntrySchema.parse({
    id,
    kind: "hook",
    name,
    version: 2,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "architect",
    legacyKeys,
    createdAt: NOW,
    updatedAt: NOW,
    data: {
      description: name,
      type: "mystery",
      startChapter: 1,
      hookStatus: "planted",
    },
  });
}

function cheat(id: string, name: string, currentLevel: number): CodexEntry {
  return CodexEntrySchema.parse({
    id,
    kind: "cheat",
    name,
    version: 3,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "architect",
    legacyKeys: [],
    createdAt: NOW,
    updatedAt: NOW,
    data: {
      cheatType: "system",
      maxLevel: 5,
      currentLevel,
      abilities: [],
      usageConstraints: [],
    },
  });
}

function catalog(
  candidatePool: Readonly<Record<string, unknown>>,
): ReconcilerEvidenceCatalogRecord[] {
  const records: ReconcilerEvidenceCatalogRecord[] = [];
  for (const [category, rawRows] of Object.entries(candidatePool)) {
    if (!Array.isArray(rawRows)) continue;
    rawRows.forEach((raw, index) => {
      if (typeof raw !== "object" || raw === null) return;
      const quote = (raw as Record<string, unknown>).evidenceQuote;
      if (typeof quote !== "string" || quote.trim().length === 0) return;
      records.push({
        ref: `${category}/${index}`,
        category,
        index,
        quote: quote.trim(),
      });
    });
  }
  return records;
}

function emit(
  rawDrafts: unknown,
  entries: readonly CodexEntry[],
  candidatePool: Readonly<Record<string, unknown>>,
  overrides: Partial<BuildReconcilerCodexEmissionInput> = {},
) {
  const evidenceCatalog = catalog(candidatePool);
  const boundCandidatePool: Record<string, unknown> = {
    chapter: 7,
    evidenceSourceHash: EVIDENCE_SOURCE_HASH,
    ...candidatePool,
  };
  boundCandidatePool.evidenceArtifactHash = hashReconcilerEvidenceArtifact(
    boundCandidatePool,
    evidenceCatalog,
  );
  return buildReconcilerCodexEmission({
    rawDrafts,
    entries,
    candidatePool: boundCandidatePool,
    evidenceCatalog,
    expectedEvidenceSourceHash: EVIDENCE_SOURCE_HASH,
    sourceChapter: 7,
    bookId: "book-1",
    createdAt: NOW,
    generatedBy: { agent: "reconciler", model: "test-model" },
    ...overrides,
  });
}

function updateDraft(
  target: string,
  field: string,
  value: unknown,
  ref: string,
  kind: "character" | "cheat" = "character",
) {
  return {
    action: "update",
    kind,
    target,
    patch: { kind, ops: [{ op: "set", field, value }] },
    evidence: { refs: [ref] },
  };
}

describe("buildReconcilerCodexEmission", () => {
  it("resolves canonical name before aliases and fills host OCC/evidence metadata", () => {
    const aliasOwner = character("char-alias-owner", "林秋", {
      aliases: ["阿秋"],
      growthStage: "退缩",
    });
    const canonicalOwner = character("char-canonical-owner", "阿秋", {
      version: 4,
      growthStage: "观望",
    });
    const candidatePool = {
      characterActions: [
        {
          character: "阿秋",
          currentStage: "主动追查",
          evidenceQuote: "阿秋终于决定主动追查",
        },
      ],
    };
    const result = emit(
      [updateDraft("阿秋", "data.growthArc.currentStage", "主动追查", "characterActions/0")],
      [aliasOwner, canonicalOwner],
      candidatePool,
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.intents).toHaveLength(1);
    expect(result.intents[0]).toMatchObject({
      action: "update",
      id: "char-canonical-owner",
      expectedVersion: 4,
      baseVersion: 4,
      sourceChapter: 7,
      evidence: {
        refs: ["characterActions/0"],
        field: "data.growthArc.currentStage",
        base: "观望",
        proposed: "主动追查",
      },
    });
    expect(result.intents[0]!.evidence.note).toContain("阿秋终于决定主动追查");
  });

  it("resolves a unique alias but diagnoses duplicate aliases without guessing", () => {
    const one = character("one", "林秋", { aliases: ["小林"], currentLocation: "山门" });
    const two = character("two", "林冬", { aliases: ["同名"], currentLocation: "山门" });
    const three = character("three", "林夏", { aliases: ["同名"], currentLocation: "山门" });
    const candidatePool = {
      locationChanges: [
        { character: "小林", to: "藏经楼", evidenceQuote: "小林踏进藏经楼" },
        { character: "同名", to: "后山", evidenceQuote: "同名去了后山" },
      ],
    };
    const result = emit(
      [
        updateDraft("小林", "data.currentLocation", "藏经楼", "locationChanges/0"),
        updateDraft("同名", "data.currentLocation", "后山", "locationChanges/1"),
      ],
      [one, two, three],
      candidatePool,
    );

    expect(result.intents.map((intent) => intent.action === "update" && intent.id)).toEqual(["one"]);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: "ambiguous_target",
        target: "同名",
        candidateIds: ["three", "two"],
      }),
    ]);
  });

  it("rejects forged refs, mismatched targets and unsupported proposed values", () => {
    const entry = character("lin", "林秋", { currentLocation: "山门" });
    const candidatePool = {
      locationChanges: [
        { character: "林秋", to: "北境", evidenceQuote: "林秋抵达北境" },
        { character: "赵四", to: "南境", evidenceQuote: "赵四抵达南境" },
      ],
    };
    const result = emit(
      [
        updateDraft("林秋", "data.currentLocation", "北境", "locationChanges/99"),
        updateDraft("林秋", "data.currentLocation", "南境", "locationChanges/1"),
        updateDraft("林秋", "data.currentLocation", "南境", "locationChanges/0"),
      ],
      [entry],
      candidatePool,
    );

    expect(result.intents).toEqual([]);
    expect(result.diagnostics).toHaveLength(3);
    expect(result.diagnostics.every((item) => item.code === "missing_evidence")).toBe(true);
  });

  it("does not let target identity alone authorize an unrelated field value", () => {
    const entry = character("lin", "林秋", { currentLocation: "山门" });
    const candidatePool = {
      locationChanges: [
        { character: "林秋", to: "山门", evidenceQuote: "林秋站在山门前" },
      ],
    };
    const result = emit(
      [updateDraft("林秋", "data.currentLocation", "皇城", "locationChanges/0")],
      [entry],
      candidatePool,
    );

    expect(result.intents).toEqual([]);
    expect(result.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
  });

  it("requires target and proposed value in one clause and rejects other canonical targets", () => {
    const lin = character("lin", "林秋", { currentLocation: "山门" });
    const zhao = character("zhao", "赵四", { currentLocation: "南巷" });
    const result = emit(
      [updateDraft("林秋", "data.currentLocation", "皇城", "locationChanges/0")],
      [lin, zhao],
      {
        locationChanges: [{
          character: "林秋",
          to: "皇城",
          evidenceQuote: "林秋仍守在山门，赵四却抵达皇城",
        }],
      },
    );

    expect(result.intents).toEqual([]);
    expect(result.diagnostics[0]?.message).toMatch(/another canonical character target/);
  });

  it("rejects negated or observer-owned location evidence", () => {
    const entry = character("lin", "林秋", { currentLocation: "山门" });
    const negated = emit(
      [updateDraft("林秋", "data.currentLocation", "皇城", "locationChanges/0")],
      [entry],
      {
        locationChanges: [{
          character: "林秋",
          to: "皇城",
          evidenceQuote: "林秋并未进入皇城",
        }],
      },
    );
    const observerOwned = emit(
      [updateDraft("林秋", "data.currentLocation", "皇城", "locationChanges/0")],
      [entry],
      {
        locationChanges: [{
          character: "林秋",
          to: "皇城",
          evidenceQuote: "林秋看见陌生人进入皇城",
        }],
      },
    );

    expect(negated.intents).toEqual([]);
    expect(observerOwned.intents).toEqual([]);
    expect(negated.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
    expect(observerOwned.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
  });

  it("rejects direct negation across temporal character and Hook fields", () => {
    const lin = character("lin", "林秋", {
      currentLocation: "山门",
      currentState: "正常",
      growthStage: "观望",
    });
    const thread = hook("hook-1", "借条余烬");
    const cases = [
      emit(
        [updateDraft("林秋", "data.currentLocation", "皇城", "locationChanges/0")],
        [lin],
        { locationChanges: [{ character: "林秋", to: "皇城", evidenceQuote: "林秋不在皇城" }] },
      ),
      emit(
        [updateDraft("林秋", "data.currentState", "受伤", "physicalState/0")],
        [lin],
        { physicalState: [{ character: "林秋", change: "受伤", evidenceQuote: "林秋并不受伤" }] },
      ),
      emit(
        [updateDraft("林秋", "data.knownInfo", ["密道"], "informationFlow/0")],
        [lin],
        { informationFlow: [{ character: "林秋", learned: "密道", evidenceQuote: "林秋不知道密道" }] },
      ),
      emit(
        [{
          action: "update",
          kind: "hook",
          target: "借条余烬",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "progressing" }],
          },
          evidence: { refs: ["plotThreadActivity/0"] },
        }],
        [thread],
        {
          plotThreadActivity: [{
            kind: "advanced",
            hook: "借条余烬",
            progress: "露出朱印",
            evidenceQuote: "借条余烬并不露出朱印",
          }],
        },
      ),
    ];

    for (const result of cases) {
      expect(result.intents).toEqual([]);
      expect(result.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
    }
  });

  it("requires the canonical character to own the asserted action or state", () => {
    const entry = character("lin", "林秋", {
      currentLocation: "山门",
      currentState: "正常",
      growthStage: "观望",
    });
    const cases = [
      emit(
        [updateDraft("林秋", "data.currentLocation", "皇城", "locationChanges/0")],
        [entry],
        { locationChanges: [{ character: "林秋", to: "皇城", evidenceQuote: "林秋的弟弟进入皇城" }] },
      ),
      emit(
        [updateDraft("林秋", "data.currentState", "受伤", "physicalState/0")],
        [entry],
        { physicalState: [{ character: "林秋", change: "受伤", evidenceQuote: "林秋的弟弟受伤" }] },
      ),
      emit(
        [updateDraft("林秋", "data.knownInfo", ["密道"], "informationFlow/0")],
        [entry],
        { informationFlow: [{ character: "林秋", learned: "密道", evidenceQuote: "林秋的弟弟知道密道" }] },
      ),
      emit(
        [updateDraft("林秋", "data.growthArc.currentStage", "追查", "characterActions/0")],
        [entry],
        { characterActions: [{ character: "林秋", currentStage: "追查", evidenceQuote: "林秋的弟弟决定追查" }] },
      ),
      emit(
        [updateDraft("林秋", "data.currentLocation", "皇城", "locationChanges/0")],
        [entry],
        { locationChanges: [{ character: "林秋", to: "皇城", evidenceQuote: "林秋差点进入皇城" }] },
      ),
      emit(
        [updateDraft("林秋", "data.growthArc.currentStage", "追查", "characterActions/0")],
        [entry],
        { characterActions: [{ character: "林秋", currentStage: "追查", evidenceQuote: "林秋假装决定追查" }] },
      ),
    ];

    for (const result of cases) {
      expect(result.intents).toEqual([]);
      expect(result.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
    }
  });

  it("rejects negated unset and archive evidence", () => {
    const entry = character("lin", "林秋", { currentLocation: "山门" });
    const unsetResult = emit(
      [{
        action: "update",
        kind: "character",
        target: "林秋",
        patch: { kind: "character", ops: [{ op: "unset", field: "data.currentLocation" }] },
        evidence: { refs: ["locationChanges/0"] },
      }],
      [entry],
      {
        locationChanges: [{
          character: "林秋",
          currentLocation: null,
          evidenceQuote: "林秋并未失去落脚处",
        }],
      },
    );
    const archiveResult = emit(
      [{
        action: "archive",
        kind: "character",
        target: "林秋",
        evidence: { refs: ["characterActions/0"] },
      }],
      [entry],
      {
        characterActions: [{
          character: "林秋",
          dead: true,
          evidenceQuote: "林秋并未死亡",
        }],
      },
    );

    expect(unsetResult.intents).toEqual([]);
    expect(archiveResult.intents).toEqual([]);
    expect(unsetResult.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
    expect(archiveResult.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
  });

  it("does not attribute another actor's progression to a named Hook or Cheat", () => {
    const system = cheat("cheat-1", "鉴物系统", 3);
    const wrongCheatOwner = emit(
      [updateDraft("鉴物系统", "data.currentLevel", 4, "resourceChanges/0", "cheat")],
      [system],
      {
        resourceChanges: [{
          resource: "鉴物系统",
          currentLevel: 4,
          evidenceQuote: "鉴物系统提示林秋修为升至四级",
        }],
      },
    );
    const wrongHookOwner = emit(
      [{
        action: "update",
        kind: "hook",
        target: "借条余烬",
        patch: {
          kind: "hook",
          ops: [{ op: "set", field: "data.hookStatus", value: "progressing" }],
        },
        evidence: { refs: ["plotThreadActivity/0"] },
      }],
      [hook("hook-1", "借条余烬")],
      {
        plotThreadActivity: [{
          kind: "advanced",
          hook: "借条余烬",
          progress: "露出朱印",
          evidenceQuote: "借条余烬提示林秋露出朱印",
        }],
      },
    );

    expect(wrongCheatOwner.intents).toEqual([]);
    expect(wrongHookOwner.intents).toEqual([]);
    expect(wrongCheatOwner.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
    expect(wrongHookOwner.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
  });

  it("does not treat a one-character alias as a substring identity", () => {
    const entry = character("lin", "阿林", {
      aliases: ["林"],
      currentLocation: "山门",
    });
    const result = emit(
      [updateDraft("林", "data.currentLocation", "皇城", "locationChanges/0")],
      [entry],
      {
        locationChanges: [{
          character: "林",
          to: "皇城",
          evidenceQuote: "林秋抵达皇城",
        }],
      },
    );

    expect(result.intents).toEqual([]);
    expect(result.diagnostics[0]?.message).toMatch(/does not identify target/);
  });

  it("allows a sentence terminator only at the end of an evidence span", () => {
    expect(isReconcilerEvidenceQuoteSpan("林秋抵达北境。")).toBe(true);
    expect(isReconcilerEvidenceQuoteSpan("林秋仍守山门。赵四抵达皇城")).toBe(false);
    expect(isReconcilerEvidenceQuoteSpan("Lin stayed. Zhao arrived")).toBe(false);
    expect(isReconcilerEvidenceQuoteSpan("林秋沉默……赵四离开")).toBe(false);
  });

  it("rejects an evidence catalog replayed against different chapter prose", () => {
    const entry = character("lin", "林秋", { currentLocation: "山门" });
    const candidatePool = {
      locationChanges: [
        { character: "林秋", to: "北境", evidenceQuote: "林秋抵达北境" },
      ],
    };
    const result = emit(
      [updateDraft("林秋", "data.currentLocation", "北境", "locationChanges/0")],
      [entry],
      candidatePool,
      { expectedEvidenceSourceHash: hashReconcilerEvidenceSource("different prose") },
    );

    expect(result.intents).toEqual([]);
    expect(result.diagnostics[0]?.message).toMatch(/current chapter prose/);
  });

  it("rejects candidate/catalog tampering after the host binds the evidence artifact", () => {
    const entry = character("lin", "林秋", { currentLocation: "山门" });
    const candidatePool = {
      locationChanges: [
        { character: "林秋", to: "北境", evidenceQuote: "林秋抵达北境" },
      ],
    };
    const evidenceCatalog = catalog(candidatePool);
    const bound: Record<string, unknown> = {
      chapter: 7,
      evidenceSourceHash: EVIDENCE_SOURCE_HASH,
      ...candidatePool,
    };
    bound.evidenceArtifactHash = hashReconcilerEvidenceArtifact(bound, evidenceCatalog);
    const tampered = {
      ...bound,
      locationChanges: [
        { character: "林秋", to: "南境", evidenceQuote: "林秋抵达北境" },
      ],
    };

    const result = buildReconcilerCodexEmission({
      rawDrafts: [
        updateDraft("林秋", "data.currentLocation", "南境", "locationChanges/0"),
      ],
      entries: [entry],
      candidatePool: tampered,
      evidenceCatalog,
      expectedEvidenceSourceHash: EVIDENCE_SOURCE_HASH,
      sourceChapter: 7,
      bookId: "book-1",
      createdAt: NOW,
    });

    expect(result.intents).toEqual([]);
    expect(result.diagnostics[0]?.message).toMatch(/artifact failed integrity/);
  });

  it("rejects cross-chapter catalogs and does not reuse target identity as proposed evidence", () => {
    const entry = character("lin", "林秋", { currentState: "正常" });
    const candidatePool = {
      physicalState: [
        { character: "林秋", change: "受伤", evidenceQuote: "林秋左肩受伤" },
      ],
    };
    const draft = updateDraft(
      "林秋",
      "data.currentState",
      "林秋",
      "physicalState/0",
    );
    const identityReuse = emit([draft], [entry], candidatePool);
    expect(identityReuse.intents).toEqual([]);
    expect(identityReuse.diagnostics[0]).toMatchObject({ code: "missing_evidence" });

    const crossChapter = emit(
      [updateDraft("林秋", "data.currentState", "受伤", "physicalState/0")],
      [entry],
      { chapter: 6, ...candidatePool },
    );
    expect(crossChapter.intents).toEqual([]);
    expect(crossChapter.diagnostics[0]?.message).toMatch(/source chapter/);
  });

  it("previews deep character and cheat patches against complete canonical schemas", () => {
    const noGrowth = character("no-growth", "无弧线");
    const system = cheat("cheat-1", "鉴物系统", 3);
    const candidatePool = {
      characterActions: [
        { character: "无弧线", currentStage: "觉醒", evidenceQuote: "无弧线终于觉醒" },
      ],
      resourceChanges: [
        { resource: "鉴物系统", currentLevel: 2, evidenceQuote: "鉴物系统回落至二级" },
        { resource: "鉴物系统", currentLevel: 6, evidenceQuote: "鉴物系统升至六级" },
      ],
    };
    const result = emit(
      [
        updateDraft("无弧线", "data.growthArc.currentStage", "觉醒", "characterActions/0"),
        updateDraft("鉴物系统", "data.currentLevel", 2, "resourceChanges/0", "cheat"),
        updateDraft("鉴物系统", "data.currentLevel", 6, "resourceChanges/1", "cheat"),
      ],
      [noGrowth, system],
      candidatePool,
    );

    expect(result.intents).toHaveLength(1);
    expect(result.intents[0]).toMatchObject({
      action: "update",
      id: "cheat-1",
      patch: { kind: "cheat", ops: [{ field: "data.currentLevel", value: 2 }] },
    });
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "invalid_candidate", target: "无弧线" }),
        expect.objectContaining({ code: "invalid_candidate", target: "鉴物系统" }),
      ]),
    );
  });

  it("coalesces same-value evidence and rejects competing values on one entry/path", () => {
    const entry = character("lin", "林秋", { growthStage: "观望" });
    const candidatePool = {
      characterActions: [
        { character: "林秋", currentStage: "追查", evidenceQuote: "林秋决定追查" },
        { character: "林秋", currentStage: "追查", evidenceQuote: "林秋再次确认要追查" },
        { character: "林秋", currentStage: "逃亡", evidenceQuote: "林秋决定逃亡" },
      ],
    };
    const same = emit(
      [
        updateDraft("林秋", "data.growthArc.currentStage", "追查", "characterActions/0"),
        updateDraft("林秋", "data.growthArc.currentStage", "追查", "characterActions/1"),
      ],
      [entry],
      candidatePool,
    );
    expect(same.intents).toHaveLength(1);
    expect(same.intents[0]!.evidence.refs).toEqual(["characterActions/0", "characterActions/1"]);

    const conflict = emit(
      [
        updateDraft("林秋", "data.growthArc.currentStage", "追查", "characterActions/0"),
        updateDraft("林秋", "data.growthArc.currentStage", "逃亡", "characterActions/2"),
      ],
      [entry],
      candidatePool,
    );
    expect(conflict.intents).toEqual([]);
    expect(conflict.diagnostics).toEqual([
      expect.objectContaining({
        code: "conflicting_candidate",
        field: "data.growthArc.currentStage",
      }),
    ]);
  });

  it("validates appendUnique against only the appended value and merges distinct appends", () => {
    const entry = character("lin", "林秋", { knownInfo: ["旧案存在"] });
    const candidatePool = {
      informationFlow: [
        { character: "林秋", learned: "师兄持有钥匙", evidenceQuote: "林秋得知师兄持有钥匙" },
        { character: "林秋", learned: "禁地今晚开启", evidenceQuote: "林秋又得知禁地今晚开启" },
      ],
    };
    const result = emit(
      [
        {
          action: "update",
          kind: "character",
          target: "林秋",
          patch: {
            kind: "character",
            ops: [{ op: "appendUnique", field: "data.knownInfo", value: "师兄持有钥匙" }],
          },
          evidence: { refs: ["informationFlow/0"] },
        },
        {
          action: "update",
          kind: "character",
          target: "林秋",
          patch: {
            kind: "character",
            ops: [{ op: "appendUnique", field: "data.knownInfo", value: "禁地今晚开启" }],
          },
          evidence: { refs: ["informationFlow/1"] },
        },
      ],
      [entry],
      candidatePool,
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.intents).toHaveLength(1);
    expect(result.intents[0]).toMatchObject({
      action: "update",
      patch: {
        kind: "character",
        ops: [
          { op: "appendUnique", value: "师兄持有钥匙" },
          { op: "appendUnique", value: "禁地今晚开启" },
        ],
      },
      evidence: { proposed: ["旧案存在", "师兄持有钥匙", "禁地今晚开启"] },
    });
  });

  it("accepts information-flow evidence that names both canonical speaker and learner", () => {
    const lin = character("lin", "林秋", { knownInfo: [] });
    const senior = character("senior", "师兄");
    const result = emit(
      [{
        action: "update",
        kind: "character",
        target: "林秋",
        patch: {
          kind: "character",
          ops: [{
            op: "appendUnique",
            field: "data.knownInfo",
            value: "昨夜有人翻过父亲的案卷",
          }],
        },
        evidence: { refs: ["informationFlow/0"] },
      }],
      [lin, senior],
      {
        informationFlow: [{
          character: "林秋",
          learned: "昨夜有人翻过父亲的案卷",
          source: "师兄",
          evidenceQuote: "师兄对林秋说昨夜有人翻过父亲的案卷",
        }],
      },
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.intents).toHaveLength(1);
  });

  it("maps standard Hook events through legacyKeys to deterministic typed updates", () => {
    const entry = hook("codex:hook:truth", "借条余烬", ["hooks/H007"]);
    const candidatePool = {
      plotThreadActivity: [
        {
          kind: "advanced",
          hookId: "H007",
          progress: "露出半枚朱印",
          evidenceQuote: "借条余烬中露出半枚朱印",
        },
      ],
    };
    const result = emit(
      [
        {
          action: "update",
          kind: "hook",
          target: "借条余烬",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "progressing" }],
          },
          evidence: { refs: ["plotThreadActivity/0"] },
        },
        {
          action: "update",
          kind: "hook",
          target: "借条余烬",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.lastAdvancedChapter", value: 7 }],
          },
          evidence: { refs: ["plotThreadActivity/0"] },
        },
      ],
      [entry],
      candidatePool,
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.intents).toHaveLength(2);
    expect(result.intents).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: entry.id,
        patch: expect.objectContaining({
          ops: [expect.objectContaining({ field: "data.hookStatus", value: "progressing" })],
        }),
      }),
      expect.objectContaining({
        id: entry.id,
        patch: expect.objectContaining({
          ops: [expect.objectContaining({ field: "data.lastAdvancedChapter", value: 7 })],
        }),
      }),
    ]));
  });

  it("puts new character and hook creates only in pending draft proposals", () => {
    const candidatePool = {
      characterActions: [
        { character: "新客", role: "minor", action: "登场", evidenceQuote: "新客推门而入" },
      ],
      plotThreadActivity: [
        {
          kind: "new",
          description: "禁地异响",
          type: "mystery",
          evidenceQuote: "禁地异响震动石门",
        },
      ],
    };
    const result = emit(
      [
        {
          action: "create",
          entry: { kind: "character", name: "新客", data: { role: "minor" } },
          evidence: { refs: ["characterActions/0"] },
        },
        {
          action: "create",
          entry: {
            kind: "hook",
            name: "禁地异响",
            data: { description: "禁地异响", type: "mystery" },
          },
          evidence: { refs: ["plotThreadActivity/0"] },
        },
      ],
      [],
      candidatePool,
    );

    expect(result.intents).toEqual([]);
    expect(result.draftProposals).toHaveLength(2);
    for (const proposal of result.draftProposals) {
      expect(proposal.status).toBe("pending");
      expect(proposal.intents).toHaveLength(1);
      const intent = proposal.intents[0]!;
      expect(intent.action).toBe("create");
      if (intent.action === "create") {
        expect(intent.entry).toMatchObject({
          status: "draft",
          source: "reconciler",
          sourceChapter: 7,
        });
      }
    }
  });

  it("never turns an existing or ambiguous name into a create", () => {
    const candidatePool = {
      characterActions: [
        { character: "旧名", action: "再次登场", evidenceQuote: "旧名再次登场" },
        { character: "重名", action: "登场", evidenceQuote: "重名登场" },
      ],
    };
    const result = emit(
      [
        {
          action: "create",
          entry: { kind: "character", name: "旧名", data: {} },
          evidence: { refs: ["characterActions/0"] },
        },
        {
          action: "create",
          entry: { kind: "character", name: "重名", data: {} },
          evidence: { refs: ["characterActions/1"] },
        },
      ],
      [
        character("old", "旧名"),
        character("a", "甲", { aliases: ["重名"] }),
        character("b", "乙", { aliases: ["重名"] }),
      ],
      candidatePool,
    );

    expect(result.draftProposals).toEqual([]);
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "unsupported_change", candidateIds: ["old"] }),
        expect.objectContaining({ code: "ambiguous_target", candidateIds: ["a", "b"] }),
      ]),
    );
  });

  it("rejects a new entity whose proposed alias already belongs to canonical Codex", () => {
    const candidatePool = {
      characterActions: [
        {
          character: "新客",
          aliases: ["旧名"],
          action: "登场",
          evidenceQuote: "新客自称旧名",
        },
      ],
    };
    const result = emit(
      [
        {
          action: "create",
          entry: {
            kind: "character",
            name: "新客",
            aliases: ["旧名"],
            data: {},
          },
          evidence: { refs: ["characterActions/0"] },
        },
      ],
      [character("old", "旧名")],
      candidatePool,
    );

    expect(result.draftProposals).toEqual([]);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: "unsupported_change",
        candidateIds: ["old"],
      }),
    ]);
  });

  it("rejects name-versus-alias claims shared by two new entities", () => {
    const candidatePool = {
      characterActions: [
        { character: "甲客", aliases: ["同名"], action: "登场", evidenceQuote: "甲客自称同名" },
        { character: "同名", action: "登场", evidenceQuote: "另一个同名也登场" },
      ],
    };
    const result = emit(
      [
        {
          action: "create",
          entry: { kind: "character", name: "甲客", aliases: ["同名"], data: {} },
          evidence: { refs: ["characterActions/0"] },
        },
        {
          action: "create",
          entry: { kind: "character", name: "同名", data: {} },
          evidence: { refs: ["characterActions/1"] },
        },
      ],
      [],
      candidatePool,
    );

    expect(result.draftProposals).toEqual([]);
    expect(result.diagnostics).toHaveLength(2);
    expect(result.diagnostics.every((item) => item.code === "conflicting_candidate")).toBe(true);
  });

  it("accepts explicit archive evidence but not unrelated action evidence", () => {
    const entry = character("lin", "林秋");
    const candidatePool = {
      characterActions: [
        { character: "林秋", status: "departed", evidenceQuote: "林秋永久离开山门" },
        { character: "林秋", action: "喝茶", evidenceQuote: "林秋喝了一口茶" },
      ],
    };
    const result = emit(
      [
        {
          action: "archive",
          kind: "character",
          target: "林秋",
          evidence: { refs: ["characterActions/0"] },
        },
        {
          action: "archive",
          kind: "character",
          target: "林秋",
          evidence: { refs: ["characterActions/1"] },
        },
      ],
      [entry],
      candidatePool,
    );
    expect(result.intents).toHaveLength(1);
    expect(result.intents[0]).toMatchObject({ action: "archive", id: "lin" });
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: "missing_evidence", target: "林秋" }),
    ]);
  });

  it("never archives a Hook merely because its event is resolved", () => {
    const entry = hook("hook-1", "腰牌谜团", ["hooks/H003"]);
    const candidatePool = {
      plotThreadActivity: [
        {
          kind: "resolved",
          hookId: "H003",
          resolution: "腰牌被摘下",
          evidenceQuote: "腰牌谜团中，他解下腰牌，扔回案上",
        },
      ],
    };
    const result = emit(
      [{
        action: "archive",
        kind: "hook",
        target: "腰牌谜团",
        evidence: { refs: ["plotThreadActivity/0"] },
      }],
      [entry],
      candidatePool,
    );
    expect(result.intents).toEqual([]);
    expect(result.diagnostics[0]?.message).toMatch(/hookStatus/);
  });

  describe("official extractor regression quotes", () => {
    it("emits character physicalState intent for 左肩旧伤猛地裂开", () => {
      const entry = character("lin", "林秋", { currentState: "正常" });
      const result = emit(
        [updateDraft("林秋", "data.currentState", "左肩旧伤猛地裂开", "physicalState/0")],
        [entry],
        {
          physicalState: [{
            character: "林秋",
            change: "左肩旧伤猛地裂开",
            evidenceQuote: "林秋的左肩旧伤猛地裂开",
          }],
        },
      );

      expect(result.diagnostics).toEqual([]);
      expect(result.intents).toHaveLength(1);
      expect(result.intents[0]).toMatchObject({
        action: "update",
        id: "lin",
        patch: {
          kind: "character",
          ops: [{ op: "set", field: "data.currentState", value: "左肩旧伤猛地裂开" }],
        },
      });
    });

    it("emits Hook advance intents for 灰烬里还压着半枚朱印", () => {
      const entry = hook("codex:hook:truth", "借条余烬", ["hooks/H007"]);
      const result = emit(
        [
          {
            action: "update",
            kind: "hook",
            target: "借条余烬",
            patch: {
              kind: "hook",
              ops: [{ op: "set", field: "data.hookStatus", value: "progressing" }],
            },
            evidence: { refs: ["plotThreadActivity/0"] },
          },
          {
            action: "update",
            kind: "hook",
            target: "借条余烬",
            patch: {
              kind: "hook",
              ops: [{ op: "set", field: "data.lastAdvancedChapter", value: 7 }],
            },
            evidence: { refs: ["plotThreadActivity/0"] },
          },
        ],
        [entry],
        {
          plotThreadActivity: [{
            kind: "advanced",
            hookId: "H007",
            progress: "灰烬里还压着半枚朱印",
            evidenceQuote: "借条余烬的灰烬里还压着半枚朱印",
          }],
        },
      );

      expect(result.diagnostics).toEqual([]);
      expect(result.intents).toHaveLength(2);
      expect(result.intents).toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: entry.id,
          patch: expect.objectContaining({
            ops: [expect.objectContaining({ field: "data.hookStatus", value: "progressing" })],
          }),
        }),
        expect.objectContaining({
          id: entry.id,
          patch: expect.objectContaining({
            ops: [expect.objectContaining({ field: "data.lastAdvancedChapter", value: 7 })],
          }),
        }),
      ]));
    });

    it("emits Hook resolve update (not archive) for 以…告终 wording", () => {
      const entry = hook("hook-1", "腰牌谜团", ["hooks/H003"]);
      const result = emit(
        [{
          action: "update",
          kind: "hook",
          target: "腰牌谜团",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "resolved" }],
          },
          evidence: { refs: ["plotThreadActivity/0"] },
        }],
        [entry],
        {
          plotThreadActivity: [{
            kind: "resolved",
            hookId: "H003",
            resolution: "解下腰牌扔回案上",
            evidenceQuote: "腰牌谜团以解下腰牌扔回案上告终",
          }],
        },
      );

      expect(result.diagnostics).toEqual([]);
      expect(result.intents).toHaveLength(1);
      expect(result.intents[0]).toMatchObject({
        action: "update",
        id: entry.id,
        patch: {
          kind: "hook",
          ops: [{ op: "set", field: "data.hookStatus", value: "resolved" }],
        },
      });
    });

    it("emits cheat currentLevel intents for 升至/从…升至/升到了 wording", () => {
      const system = cheat("cheat-1", "鉴物系统", 3);
      const quotes = [
        "鉴物系统的等级升至四级",
        "鉴物系统从三级升至四级",
        "鉴物系统升到了四级",
        "鉴物系统升至第四级",
        "鉴物系统提升到了四级",
        "鉴物系统由三级升至四级",
        "鉴物系统晋升至四级",
      ] as const;
      for (const evidenceQuote of quotes) {
        const result = emit(
          [updateDraft("鉴物系统", "data.currentLevel", 4, "resourceChanges/0", "cheat")],
          [system],
          {
            resourceChanges: [{
              resource: "鉴物系统",
              currentLevel: 4,
              evidenceQuote,
            }],
          },
        );
        expect(result.diagnostics).toEqual([]);
        expect(result.intents).toEqual([
          expect.objectContaining({
            action: "update",
            id: "cheat-1",
            patch: {
              kind: "cheat",
              ops: [{ op: "set", field: "data.currentLevel", value: 4 }],
            },
          }),
        ]);
      }
    });

    it("rejects Hook mere mention 借条余烬仍在桌上 as missing_evidence", () => {
      const entry = hook("codex:hook:truth", "借条余烬", ["hooks/H007"]);
      const result = emit(
        [
          {
            action: "update",
            kind: "hook",
            target: "借条余烬",
            patch: {
              kind: "hook",
              ops: [{ op: "set", field: "data.hookStatus", value: "progressing" }],
            },
            evidence: { refs: ["plotThreadActivity/0"] },
          },
          {
            action: "update",
            kind: "hook",
            target: "借条余烬",
            patch: {
              kind: "hook",
              ops: [{ op: "set", field: "data.lastAdvancedChapter", value: 7 }],
            },
            evidence: { refs: ["plotThreadActivity/0"] },
          },
        ],
        [entry],
        {
          plotThreadActivity: [{
            kind: "advanced",
            hookId: "H007",
            progress: "借条余烬",
            evidenceQuote: "借条余烬仍在桌上",
          }],
        },
      );

      expect(result.intents).toEqual([]);
      expect(result.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "missing_evidence" }),
        ]),
      );
      expect(result.diagnostics).toHaveLength(2);
    });

    it("rejects location quotes that are outside / conditional / rumor / plan", () => {
      const entry = character("lin", "林秋", { currentLocation: "山门" });
      const quotes = [
        "林秋在皇城外",
        "若林秋进入皇城",
        "传言林秋进入皇城",
        "林秋进入皇城只是谣言",
        "林秋进入皇城的计划被否决",
      ] as const;

      for (const evidenceQuote of quotes) {
        const result = emit(
          [updateDraft("林秋", "data.currentLocation", "皇城", "locationChanges/0")],
          [entry],
          {
            locationChanges: [{
              character: "林秋",
              to: "皇城",
              evidenceQuote,
            }],
          },
        );
        expect(result.intents).toEqual([]);
        expect(result.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
      }
    });

    it("rejects reviewer counterexamples as missing_evidence", () => {
      const lin = character("lin", "林秋", { currentLocation: "山门" });
      const thread = hook("codex:hook:truth", "借条余烬", ["hooks/H007"]);
      const system = cheat("cheat-1", "鉴物系统", 3);

      const locationResult = (evidenceQuote: string) => emit(
        [updateDraft("林秋", "data.currentLocation", "皇城", "locationChanges/0")],
        [lin],
        {
          locationChanges: [{
            character: "林秋",
            to: "皇城",
            evidenceQuote,
          }],
        },
      );

      for (const evidenceQuote of [
        "林秋进入皇城了吗？",
        "只要林秋进入皇城",
        "有人说林秋进入皇城",
        "林秋进入皇城纯属误传",
        "林秋在皇城门外",
      ] as const) {
        const result = locationResult(evidenceQuote);
        expect(result.intents).toEqual([]);
        expect(result.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
      }

      const hookQuestion = emit(
        [{
          action: "update",
          kind: "hook",
          target: "借条余烬",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "progressing" }],
          },
          evidence: { refs: ["plotThreadActivity/0"] },
        }],
        [thread],
        {
          plotThreadActivity: [{
            kind: "advanced",
            hookId: "H007",
            progress: "露出朱印",
            evidenceQuote: "借条余烬中露出朱印了吗？",
          }],
        },
      );
      expect(hookQuestion.intents).toEqual([]);
      expect(hookQuestion.diagnostics[0]).toMatchObject({ code: "missing_evidence" });

      const cheatQuestion = emit(
        [updateDraft("鉴物系统", "data.currentLevel", 4, "resourceChanges/0", "cheat")],
        [system],
        {
          resourceChanges: [{
            resource: "鉴物系统",
            currentLevel: 4,
            evidenceQuote: "鉴物系统升至四级了吗？",
          }],
        },
      );
      expect(cheatQuestion.intents).toEqual([]);
      expect(cheatQuestion.diagnostics[0]).toMatchObject({ code: "missing_evidence" });

      const archiveQuestion = emit(
        [{
          action: "archive",
          kind: "character",
          target: "林秋",
          evidence: { refs: ["characterActions/0"] },
        }],
        [lin],
        {
          characterActions: [{
            character: "林秋",
            status: "dead",
            evidenceQuote: "林秋死亡了吗？",
          }],
        },
      );
      expect(archiveQuestion.intents).toEqual([]);
      expect(archiveQuestion.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
    });

    it("rejects unified suffix / static-mention reviewer counterexamples", () => {
      const lin = character("lin", "林秋", {
        currentLocation: "山门",
        currentState: "正常",
        growthStage: "观望",
      });
      const waist = hook("hook-1", "腰牌谜团", ["hooks/H003"]);
      const ash = hook("codex:hook:truth", "借条余烬", ["hooks/H007"]);
      const system = cheat("cheat-1", "鉴物系统", 3);

      for (const evidenceQuote of [
        "林秋进入皇城前被守卫拦下",
        "听说林秋进入皇城",
        "待林秋进入皇城",
        "林秋进入皇城的申请被驳回",
      ] as const) {
        const result = emit(
          [updateDraft("林秋", "data.currentLocation", "皇城", "locationChanges/0")],
          [lin],
          {
            locationChanges: [{
              character: "林秋",
              to: "皇城",
              evidenceQuote,
            }],
          },
        );
        expect(result.intents).toEqual([]);
        expect(result.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
      }

      const hookResolveSuffix = emit(
        [{
          action: "update",
          kind: "hook",
          target: "腰牌谜团",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "resolved" }],
          },
          evidence: { refs: ["plotThreadActivity/0"] },
        }],
        [waist],
        {
          plotThreadActivity: [{
            kind: "resolved",
            hookId: "H003",
            resolution: "解下腰牌扔回案上",
            evidenceQuote: "腰牌谜团以解下腰牌扔回案上告终前出现变故",
          }],
        },
      );
      expect(hookResolveSuffix.intents).toEqual([]);
      expect(hookResolveSuffix.diagnostics[0]).toMatchObject({ code: "missing_evidence" });

      const physicalSuffix = emit(
        [updateDraft("林秋", "data.currentState", "左肩旧伤猛地裂开", "physicalState/0")],
        [lin],
        {
          physicalState: [{
            character: "林秋",
            change: "左肩旧伤猛地裂开",
            evidenceQuote: "林秋的左肩旧伤猛地裂开前及时服药",
          }],
        },
      );
      expect(physicalSuffix.intents).toEqual([]);
      expect(physicalSuffix.diagnostics[0]).toMatchObject({ code: "missing_evidence" });

      const staticMention = emit(
        [
          {
            action: "update",
            kind: "hook",
            target: "借条余烬",
            patch: {
              kind: "hook",
              ops: [{ op: "set", field: "data.hookStatus", value: "progressing" }],
            },
            evidence: { refs: ["plotThreadActivity/0"] },
          },
          {
            action: "update",
            kind: "hook",
            target: "借条余烬",
            patch: {
              kind: "hook",
              ops: [{ op: "set", field: "data.lastAdvancedChapter", value: 7 }],
            },
            evidence: { refs: ["plotThreadActivity/0"] },
          },
        ],
        [ash],
        {
          plotThreadActivity: [{
            kind: "advanced",
            hookId: "H007",
            progress: "仍在桌上",
            evidenceQuote: "借条余烬仍在桌上",
          }],
        },
      );
      expect(staticMention.intents).toEqual([]);
      expect(staticMention.diagnostics).toHaveLength(2);
      expect(staticMention.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "missing_evidence" }),
        ]),
      );

      const cheatFailed = emit(
        [updateDraft("鉴物系统", "data.currentLevel", 4, "resourceChanges/0", "cheat")],
        [system],
        {
          resourceChanges: [{
            resource: "鉴物系统",
            currentLevel: 4,
            evidenceQuote: "鉴物系统升至四级失败",
          }],
        },
      );
      expect(cheatFailed.intents).toEqual([]);
      expect(cheatFailed.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
    });

    it("rejects closed-assertion / positive Hook guard reviewer counterexamples", () => {
      const lin = character("lin", "林秋", { currentLocation: "山门" });
      const waist = hook("hook-1", "腰牌谜团", ["hooks/H003"]);
      const ash = hook("codex:hook:truth", "借条余烬", ["hooks/H007"]);
      const system = cheat("cheat-1", "鉴物系统", 3);

      for (const evidenceQuote of [
        "林秋进入皇城在即",
        "距离林秋进入皇城只剩一步",
        "林秋进入皇城的行动最终失败",
        "据称林秋进入皇城",
        "林秋在皇城门前",
      ] as const) {
        const result = emit(
          [updateDraft("林秋", "data.currentLocation", "皇城", "locationChanges/0")],
          [lin],
          {
            locationChanges: [{
              character: "林秋",
              to: "皇城",
              evidenceQuote,
            }],
          },
        );
        expect(result.intents).toEqual([]);
        expect(result.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
      }

      for (const evidenceQuote of [
        "鉴物系统升至四级在即",
        "鉴物系统升至四级最终失败",
      ] as const) {
        const result = emit(
          [updateDraft("鉴物系统", "data.currentLevel", 4, "resourceChanges/0", "cheat")],
          [system],
          {
            resourceChanges: [{
              resource: "鉴物系统",
              currentLevel: 4,
              evidenceQuote,
            }],
          },
        );
        expect(result.intents).toEqual([]);
        expect(result.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
      }

      const hookResolveImminent = emit(
        [{
          action: "update",
          kind: "hook",
          target: "腰牌谜团",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "resolved" }],
          },
          evidence: { refs: ["plotThreadActivity/0"] },
        }],
        [waist],
        {
          plotThreadActivity: [{
            kind: "resolved",
            hookId: "H003",
            resolution: "解下腰牌扔回案上",
            evidenceQuote: "腰牌谜团以解下腰牌扔回案上告终在即",
          }],
        },
      );
      expect(hookResolveImminent.intents).toEqual([]);
      expect(hookResolveImminent.diagnostics[0]).toMatchObject({ code: "missing_evidence" });

      for (const progress of [
        "保持原状",
        "原封不动地放在桌上",
        "毫无变化",
      ] as const) {
        const result = emit(
          [
            {
              action: "update",
              kind: "hook",
              target: "借条余烬",
              patch: {
                kind: "hook",
                ops: [{ op: "set", field: "data.hookStatus", value: "progressing" }],
              },
              evidence: { refs: ["plotThreadActivity/0"] },
            },
            {
              action: "update",
              kind: "hook",
              target: "借条余烬",
              patch: {
                kind: "hook",
                ops: [{ op: "set", field: "data.lastAdvancedChapter", value: 7 }],
              },
              evidence: { refs: ["plotThreadActivity/0"] },
            },
          ],
          [ash],
          {
            plotThreadActivity: [{
              kind: "advanced",
              hookId: "H007",
              progress,
              evidenceQuote: `借条余烬${progress}`,
            }],
          },
        );
        expect(result.intents).toEqual([]);
        expect(result.diagnostics).toHaveLength(2);
        expect(result.diagnostics).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ code: "missing_evidence" }),
          ]),
        );
      }
    });

    it("anchors assertions to the leading target and rejects qualifiers hidden inside values", () => {
      const lin = character("lin", "林秋", {
        currentLocation: "山门",
        currentState: "正常",
      });
      const waist = hook("hook-1", "腰牌谜团", ["hooks/H003"]);
      const ash = hook("codex:hook:truth", "借条余烬", ["hooks/H007"]);

      const hiddenLocationFailure = emit(
        [updateDraft(
          "林秋",
          "data.currentLocation",
          "皇城的行动最终失败",
          "locationChanges/0",
        )],
        [lin],
        {
          locationChanges: [{
            character: "林秋",
            to: "皇城的行动最终失败",
            evidenceQuote: "林秋进入皇城的行动最终失败",
          }],
        },
      );
      expect(hiddenLocationFailure.intents).toEqual([]);
      expect(hiddenLocationFailure.diagnostics[0]).toMatchObject({ code: "missing_evidence" });

      const hiddenStateBefore = emit(
        [updateDraft(
          "林秋",
          "data.currentState",
          "左肩旧伤猛地裂开前",
          "physicalState/0",
        )],
        [lin],
        {
          physicalState: [{
            character: "林秋",
            change: "左肩旧伤猛地裂开前",
            evidenceQuote: "林秋的左肩旧伤猛地裂开前",
          }],
        },
      );
      expect(hiddenStateBefore.intents).toEqual([]);
      expect(hiddenStateBefore.diagnostics[0]).toMatchObject({ code: "missing_evidence" });

      const imaginedLocation = emit(
        [updateDraft("林秋", "data.currentLocation", "皇城", "locationChanges/0")],
        [lin],
        {
          locationChanges: [{
            character: "林秋",
            to: "皇城",
            evidenceQuote: "林秋梦见林秋进入皇城",
          }],
        },
      );
      expect(imaginedLocation.intents).toEqual([]);
      expect(imaginedLocation.diagnostics[0]).toMatchObject({ code: "missing_evidence" });

      const hiddenResolveImminent = emit(
        [{
          action: "update",
          kind: "hook",
          target: "腰牌谜团",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "resolved" }],
          },
          evidence: { refs: ["plotThreadActivity/0"] },
        }],
        [waist],
        {
          plotThreadActivity: [{
            kind: "resolved",
            hookId: "H003",
            resolution: "解下腰牌扔回案上告终在即",
            evidenceQuote: "腰牌谜团以解下腰牌扔回案上告终在即",
          }],
        },
      );
      expect(hiddenResolveImminent.intents).toEqual([]);
      expect(hiddenResolveImminent.diagnostics[0]).toMatchObject({ code: "missing_evidence" });

      for (const progress of ["全无变化", "零变化"] as const) {
        const staticHook = emit(
          [{
            action: "update",
            kind: "hook",
            target: "借条余烬",
            patch: {
              kind: "hook",
              ops: [{ op: "set", field: "data.hookStatus", value: "progressing" }],
            },
            evidence: { refs: ["plotThreadActivity/0"] },
          }],
          [ash],
          {
            plotThreadActivity: [{
              kind: "advanced",
              hookId: "H007",
              progress,
              evidenceQuote: `借条余烬${progress}`,
            }],
          },
        );
        expect(staticHook.intents).toEqual([]);
        expect(staticHook.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
      }
    });

    it("accepts direct Hook progress phrased as a new item appearing", () => {
      const ash = hook("codex:hook:truth", "借条余烬", ["hooks/H007"]);
      for (const progress of [
        "多了一枚朱印",
        "浮出半枚朱印",
        "冒出半枚朱印",
      ] as const) {
        const result = emit(
          [{
            action: "update",
            kind: "hook",
            target: "借条余烬",
            patch: {
              kind: "hook",
              ops: [{ op: "set", field: "data.hookStatus", value: "progressing" }],
            },
            evidence: { refs: ["plotThreadActivity/0"] },
          }],
          [ash],
          {
            plotThreadActivity: [{
              kind: "advanced",
              hookId: "H007",
              progress,
              evidenceQuote: `借条余烬中${progress}`,
            }],
          },
        );
        expect(result.diagnostics, progress).toEqual([]);
        expect(result.intents, progress).toHaveLength(1);
      }
    });

    it("rejects later reversals and counter-assertions for closed, unset, and archive writes", () => {
      const lin = character("lin", "林秋", {
        currentLocation: "山门",
        currentState: "正常",
      });
      const waist = hook("hook-1", "腰牌谜团", ["hooks/H003"]);

      const reversedLocation = emit(
        [updateDraft(
          "林秋",
          "data.currentLocation",
          "皇城后又离开",
          "locationChanges/0",
        )],
        [lin],
        {
          locationChanges: [{
            character: "林秋",
            to: "皇城后又离开",
            evidenceQuote: "林秋进入皇城后又离开",
          }],
        },
      );
      const reversedState = emit(
        [updateDraft("林秋", "data.currentState", "受伤后痊愈", "physicalState/0")],
        [lin],
        {
          physicalState: [{
            character: "林秋",
            change: "受伤后痊愈",
            evidenceQuote: "林秋受伤后痊愈",
          }],
        },
      );
      const reopenedHook = emit(
        [{
          action: "update",
          kind: "hook",
          target: "腰牌谜团",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "resolved" }],
          },
          evidence: { refs: ["plotThreadActivity/0"] },
        }],
        [waist],
        {
          plotThreadActivity: [{
            kind: "resolved",
            hookId: "H003",
            resolution: "解下腰牌扔回案上告终后重新开启",
            evidenceQuote: "腰牌谜团以解下腰牌扔回案上告终后重新开启",
          }],
        },
      );
      const dreamedUnset = emit(
        [{
          action: "update",
          kind: "character",
          target: "林秋",
          patch: {
            kind: "character",
            ops: [{ op: "unset", field: "data.currentLocation" }],
          },
          evidence: { refs: ["locationChanges/0"] },
        }],
        [lin],
        {
          locationChanges: [{
            character: "林秋",
            currentLocation: null,
            evidenceQuote: "林秋失去落脚处只是一场梦",
          }],
        },
      );

      const archiveQuote = (evidenceQuote: string) => emit(
        [{
          action: "archive",
          kind: "character",
          target: "林秋",
          evidence: { refs: ["characterActions/0"] },
        }],
        [lin],
        {
          characterActions: [{ character: "林秋", dead: true, evidenceQuote }],
        },
      );

      const splitLocation = emit(
        [updateDraft("林秋", "data.currentLocation", "皇城", "locationChanges/0")],
        [lin],
        {
          locationChanges: [{
            character: "林秋",
            to: "皇城",
            evidenceQuote: "林秋进入皇城，随后又离开",
          }],
        },
      );
      const splitState = emit(
        [updateDraft("林秋", "data.currentState", "受伤", "physicalState/0")],
        [lin],
        {
          physicalState: [{
            character: "林秋",
            change: "受伤",
            evidenceQuote: "林秋受伤，随后痊愈",
          }],
        },
      );
      const splitHook = emit(
        [{
          action: "update",
          kind: "hook",
          target: "腰牌谜团",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "resolved" }],
          },
          evidence: { refs: ["plotThreadActivity/0"] },
        }],
        [waist],
        {
          plotThreadActivity: [{
            kind: "resolved",
            hookId: "H003",
            resolution: "解下腰牌扔回案上告终",
            evidenceQuote: "腰牌谜团以解下腰牌扔回案上告终，随后重新开启",
          }],
        },
      );
      const splitUnset = emit(
        [{
          action: "update",
          kind: "character",
          target: "林秋",
          patch: {
            kind: "character",
            ops: [{ op: "unset", field: "data.currentLocation" }],
          },
          evidence: { refs: ["locationChanges/0"] },
        }],
        [lin],
        {
          locationChanges: [{
            character: "林秋",
            currentLocation: null,
            evidenceQuote: "林秋失去落脚处，转眼重新寻得落脚处",
          }],
        },
      );
      const sameClauseSynonyms = [
        emit(
          [updateDraft("林秋", "data.currentLocation", "皇城后又离去", "locationChanges/0")],
          [lin],
          {
            locationChanges: [{
              character: "林秋",
              to: "皇城后又离去",
              evidenceQuote: "林秋进入皇城后又离去",
            }],
          },
        ),
        emit(
          [updateDraft("林秋", "data.currentState", "受伤随后康复", "physicalState/0")],
          [lin],
          {
            physicalState: [{
              character: "林秋",
              change: "受伤随后康复",
              evidenceQuote: "林秋受伤随后康复",
            }],
          },
        ),
        archiveQuote("林秋死亡不过假死"),
        archiveQuote("林秋死亡片刻便复生"),
        emit(
          [updateDraft(
            "林秋",
            "data.currentLocation",
            "皇城并当即离开",
            "locationChanges/0",
          )],
          [lin],
          {
            locationChanges: [{
              character: "林秋",
              to: "皇城并当即离开",
              evidenceQuote: "林秋进入皇城并当即离开",
            }],
          },
        ),
        emit(
          [updateDraft(
            "林秋",
            "data.currentLocation",
            "皇城并当即返回后山",
            "locationChanges/0",
          )],
          [lin],
          {
            locationChanges: [{
              character: "林秋",
              to: "皇城并当即返回后山",
              evidenceQuote: "林秋进入皇城并当即返回后山",
            }],
          },
        ),
        emit(
          [updateDraft(
            "林秋",
            "data.currentLocation",
            "并当即离开皇城",
            "locationChanges/0",
          )],
          [lin],
          {
            locationChanges: [{
              character: "林秋",
              to: "并当即离开皇城",
              evidenceQuote: "林秋进入并当即离开皇城",
            }],
          },
        ),
        emit(
          [updateDraft("林秋", "data.currentState", "受伤并当场痊愈", "physicalState/0")],
          [lin],
          {
            physicalState: [{
              character: "林秋",
              change: "受伤并当场痊愈",
              evidenceQuote: "林秋受伤并当场痊愈",
            }],
          },
        ),
        emit(
          [updateDraft("林秋", "data.currentState", "受伤不久痊愈", "physicalState/0")],
          [lin],
          {
            physicalState: [{
              character: "林秋",
              change: "受伤不久痊愈",
              evidenceQuote: "林秋受伤不久痊愈",
            }],
          },
        ),
        emit(
          [{
            action: "update",
            kind: "hook",
            target: "腰牌谜团",
            patch: {
              kind: "hook",
              ops: [{ op: "set", field: "data.hookStatus", value: "resolved" }],
            },
            evidence: { refs: ["plotThreadActivity/0"] },
          }],
          [waist],
          {
            plotThreadActivity: [{
              kind: "resolved",
              hookId: "H003",
              resolution: "解下腰牌扔回案上告终并重新开启",
              evidenceQuote: "腰牌谜团以解下腰牌扔回案上告终并重新开启",
            }],
          },
        ),
        emit(
          [{
            action: "update",
            kind: "character",
            target: "林秋",
            patch: {
              kind: "character",
              ops: [{ op: "appendUnique", field: "data.knownInfo", value: "密道却又忘记" }],
            },
            evidence: { refs: ["informationFlow/0"] },
          }],
          [lin],
          {
            informationFlow: [{
              character: "林秋",
              learned: "密道却又忘记",
              evidenceQuote: "林秋知道密道却又忘记",
            }],
          },
        ),
        emit(
          [updateDraft(
            "林秋",
            "data.growthArc.currentStage",
            "追查却又放弃",
            "characterActions/0",
          )],
          [lin],
          {
            characterActions: [{
              character: "林秋",
              currentStage: "追查却又放弃",
              evidenceQuote: "林秋决定追查却又放弃",
            }],
          },
        ),
        emit(
          [updateDraft(
            "林秋",
            "data.growthArc.currentStage",
            "追查转而逃避",
            "characterActions/0",
          )],
          [lin],
          {
            characterActions: [{
              character: "林秋",
              currentStage: "追查转而逃避",
              evidenceQuote: "林秋决定追查转而逃避",
            }],
          },
        ),
      ];

      const counterUnset = emit(
        [{
          action: "update",
          kind: "character",
          target: "林秋",
          patch: {
            kind: "character",
            ops: [{ op: "unset", field: "data.currentLocation" }],
          },
          evidence: { refs: ["locationChanges/0"] },
        }],
        [lin],
        {
          locationChanges: [{
            character: "林秋",
            currentLocation: null,
            evidenceQuote: "林秋失去落脚处但马上又找到新住处",
          }],
        },
      );
      const repeatedTargetUnset = emit(
        [{
          action: "update",
          kind: "character",
          target: "林秋",
          patch: {
            kind: "character",
            ops: [{ op: "unset", field: "data.currentLocation" }],
          },
          evidence: { refs: ["locationChanges/0"] },
        }],
        [lin],
        {
          locationChanges: [{
            character: "林秋",
            currentLocation: null,
            evidenceQuote: "林秋梦见林秋失去落脚处",
          }],
        },
      );
      const repeatedTargetKnownInfo = emit(
        [{
          action: "update",
          kind: "character",
          target: "林秋",
          patch: {
            kind: "character",
            ops: [{ op: "appendUnique", field: "data.knownInfo", value: "密道" }],
          },
          evidence: { refs: ["informationFlow/0"] },
        }],
        [lin],
        {
          informationFlow: [{
            character: "林秋",
            learned: "密道",
            evidenceQuote: "林秋梦见林秋知道密道",
          }],
        },
      );

      for (const result of [
        reversedLocation,
        reversedState,
        reopenedHook,
        dreamedUnset,
        archiveQuote("林秋死亡是假死"),
        archiveQuote("林秋死亡后复活"),
        archiveQuote("林秋死亡，实则只是昏迷"),
        archiveQuote("林秋死亡却只是假死"),
        archiveQuote("林秋梦见林秋死亡"),
        counterUnset,
        repeatedTargetUnset,
        repeatedTargetKnownInfo,
        splitLocation,
        splitState,
        splitHook,
        splitUnset,
        ...sameClauseSynonyms,
      ]) {
        expect(result.intents).toEqual([]);
        expect(["missing_evidence", "invalid_candidate"]).toContain(
          result.diagnostics[0]?.code,
        );
      }
    });

    it("keeps atomic positives containing dream/fake words or reinforcing aftermath", () => {
      const lin = character("lin", "林秋", {
        currentLocation: "山门",
        currentState: "正常",
        growthStage: "观望",
      });
      const ash = hook("codex:hook:truth", "借条余烬", ["hooks/H007"]);

      const locations = ["梦泽城", "并州", "后山", "却月城"].map((to) => emit(
        [updateDraft("林秋", "data.currentLocation", to, "locationChanges/0")],
        [lin],
        {
          locationChanges: [{
            character: "林秋",
            to,
            evidenceQuote: `林秋进入${to}`,
          }],
        },
      ));
      const state = emit(
        [updateDraft("林秋", "data.currentState", "陷入幻觉", "physicalState/0")],
        [lin],
        {
          physicalState: [{
            character: "林秋",
            change: "陷入幻觉",
            evidenceQuote: "林秋陷入幻觉",
          }],
        },
      );
      const hookProgress = emit(
        [{
          action: "update",
          kind: "hook",
          target: "借条余烬",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "progressing" }],
          },
          evidence: { refs: ["plotThreadActivity/0"] },
        }],
        [ash],
        {
          plotThreadActivity: [{
            kind: "advanced",
            hookId: "H007",
            progress: "发现假象背后的线索",
            evidenceQuote: "借条余烬中发现假象背后的线索",
          }],
        },
      );
      const archive = (evidenceQuote: string) => emit(
        [{
          action: "archive",
          kind: "character",
          target: "林秋",
          evidence: { refs: ["characterActions/0"] },
        }],
        [lin],
        { characterActions: [{ character: "林秋", dead: true, evidenceQuote }] },
      );
      const unset = emit(
        [{
          action: "update",
          kind: "character",
          target: "林秋",
          patch: {
            kind: "character",
            ops: [{ op: "unset", field: "data.currentLocation" }],
          },
          evidence: { refs: ["locationChanges/0"] },
        }],
        [lin],
        {
          locationChanges: [{
            character: "林秋",
            currentLocation: null,
            evidenceQuote: "林秋失去落脚处后离开皇城",
          }],
        },
      );
      const knownInfo = emit(
        [{
          action: "update",
          kind: "character",
          target: "林秋",
          patch: {
            kind: "character",
            ops: [{ op: "appendUnique", field: "data.knownInfo", value: "并州粮道" }],
          },
          evidence: { refs: ["informationFlow/0"] },
        }],
        [lin],
        {
          informationFlow: [{
            character: "林秋",
            learned: "并州粮道",
            evidenceQuote: "林秋知道并州粮道",
          }],
        },
      );
      const growth = emit(
        [updateDraft(
          "林秋",
          "data.growthArc.currentStage",
          "并肩追查",
          "characterActions/0",
        )],
        [lin],
        {
          characterActions: [{
            character: "林秋",
            currentStage: "并肩追查",
            evidenceQuote: "林秋决定并肩追查",
          }],
        },
      );

      expect(locations.every((result) => result.intents.length === 1)).toBe(true);
      expect(state.intents).toHaveLength(1);
      expect(hookProgress.intents).toHaveLength(1);
      expect(archive("林秋死亡后灵魂离开躯体").intents).toHaveLength(1);
      expect(unset.intents).toHaveLength(1);
      expect(knownInfo.intents).toHaveLength(1);
      expect(growth.intents).toHaveLength(1);
    });

    it("keeps contract-level free character state and growth strings", () => {
      const lin = character("lin", "林秋", {
        currentState: "正常",
        growthStage: "denial",
      });
      const state = emit(
        [updateDraft("林秋", "data.currentState", "左臂麻木", "physicalState/0")],
        [lin],
        {
          physicalState: [{
            character: "林秋",
            change: "左臂麻木",
            evidenceQuote: "林秋左臂麻木",
          }],
        },
      );
      const growth = emit(
        [updateDraft(
          "林秋",
          "data.growthArc.currentStage",
          "承担责任",
          "characterActions/0",
        )],
        [lin],
        {
          characterActions: [{
            character: "林秋",
            currentStage: "承担责任",
            evidenceQuote: "林秋决定承担责任",
          }],
        },
      );

      expect(state.diagnostics).toEqual([]);
      expect(state.intents).toHaveLength(1);
      expect(growth.diagnostics).toEqual([]);
      expect(growth.intents).toHaveLength(1);

      for (const freeState of ["术后虚弱", "后背受伤"] as const) {
        const result = emit(
          [updateDraft("林秋", "data.currentState", freeState, "physicalState/0")],
          [lin],
          {
            physicalState: [{
              character: "林秋",
              change: freeState,
              evidenceQuote: `林秋${freeState}`,
            }],
          },
        );
        expect(result.diagnostics, freeState).toEqual([]);
        expect(result.intents, freeState).toHaveLength(1);
      }

      const postwarGrowth = emit(
        [updateDraft(
          "林秋",
          "data.growthArc.currentStage",
          "战后重建",
          "characterActions/0",
        )],
        [lin],
        {
          characterActions: [{
            character: "林秋",
            currentStage: "战后重建",
            evidenceQuote: "林秋开始战后重建",
          }],
        },
      );
      expect(postwarGrowth.diagnostics).toEqual([]);
      expect(postwarGrowth.intents).toHaveLength(1);
    });

    it("requires direct tell evidence and rejects embedded knownInfo counters", () => {
      const lin = character("lin", "林秋", { knownInfo: [] });
      const wang = character("wang", "王五");
      const zhao = character("zhao", "赵四");
      const knownInfoDraft = (value: string) => [{
        action: "update" as const,
        kind: "character" as const,
        target: "林秋",
        patch: {
          kind: "character" as const,
          ops: [{ op: "appendUnique" as const, field: "data.knownInfo", value }],
        },
        evidence: { refs: ["informationFlow/0"] },
      }];
      const tell = (learned: string, evidenceQuote: string, source = "王五") => emit(
        knownInfoDraft(learned),
        [lin, wang, zhao],
        {
          informationFlow: [{
            character: "林秋",
            learned,
            source,
            evidenceQuote,
          }],
        },
      );

      expect(tell("密道", "王五告诉林秋说密道").intents).toHaveLength(1);
      expect(tell("禁令已经取消", "林秋知道禁令已经取消").intents).toHaveLength(1);
      expect(tell("王后失踪", "林秋知道王后失踪").intents).toHaveLength(1);
      expect(tell("三年后举行大典", "林秋知道三年后举行大典").intents).toHaveLength(1);
      expect(tell("王五已经忘记密道", "林秋知道王五已经忘记密道").intents).toHaveLength(1);
      for (const result of [
        tell("密道", "林秋梦见王五告诉林秋说密道"),
        tell("密道", "王五梦见赵四告诉林秋说密道"),
        tell("密道", "王五阻止赵四告诉林秋说密道", "赵四"),
        tell("密道", "王五否认赵四告诉林秋说密道", "赵四"),
        tell("密道", "王五拒绝告诉林秋说密道"),
        tell("密道", "王五没敢告诉林秋说密道"),
        tell("密道", "王五放弃告诉林秋说密道"),
        tell("密道已忘记一半", "林秋知道密道已忘记一半"),
        tell("密道", "林秋知道密道却又忘记"),
        tell("密道", "林秋知道密道其实是假的"),
      ]) {
        expect(result.intents).toEqual([]);
        expect(result.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
      }
    });

    it("requires generic character proposal evidence to consume the full assertion", () => {
      const lin = character("lin", "林秋");
      const weakness = (evidenceQuote: string) => emit(
        [{
          action: "update",
          kind: "character",
          target: "林秋",
          patch: {
            kind: "character",
            ops: [{ op: "appendUnique", field: "data.weaknesses", value: "怕火" }],
          },
          evidence: { refs: ["characterActions/0"] },
        }],
        [lin],
        {
          characterActions: [{
            character: "林秋",
            weaknesses: "怕火",
            evidenceQuote,
          }],
        },
      );

      expect(weakness("林秋的弱点是怕火").intents).toHaveLength(1);
      for (const quote of [
        "林秋的弱点是怕火只是伪装",
        "林秋的弱点是怕火后来已经克服",
      ] as const) {
        const result = weakness(quote);
        expect(result.intents).toEqual([]);
        expect(result.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
      }

      const alias = (evidenceQuote: string) => emit(
        [{
          action: "update",
          kind: "character",
          target: "林秋",
          patch: {
            kind: "character",
            ops: [{ op: "appendUnique", field: "aliases", value: "阿秋" }],
          },
          evidence: { refs: ["characterActions/0"] },
        }],
        [lin],
        {
          characterActions: [{
            character: "林秋",
            aliases: "阿秋",
            evidenceQuote,
          }],
        },
      );
      expect(alias("林秋化名阿秋").intents).toHaveLength(1);
      for (const quote of [
        "林秋化名阿秋只是伪装",
        "林秋化名阿秋后来放弃此名",
      ] as const) {
        const result = alias(quote);
        expect(result.intents).toEqual([]);
        expect(result.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
      }
    });

    it("binds closed assertions to the relation-matched value occurrence", () => {
      const lin = character("lin", "林秋", {
        currentLocation: "山门",
        currentState: "正常",
        growthStage: "观望",
      });
      const waist = hook("hook-1", "腰牌谜团", ["hooks/H003"]);
      const location = emit(
        [updateDraft("林秋", "data.currentLocation", "皇城", "locationChanges/0")],
        [lin],
        {
          locationChanges: [{
            character: "林秋",
            to: "皇城",
            evidenceQuote: "林秋进入皇城后离开皇城",
          }],
        },
      );
      const state = emit(
        [updateDraft("林秋", "data.currentState", "受伤", "physicalState/0")],
        [lin],
        {
          physicalState: [{
            character: "林秋",
            change: "受伤",
            evidenceQuote: "林秋受伤后完全康复却仍提到受伤",
          }],
        },
      );
      const growth = emit(
        [updateDraft(
          "林秋",
          "data.growthArc.currentStage",
          "承担责任",
          "characterActions/0",
        )],
        [lin],
        {
          characterActions: [{
            character: "林秋",
            currentStage: "承担责任",
            evidenceQuote: "林秋决定承担责任只是演戏",
          }],
        },
      );
      const resolved = emit(
        [{
          action: "update",
          kind: "hook",
          target: "腰牌谜团",
          patch: {
            kind: "hook",
            ops: [{ op: "set", field: "data.hookStatus", value: "resolved" }],
          },
          evidence: { refs: ["plotThreadActivity/0"] },
        }],
        [waist],
        {
          plotThreadActivity: [{
            kind: "resolved",
            hookId: "H003",
            resolution: "告终",
            evidenceQuote: "腰牌谜团以告终后重新开启却被史官记为告终",
          }],
        },
      );

      for (const result of [location, state, growth, resolved]) {
        expect(result.intents).toEqual([]);
        expect(result.diagnostics[0]).toMatchObject({ code: "missing_evidence" });
      }
    });
  });
});

describe("stripCodexOwnedRuntimeDelta", () => {
  it("removes canonical compatibility buckets and preserves summary/facts", () => {
    const delta = RuntimeStateDeltaSchema.parse({
      chapter: 7,
      characterOps: { upsert: [], remove: [] },
      hookOps: { upsert: [], mention: [], resolve: [], defer: [] },
      secretOps: { upsert: [], setStatus: [] },
      bookBiblePatch: { storyFrame: "must not bypass Codex" },
      ruleWritebackPatchOps: { upsert: [], setStatus: [] },
      summaryAppends: [],
      temporalFactOps: { upsert: [], expire: [], retract: [] },
      notes: ["keep"],
    });
    const stripped = stripCodexOwnedRuntimeDelta(delta);
    expect(stripped.characterOps).toBeUndefined();
    expect(stripped.hookOps).toBeUndefined();
    expect(stripped.secretOps).toBeUndefined();
    expect(stripped.bookBiblePatch).toBeUndefined();
    expect(stripped.ruleWritebackPatchOps).toBeUndefined();
    expect(stripped.temporalFactOps).toEqual({ upsert: [], expire: [], retract: [] });
    expect(stripped.notes).toEqual(["keep"]);
  });
});
