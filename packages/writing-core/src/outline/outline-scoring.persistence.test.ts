import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChapterSelfCheck, GoldenThreeScore, OutlineNode } from "@muses/writing-contracts";

import { createEmptyOutlineDocument } from "./outline-defaults.js";
import { createNode, getChildren } from "./outline-manager.js";
import { loadOutline, saveOutline, setOpeningScore, setSelfCheck } from "./index.js";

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
  coreSummary: "入场",
  infoPoints: [],
  plantedHooks: ["信物"],
  resolvedHooks: [],
  chapterRole: "setup",
  checkedAtVersion: 0,
  checkedBy: "extractor-agent",
};

function openingChapterInput(): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
  return {
    type: "chapter",
    version: 0,
    title: "第一章",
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
    pipelineChapter: 1,
  };
}

describe("openingScore/selfCheck persistence round-trip", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("round-trips both annotations through saveOutline/loadOutline", async () => {
    const dir = mkdtempSync(join(tmpdir(), "muses-s5-"));
    dirs.push(dir);
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    doc = createNode(doc, doc.rootId, openingChapterInput());
    const openingId = getChildren(doc, doc.rootId).find((chapter) => chapter.pipelineChapter === 1)!.id;
    doc = setOpeningScore(doc, openingId, SCORE);
    doc = setSelfCheck(doc, openingId, { ...CHECK, checkedAtVersion: doc.nodes[openingId].version });

    await saveOutline(dir, doc);

    const loaded = await loadOutline(dir);
    expect(loaded).not.toBeNull();
    expect(loaded!.nodes[openingId].openingScore?.totalScore).toBe(72);
    expect(loaded!.nodes[openingId].selfCheck?.chapterRole).toBe("setup");
  });
});
