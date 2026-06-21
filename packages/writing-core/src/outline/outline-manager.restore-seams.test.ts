import { describe, expect, it } from "vitest";
import type { GoldenThreeScore, OutlineDocument, OutlineNode } from "@muses/writing-contracts";

import { createEmptyOutlineDocument } from "./outline-defaults.js";
import {
  certifySynopsis,
  clearOpeningScore,
  clearSelfCheck,
  createNode,
  getChildren,
  getNode,
  restoreSynopsis,
  setOpeningScore,
  setSelfCheck,
} from "./outline-manager.js";
import { collectSubtreeIds } from "./index.js";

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

function chapterInput(title: string, pipelineChapter?: number): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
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
    ...(pipelineChapter !== undefined ? { pipelineChapter } : {}),
  };
}

function docWithChapter(): { doc: OutlineDocument; chapterId: string } {
  const doc = createEmptyOutlineDocument("book-1", "Test Book");
  const withChapter = createNode(doc, doc.rootId, chapterInput("第一章", 1));
  return { doc: withChapter, chapterId: getChildren(withChapter, withChapter.rootId)[0].id };
}

describe("restore-safe outline-manager seams", () => {
  it("restoreSynopsis replaces synopsis without bumping node.version or superseding certification", () => {
    const { doc, chapterId } = docWithChapter();
    const certified = certifySynopsis(doc, chapterId, "editor");
    const before = getNode(certified, chapterId)!;
    const cert = certified.certifications[before.latestCertificationId!];
    const restoredSynopsis = {
      ...before.synopsis,
      summary: "回退摘要",
      beats: [{
        id: "beat-1",
        kind: "hook" as const,
        text: "旧钩子",
        codexLinkIds: [],
        provenance: { source: "human" as const },
      }],
      reviewState: "certified" as const,
    };

    const restored = restoreSynopsis(certified, chapterId, restoredSynopsis);
    const node = getNode(restored, chapterId)!;

    expect(node.synopsis).toEqual(restoredSynopsis);
    expect(node.version).toBe(before.version);
    expect(node.synopsis.reviewState).toBe("certified");
    expect(restored.certifications[cert.id].supersededByEditId).toBeUndefined();
  });

  it("clearOpeningScore removes the annotation without bumping node.version", () => {
    const { doc, chapterId } = docWithChapter();
    const scored = setOpeningScore(doc, chapterId, SCORE);
    const before = getNode(scored, chapterId)!;

    const cleared = clearOpeningScore(scored, chapterId);
    const node = getNode(cleared, chapterId)!;

    expect(node.openingScore).toBeUndefined();
    expect(node.version).toBe(before.version);
  });

  it("clearSelfCheck removes the annotation without bumping node.version", () => {
    const { doc, chapterId } = docWithChapter();
    const checked = setSelfCheck(doc, chapterId, {
      coreSummary: "主角入场",
      infoPoints: [],
      plantedHooks: [],
      resolvedHooks: [],
      chapterRole: "setup",
      checkedAtVersion: 0,
      checkedBy: "extractor-agent",
    });
    const before = getNode(checked, chapterId)!;

    const cleared = clearSelfCheck(checked, chapterId);
    const node = getNode(cleared, chapterId)!;

    expect(node.selfCheck).toBeUndefined();
    expect(node.version).toBe(before.version);
  });

  it("collectSubtreeIds returns the full subtree including the root id", () => {
    const { doc, chapterId } = docWithChapter();
    const withScene = createNode(doc, chapterId, {
      ...chapterInput("场景"),
      type: "scene",
      pipelineChapter: undefined,
    });
    const sceneId = getChildren(withScene, chapterId)[0].id;

    expect([...collectSubtreeIds(withScene, chapterId)].sort()).toEqual([chapterId, sceneId].sort());
  });
});
