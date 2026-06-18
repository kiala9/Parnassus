import { describe, expect, it } from "vitest";

import {
  ChapterSelfCheckSchema,
  GoldenThreeScoreSchema,
  OutlineDocumentSchema,
  OutlineNodeSchema,
} from "./outline.js";

const fullScore = {
  attentionHook: 8,
  infoGranularity: 7,
  refractionFocus: 6,
  emotionalImpact: 9,
  presenceImmersion: 5,
  settingMaterialization: 7,
  subtractionPrinciple: 6,
  genrePromiseDelivery: 8,
  protagonistAppeal: 9,
  suspenseDensity: 7,
  totalScore: 72,
  scoredAt: "2026-06-18T00:00:00Z",
  scoredBy: "auditor-agent",
};
const fullCheck = {
  coreSummary: "主角入场",
  infoPoints: ["世界观A"],
  plantedHooks: ["神秘信物"],
  resolvedHooks: [],
  chapterRole: "setup",
  checkedAtVersion: 3,
  checkedBy: "extractor-agent",
};

describe("GoldenThreeScoreSchema", () => {
  it("parses a full 10-dimension score", () => {
    expect(GoldenThreeScoreSchema.parse(fullScore).totalScore).toBe(72);
  });

  it("rejects a dimension out of 0-10 range", () => {
    expect(GoldenThreeScoreSchema.safeParse({ ...fullScore, attentionHook: 11 }).success).toBe(false);
  });

  it("rejects a missing dimension", () => {
    const { suspenseDensity, ...missing } = fullScore;
    expect(GoldenThreeScoreSchema.safeParse(missing).success).toBe(false);
  });

  it("rejects an unknown scoredBy", () => {
    expect(GoldenThreeScoreSchema.safeParse({ ...fullScore, scoredBy: "robot" }).success).toBe(false);
  });
});

describe("ChapterSelfCheckSchema", () => {
  it("parses a full self-check", () => {
    expect(ChapterSelfCheckSchema.parse(fullCheck).chapterRole).toBe("setup");
  });

  it("defaults the hook/info arrays when omitted", () => {
    const parsed = ChapterSelfCheckSchema.parse({
      coreSummary: "x",
      chapterRole: "filler",
      checkedAtVersion: 0,
      checkedBy: "human",
    });
    expect(parsed.infoPoints).toEqual([]);
    expect(parsed.plantedHooks).toEqual([]);
    expect(parsed.resolvedHooks).toEqual([]);
  });

  it("rejects an unknown chapterRole", () => {
    expect(ChapterSelfCheckSchema.safeParse({ ...fullCheck, chapterRole: "prologue" }).success).toBe(false);
  });

  it("has no passed field (gina #8505)", () => {
    const parsed = ChapterSelfCheckSchema.parse(fullCheck);
    expect("passed" in parsed).toBe(false);
  });
});

describe("OutlineNodeSchema annotation fields", () => {
  function baseNode() {
    return {
      id: "n1",
      type: "chapter",
      title: "第一章",
      provenance: { source: "human" },
      createdAt: "t",
      updatedAt: "t",
    };
  }

  it("openingScore + selfCheck are optional (omitted => undefined)", () => {
    const n = OutlineNodeSchema.parse(baseNode());
    expect(n.openingScore).toBeUndefined();
    expect(n.selfCheck).toBeUndefined();
  });

  it("accepts a node carrying both annotations", () => {
    const n = OutlineNodeSchema.parse({ ...baseNode(), openingScore: fullScore, selfCheck: fullCheck });
    expect(n.openingScore?.totalScore).toBe(72);
    expect(n.selfCheck?.chapterRole).toBe("setup");
  });
});

function makeDoc(cExtra: Record<string, unknown>, rootExtra: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    bookId: "b",
    version: 0,
    rootId: "root",
    nodes: {
      root: {
        id: "root",
        type: "book",
        title: "B",
        provenance: { source: "human" },
        children: ["c"],
        createdAt: "t",
        updatedAt: "t",
        ...rootExtra,
      },
      c: {
        id: "c",
        type: "chapter",
        pipelineChapter: 1,
        title: "C",
        provenance: { source: "human" },
        children: [],
        createdAt: "t",
        updatedAt: "t",
        ...cExtra,
      },
    },
    createdAt: "t",
    updatedAt: "t",
  };
}

describe("OutlineDocumentSchema annotation placement", () => {
  it("accepts openingScore + selfCheck on an opening chapter (pipelineChapter 1)", () => {
    expect(OutlineDocumentSchema.safeParse(makeDoc({ openingScore: fullScore, selfCheck: fullCheck })).success).toBe(true);
  });

  it("rejects openingScore on a non-opening chapter (pipelineChapter 4)", () => {
    expect(OutlineDocumentSchema.safeParse(makeDoc({ pipelineChapter: 4, openingScore: fullScore })).success).toBe(false);
  });

  it("rejects openingScore on a note node", () => {
    expect(OutlineDocumentSchema.safeParse(makeDoc({ type: "note", pipelineChapter: undefined, openingScore: fullScore })).success).toBe(false);
  });

  it("rejects selfCheck on a note node", () => {
    expect(OutlineDocumentSchema.safeParse(makeDoc({ type: "note", pipelineChapter: undefined, selfCheck: fullCheck })).success).toBe(false);
  });

  it("rejects selfCheck on the book root node", () => {
    expect(OutlineDocumentSchema.safeParse(makeDoc({}, { selfCheck: fullCheck })).success).toBe(false);
  });
});
