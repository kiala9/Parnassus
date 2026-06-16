import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { OutlineDocumentSchema } from "@muses/writing-contracts";
import type { OutlineDocument, OutlineNode, StagedOutline } from "@muses/writing-contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { convertStagedOutlineToPlan, migrateFromLegacy } from "./outline-migration.js";

function getVolume(document: OutlineDocument): OutlineNode {
  const root = document.nodes[document.rootId];
  const volume = document.nodes[root.children[0]];
  if (!volume) {
    throw new Error("Expected migrated outline to include a default volume");
  }
  return volume;
}

function getChapters(document: OutlineDocument): OutlineNode[] {
  return getVolume(document).children.map((nodeId) => document.nodes[nodeId]);
}

function makeStagedOutline(overrides: Partial<StagedOutline> = {}): StagedOutline {
  return {
    chapter: 3,
    memo: "Detailed chapter plan",
    goal: "Introduce the villain",
    isGoldenOpening: false,
    chapterTag: "rising",
    threadRefs: ["thread-1", "thread-2"],
    brief: "A brief for context",
    status: "staged",
    stagedAtChapter: 2,
    stagedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("migrateFromLegacy", () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "outline-migration-"));
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it("creates a valid document with numerically ordered chapter nodes from legacy chapter directories", async () => {
    const chaptersDir = join(tempDir, ".swarm", "chapters");
    await mkdir(join(chaptersDir, "0047"), { recursive: true });
    await writeFile(
      join(chaptersDir, "0047", "meta.json"),
      JSON.stringify({ title: "Forty Seven", wordCount: 4700 }),
    );
    await writeFile(join(chaptersDir, "0047", "text.md"), "Completed chapter 47.");
    await mkdir(join(chaptersDir, "0001"), { recursive: true });
    await writeFile(
      join(chaptersDir, "0001", "meta.json"),
      JSON.stringify({ title: "First Chapter", wordCount: 1200 }),
    );
    await writeFile(join(chaptersDir, "0001", "text.md"), "Completed chapter 1.");

    const document = await migrateFromLegacy(tempDir, "book-1", "Test Book", []);

    expect(OutlineDocumentSchema.safeParse(document).success).toBe(true);
    expect(document.nodes[document.rootId]).toMatchObject({
      type: "book",
      title: "Test Book",
    });
    expect(getVolume(document)).toMatchObject({
      type: "volume",
      title: "第一卷",
    });
    expect(getChapters(document).map((node) => node.pipelineChapter)).toEqual([1, 47]);
    expect(getChapters(document).map((node) => node.title)).toEqual(["First Chapter", "Forty Seven"]);
    expect(getChapters(document).map((node) => node.wordCount)).toEqual([1200, 4700]);
    expect(getChapters(document).every((node) => node.synopsis.reviewState === "certified")).toBe(true);
  });

  it("marks a chapter completed and preserves wordCount only when text.md exists", async () => {
    const chaptersDir = join(tempDir, ".swarm", "chapters");
    await mkdir(join(chaptersDir, "0001"), { recursive: true });
    await writeFile(join(chaptersDir, "0001", "meta.json"), JSON.stringify({ wordCount: 1200 }));
    await mkdir(join(chaptersDir, "0002"), { recursive: true });
    await writeFile(join(chaptersDir, "0002", "meta.json"), JSON.stringify({ wordCount: 3000 }));
    await writeFile(join(chaptersDir, "0002", "text.md"), "Some completed chapter content.");

    const document = await migrateFromLegacy(tempDir, "book-1", "Test Book", []);
    const [chapterWithoutText, chapterWithText] = getChapters(document);

    expect(chapterWithoutText.contentStatus).toBe("planned");
    expect(chapterWithoutText.wordCount).toBe(0);
    expect(chapterWithText.contentStatus).toBe("completed");
    expect(chapterWithText.wordCount).toBe(3000);
  });

  it("rejects when the chapters path exists but is not a directory", async () => {
    await mkdir(join(tempDir, ".swarm"), { recursive: true });
    await writeFile(join(tempDir, ".swarm", "chapters"), "not a directory");

    await expect(migrateFromLegacy(tempDir, "book-1", "Test Book", [])).rejects.toThrow();
  });

  it("ignores invalid chapter entries and numeric files", async () => {
    const chaptersDir = join(tempDir, ".swarm", "chapters");
    await mkdir(chaptersDir, { recursive: true });
    await mkdir(join(chaptersDir, "0001"));
    await writeFile(join(chaptersDir, "0002"), "not a directory");
    await mkdir(join(chaptersDir, "drafts"));
    await mkdir(join(chaptersDir, "12ab"));
    await mkdir(join(chaptersDir, "chapter-3"));

    const document = await migrateFromLegacy(tempDir, "book-1", "Test Book", []);

    expect(getChapters(document).map((node) => node.pipelineChapter)).toEqual([1]);
    expect(OutlineDocumentSchema.safeParse(document).success).toBe(true);
  });

  it("creates a chapter and active plan for a staged outline without a chapter directory", async () => {
    const stagedAt = "2026-02-03T04:05:06.000Z";
    const document = await migrateFromLegacy(tempDir, "book-1", "Test Book", [
      makeStagedOutline({ chapter: 5, stagedAt }),
    ]);
    const [chapter] = getChapters(document);
    const plan = chapter.activePlanId ? document.plans[chapter.activePlanId] : undefined;

    expect(chapter).toMatchObject({
      type: "chapter",
      pipelineChapter: 5,
      contentStatus: "planned",
      label: "rising",
      createdAt: stagedAt,
      updatedAt: stagedAt,
    });
    expect(chapter.synopsis).toMatchObject({
      summary: "Introduce the villain",
      reviewState: "certified",
    });
    expect(chapter.synopsis.beats).toEqual([
      expect.objectContaining({
        kind: "premise",
        text: "A brief for context",
        requiredForPlan: true,
      }),
    ]);
    expect(plan).toMatchObject({
      status: "approved",
      source: "legacy-staged-outline",
      legacyStatus: "staged",
      createdAt: stagedAt,
      updatedAt: stagedAt,
    });
    expect(OutlineDocumentSchema.safeParse(document).success).toBe(true);
  });
});

describe("convertStagedOutlineToPlan", () => {
  it("preserves staged outline fields on a valid legacy plan", () => {
    const staged = makeStagedOutline();

    const plan = convertStagedOutlineToPlan(staged, "node-123");

    expect(plan).toMatchObject({
      nodeId: "node-123",
      memo: staged.memo,
      goal: staged.goal,
      threadRefs: staged.threadRefs,
      brief: staged.brief,
      isGoldenOpening: staged.isGoldenOpening,
      chapterTag: staged.chapterTag,
      status: "approved",
      legacyStatus: "staged",
      source: "legacy-staged-outline",
      createdAt: staged.stagedAt,
      updatedAt: staged.stagedAt,
    });
    expect(plan.usedContext.createdAtChapter).toBe(staged.stagedAtChapter);
  });

  it("maps consumed staged outline status to consumed legacy plan status", () => {
    const plan = convertStagedOutlineToPlan(
      makeStagedOutline({ chapter: 1, status: "consumed", stagedAtChapter: 1 }),
      "node-1",
    );

    expect(plan.status).toBe("consumed");
    expect(plan.legacyStatus).toBe("consumed");
  });
});
