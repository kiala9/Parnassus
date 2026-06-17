import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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

  // bela #368 / Fix A: legacy chapters where meta.json lacks a valid
  // wordCount used to migrate as "completed" but wordCount 0. Repair
  // path: when text.md exists, derive wordCount as the Unicode
  // code-point count of the body after stripping whitespace and
  // punctuation/symbols. Chinese characters count as chars; Latin
  // letters and digits also count.
  it("derives wordCount from text.md when meta.json wordCount is missing (Chinese + ASCII)", async () => {
    const chaptersDir = join(tempDir, ".swarm", "chapters");
    await mkdir(join(chaptersDir, "0001"), { recursive: true });
    await writeFile(
      join(chaptersDir, "0001", "meta.json"),
      JSON.stringify({ title: "Legacy Chapter" }),
    );
    // 「他笑了。」 Hello, 世界！\n42
    // After stripping whitespace + CJK/ASCII punctuation:
    //   他 笑 了 H e l l o 世 界 4 2  → 12 code points
    await writeFile(
      join(chaptersDir, "0001", "text.md"),
      "「他笑了。」 Hello, 世界！\n42",
    );

    const document = await migrateFromLegacy(tempDir, "book-1", "Test Book", []);
    const [chapter] = getChapters(document);

    expect(chapter.contentStatus).toBe("completed");
    expect(chapter.wordCount).toBe(12);
  });

  it("prefers a valid meta.json wordCount over the derived count from text.md", async () => {
    const chaptersDir = join(tempDir, ".swarm", "chapters");
    await mkdir(join(chaptersDir, "0001"), { recursive: true });
    await writeFile(
      join(chaptersDir, "0001", "meta.json"),
      JSON.stringify({ wordCount: 9999 }),
    );
    // text.md body has only 12 countable code points, but meta wins.
    await writeFile(
      join(chaptersDir, "0001", "text.md"),
      "「他笑了。」 Hello, 世界！\n42",
    );

    const document = await migrateFromLegacy(tempDir, "book-1", "Test Book", []);
    const [chapter] = getChapters(document);

    expect(chapter.contentStatus).toBe("completed");
    expect(chapter.wordCount).toBe(9999);
  });

  it("falls back to the derived wordCount when meta.json wordCount is invalid", async () => {
    const chaptersDir = join(tempDir, ".swarm", "chapters");
    await mkdir(join(chaptersDir, "0001"), { recursive: true });
    // Existing meta loader rejects non-integer / negative wordCount and
    // drops it; derivation should kick in for these corrupt legacy
    // shapes when text.md is present.
    await writeFile(
      join(chaptersDir, "0001", "meta.json"),
      JSON.stringify({ wordCount: "not a number" }),
    );
    await writeFile(
      join(chaptersDir, "0001", "text.md"),
      "「他笑了。」 Hello, 世界！\n42",
    );

    const document = await migrateFromLegacy(tempDir, "book-1", "Test Book", []);
    const [chapter] = getChapters(document);

    expect(chapter.contentStatus).toBe("completed");
    expect(chapter.wordCount).toBe(12);
  });

  it("stays planned with wordCount 0 when text.md is absent even if meta lacks wordCount", async () => {
    const chaptersDir = join(tempDir, ".swarm", "chapters");
    await mkdir(join(chaptersDir, "0001"), { recursive: true });
    await writeFile(
      join(chaptersDir, "0001", "meta.json"),
      JSON.stringify({ title: "Planned only" }),
    );

    const document = await migrateFromLegacy(tempDir, "book-1", "Test Book", []);
    const [chapter] = getChapters(document);

    expect(chapter.contentStatus).toBe("planned");
    expect(chapter.wordCount).toBe(0);
  });

  // pre-review finding: meta.wordCount rejection branches beyond the
  // "string" shape (negative ints, floats) also need to fall back to
  // the derived count. Pin both so future relaxation of the gate
  // doesn't silently break the fallback.
  it("falls back to derived wordCount when meta.json wordCount is a negative integer", async () => {
    const chaptersDir = join(tempDir, ".swarm", "chapters");
    await mkdir(join(chaptersDir, "0001"), { recursive: true });
    await writeFile(
      join(chaptersDir, "0001", "meta.json"),
      JSON.stringify({ wordCount: -5 }),
    );
    await writeFile(
      join(chaptersDir, "0001", "text.md"),
      "「他笑了。」 Hello, 世界！\n42",
    );

    const document = await migrateFromLegacy(tempDir, "book-1", "Test Book", []);
    const [chapter] = getChapters(document);

    expect(chapter.wordCount).toBe(12);
  });

  it("falls back to derived wordCount when meta.json wordCount is a non-integer float", async () => {
    const chaptersDir = join(tempDir, ".swarm", "chapters");
    await mkdir(join(chaptersDir, "0001"), { recursive: true });
    await writeFile(
      join(chaptersDir, "0001", "meta.json"),
      JSON.stringify({ wordCount: 1.5 }),
    );
    await writeFile(
      join(chaptersDir, "0001", "text.md"),
      "「他笑了。」 Hello, 世界！\n42",
    );

    const document = await migrateFromLegacy(tempDir, "book-1", "Test Book", []);
    const [chapter] = getChapters(document);

    expect(chapter.wordCount).toBe(12);
  });

  // pre-review finding: pin behavior for whitespace/punctuation-only
  // text.md (legacy artifact files). hasText is true so the chapter
  // migrates as "completed", but the derived count is 0. Both facts
  // are intentional.
  it("derives wordCount 0 and marks completed for a whitespace-and-punctuation-only text.md", async () => {
    const chaptersDir = join(tempDir, ".swarm", "chapters");
    await mkdir(join(chaptersDir, "0001"), { recursive: true });
    await writeFile(
      join(chaptersDir, "0001", "meta.json"),
      JSON.stringify({ title: "Whitespace only" }),
    );
    await writeFile(
      join(chaptersDir, "0001", "text.md"),
      "   \n\t——「」。！　  ",
    );

    const document = await migrateFromLegacy(tempDir, "book-1", "Test Book", []);
    const [chapter] = getChapters(document);

    expect(chapter.contentStatus).toBe("completed");
    expect(chapter.wordCount).toBe(0);
  });

  // pre-review finding: format chars (BOM, ZWJ) and stray control
  // bytes are invisible by definition. The strip set covers them so
  // they don't inflate a human-facing word count. (Variation
  // selectors live in Mark Nonspacing per Unicode, not Format, so
  // they are intentionally NOT stripped — the spec counts code
  // points after removing only whitespace and punctuation/symbols.)
  it("does not inflate derived wordCount with BOM / ZWJ / control chars", async () => {
    const chaptersDir = join(tempDir, ".swarm", "chapters");
    await mkdir(join(chaptersDir, "0001"), { recursive: true });
    await writeFile(
      join(chaptersDir, "0001", "meta.json"),
      JSON.stringify({ title: "Mixed invisibles" }),
    );
    // BOM | 主 | 角 | ZWJ | 抵 | 达 | BEL. Visible CJK = 4.
    await writeFile(
      join(chaptersDir, "0001", "text.md"),
      "﻿主角‍抵达",
    );

    const document = await migrateFromLegacy(tempDir, "book-1", "Test Book", []);
    const [chapter] = getChapters(document);

    expect(chapter.wordCount).toBe(4);
  });

  // bela #448/#452 review finding: keep stat-based existence and
  // read-success separate. When text.md exists per stat but cannot be
  // read at this moment (permission, lock, race), preserve the legacy
  // "file exists => completed" signal and just skip derivation. Old
  // hasChapterText only statted, so the prior behavior was completed
  // with whatever meta.wordCount or 0 — we must not regress that.
  // Skipped if running as root because chmod 000 doesn't restrict
  // root reads, which would defeat the simulation.
  const skipAsRoot = typeof process.getuid === "function" && process.getuid() === 0;
  it.skipIf(skipAsRoot)(
    "preserves completed status with wordCount 0 when text.md exists but is unreadable",
    async () => {
      const chaptersDir = join(tempDir, ".swarm", "chapters");
      await mkdir(join(chaptersDir, "0001"), { recursive: true });
      await writeFile(
        join(chaptersDir, "0001", "meta.json"),
        JSON.stringify({ title: "Locked chapter" }),
      );
      const textPath = join(chaptersDir, "0001", "text.md");
      await writeFile(textPath, "some completed prose 一二三");
      // Strip all read permission so readFile EACCES while stat still
      // succeeds. WSL /tmp (ext4) honors this for non-root users.
      await chmod(textPath, 0);

      try {
        const document = await migrateFromLegacy(tempDir, "book-1", "Test Book", []);
        const [chapter] = getChapters(document);
        // File existed per stat → preserve legacy completion signal.
        expect(chapter.contentStatus).toBe("completed");
        // Couldn't read body → derivation skipped, meta lacks
        // wordCount → 0. Matches pre-Fix-A behavior for this edge.
        expect(chapter.wordCount).toBe(0);
      } finally {
        // Restore perms so afterEach rm can clean up cleanly.
        await chmod(textPath, 0o644);
      }
    },
  );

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
