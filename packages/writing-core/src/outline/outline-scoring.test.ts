import { describe, expect, it } from "vitest";
import type {
  ChapterSelfCheck,
  GoldenThreeScore,
  OutlineDocument,
  OutlineNode,
} from "@muses/writing-contracts";

import { createEmptyOutlineDocument } from "./outline-defaults.js";
import { createNode, getChildren, setOpeningScore, setSelfCheck } from "./outline-manager.js";

const SCORE: GoldenThreeScore = {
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

const CHECK: ChapterSelfCheck = {
  coreSummary: "主角入场",
  infoPoints: ["世界观"],
  plantedHooks: ["信物"],
  resolvedHooks: [],
  chapterRole: "setup",
  checkedAtVersion: 0,
  checkedBy: "extractor-agent",
};

function chapterInput(
  title: string,
  pipelineChapter: number,
): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
  return {
    type: "chapter",
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: "chapter-default",
      summary: "",
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: "human_draft",
    },
    contentStatus: "planned",
    provenance: { source: "human" },
    children: [],
    wordCount: 0,
    pipelineChapter,
  };
}

function docWithChapters(): { doc: OutlineDocument; openingId: string; lateId: string } {
  let doc = createEmptyOutlineDocument("book-1", "Test Book");
  doc = createNode(doc, doc.rootId, chapterInput("第一章", 1));
  doc = createNode(doc, doc.rootId, chapterInput("第四章", 4));
  const chapters = getChildren(doc, doc.rootId);
  const openingId = chapters.find((chapter) => chapter.pipelineChapter === 1)!.id;
  const lateId = chapters.find((chapter) => chapter.pipelineChapter === 4)!.id;
  return { doc, openingId, lateId };
}

describe("setOpeningScore", () => {
  it("sets openingScore on an opening chapter (pipelineChapter <= 3)", () => {
    const { doc, openingId } = docWithChapters();
    const next = setOpeningScore(doc, openingId, SCORE);
    expect(next.nodes[openingId].openingScore?.totalScore).toBe(72);
  });

  it("does NOT bump node.version (annotation, not content edit)", () => {
    const { doc, openingId } = docWithChapters();
    const before = doc.nodes[openingId].version;
    expect(setOpeningScore(doc, openingId, SCORE).nodes[openingId].version).toBe(before);
  });

  it("throws for a chapter beyond the opening window (pipelineChapter > 3)", () => {
    const { doc, lateId } = docWithChapters();
    expect(() => setOpeningScore(doc, lateId, SCORE)).toThrow(/opening/i);
  });

  it("throws for a missing node", () => {
    const { doc } = docWithChapters();
    expect(() => setOpeningScore(doc, "nope", SCORE)).toThrow(/not found/i);
  });
});

describe("setSelfCheck", () => {
  it("sets selfCheck on a chapter and preserves node.version", () => {
    const { doc, lateId } = docWithChapters();
    const before = doc.nodes[lateId].version;
    const next = setSelfCheck(doc, lateId, { ...CHECK, checkedAtVersion: before });
    expect(next.nodes[lateId].selfCheck?.coreSummary).toBe("主角入场");
    expect(next.nodes[lateId].version).toBe(before);
  });

  it("throws for a missing node", () => {
    const { doc } = docWithChapters();
    expect(() => setSelfCheck(doc, "nope", CHECK)).toThrow(/not found/i);
  });
});
