import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { OutlineDocumentSchema } from "@muses/writing-contracts";
import type { OutlineDocument, OutlineNode } from "@muses/writing-contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createEmptyOutlineDocument } from "./outline-defaults.js";
import { addPlan, certifySynopsis, createNode, getChildren } from "./outline-manager.js";
import { loadOutline, reconcileDeletedChapters, repairChapterWordCounts, saveOutline } from "./outline-store.js";

function makeChapterInput(title: string, pipelineChapter: number): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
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
    pipelineChapter,
    wordCount: 0,
  };
}

function makeVolumeInput(title: string): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
  return {
    type: "volume",
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: "volume-default",
      summary: "",
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: "human_draft",
    },
    contentStatus: "planned",
    provenance: { source: "human" },
    children: [],
    wordCount: 0,
  };
}

function makeDocument(): OutlineDocument {
  return createEmptyOutlineDocument("book-1", "Test Book");
}

function makeDocumentWithRecords(): OutlineDocument {
  const doc = makeDocument();
  const withChapter = createNode(doc, doc.rootId, makeChapterInput("Chapter 1", 1));
  const chapter = getChildren(withChapter, withChapter.rootId)[0];
  const withPlan = addPlan(withChapter, chapter.id, {
    nodeId: chapter.id,
    memo: "plan memo",
    goal: "draft a focused opening",
    threadRefs: ["thread-1"],
    status: "approved",
    derivedFromNodeVersion: chapter.version,
    resolvedCodexSnapshot: { entry: "value" },
    usedContext: {
      bibleSections: ["cast"],
      codexEntryIds: ["entry-1"],
      neighborNodes: [{ nodeId: withChapter.rootId, version: withChapter.nodes[withChapter.rootId].version }],
      chapterSummaries: [{ nodeId: chapter.id, hash: "hash-1" }],
    },
    source: "planner",
  });

  return certifySynopsis(withPlan, chapter.id, "editor", "ready");
}

describe("OutlineStore", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-outline-"));
  });

  afterEach(() => {
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors from transient file locks.
    }
  });

  it("returns null when outline.json is missing", async () => {
    await expect(loadOutline(tmp)).resolves.toBeNull();
  });

  it("saves and loads an OutlineDocument", async () => {
    const doc = makeDocument();

    await saveOutline(tmp, doc);

    await expect(loadOutline(tmp)).resolves.toEqual(doc);
  });

  it("creates .swarm when saving to a fresh book root", async () => {
    await saveOutline(tmp, makeDocument());

    expect(existsSync(path.join(tmp, ".swarm"))).toBe(true);
    expect(existsSync(path.join(tmp, ".swarm", "outline.json"))).toBe(true);
  });

  it("validates before writing and leaves no outline file for invalid new documents", async () => {
    const invalidDoc = { ...makeDocument(), rootId: "missing-root" };

    await expect(saveOutline(tmp, invalidDoc)).rejects.toThrow();

    expect(existsSync(path.join(tmp, ".swarm", "outline.json"))).toBe(false);
  });

  it("validates before writing and does not overwrite an existing outline with invalid documents", async () => {
    const validDoc = makeDocument();
    await saveOutline(tmp, validDoc);
    const outlinePath = path.join(tmp, ".swarm", "outline.json");
    const before = readFileSync(outlinePath, "utf-8");
    const invalidDoc = { ...validDoc, rootId: "missing-root" };

    await expect(saveOutline(tmp, invalidDoc)).rejects.toThrow();

    expect(readFileSync(outlinePath, "utf-8")).toBe(before);
  });

  it("preserves nodes and records after save and load", async () => {
    const doc = makeDocumentWithRecords();

    await saveOutline(tmp, doc);
    const loaded = await loadOutline(tmp);

    expect(loaded?.nodes).toEqual(doc.nodes);
    expect(loaded?.plans).toEqual(doc.plans);
    expect(loaded?.certifications).toEqual(doc.certifications);
    expect(loaded?.codexLinks).toEqual(doc.codexLinks);
  });

  it("rejects invalid JSON on load", async () => {
    const swarmDir = path.join(tmp, ".swarm");
    mkdirSync(swarmDir, { recursive: true });
    writeFileSync(path.join(swarmDir, "outline.json"), "{invalid", "utf-8");

    await expect(loadOutline(tmp)).rejects.toThrow();
  });

  it("rejects invalid outline documents on load", async () => {
    const swarmDir = path.join(tmp, ".swarm");
    mkdirSync(swarmDir, { recursive: true });
    writeFileSync(
      path.join(swarmDir, "outline.json"),
      JSON.stringify({ ...makeDocument(), rootId: "missing-root" }, null, 2),
      "utf-8",
    );

    await expect(loadOutline(tmp)).rejects.toThrow();
  });
});

// Post-load repair for outlines migrated before Fix A (422eada4).
// Old migration left completed chapters with wordCount=0 because it
// didn't derive from text.md. repairChapterWordCounts re-derives on
// load. Reuses countLegacyChapterWords from outline-migration.ts so
// the counting semantics are identical to a fresh migration.
describe("repairChapterWordCounts", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-outline-repair-"));
  });

  afterEach(() => {
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors from transient file locks.
    }
  });

  function makeCompletedChapter(
    doc: OutlineDocument,
    chapter: number,
    title: string,
    wordCount = 0,
  ): OutlineDocument {
    return createNode(doc, doc.rootId, {
      ...makeChapterInput(title, chapter),
      contentStatus: "completed",
      wordCount,
    });
  }

  function writeChapterText(chapter: number, body: string, dirName?: string): void {
    const name = dirName ?? String(chapter).padStart(4, "0");
    const dir = path.join(tmp, ".swarm", "chapters", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "text.md"), body, "utf-8");
  }

  // Same fixture as outline-migration.test.ts: 12 countable code points
  // after stripping whitespace + punctuation/symbols.
  const FIXTURE_BODY = "「他笑了。」 Hello, 世界！\n42";
  const FIXTURE_WORD_COUNT = 12;

  it("derives wordCount from text.md for completed chapters with wordCount=0", async () => {
    let doc = makeDocument();
    doc = makeCompletedChapter(doc, 1, "Chapter 1");
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const result = await repairChapterWordCounts(tmp, loaded);

    expect(result.repaired).toBe(1);
    const chapter = getChildren(result.document, result.document.rootId)[0];
    expect(chapter.wordCount).toBe(FIXTURE_WORD_COUNT);
    expect(chapter.contentStatus).toBe("completed");
  });

  it("creates missing completed chapter nodes from chapter text during repair", async () => {
    let doc = makeDocument();
    doc = createNode(doc, doc.rootId, makeVolumeInput("第一卷"));
    const volumeId = doc.nodes[doc.rootId].children[0];
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const result = await repairChapterWordCounts(tmp, loaded);
    const createdId = volumeId ? result.document.nodes[volumeId]?.children[0] : undefined;
    const created = createdId ? result.document.nodes[createdId] : undefined;

    expect(result.repaired).toBe(1);
    expect(created).toMatchObject({
      type: "chapter",
      title: "第1章",
      contentStatus: "completed",
      pipelineChapter: 1,
      wordCount: FIXTURE_WORD_COUNT,
    });
    expect(OutlineDocumentSchema.safeParse(result.document).success).toBe(true);
  });

  it("is idempotent: a second repair pass touches nothing", async () => {
    let doc = makeDocument();
    doc = makeCompletedChapter(doc, 1, "Chapter 1");
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const first = await repairChapterWordCounts(tmp, loaded);
    expect(first.repaired).toBe(1);

    const second = await repairChapterWordCounts(tmp, first.document);
    expect(second.repaired).toBe(0);
    expect(second.document).toBe(first.document);
  });

  it("leaves chapters with wordCount > 0 untouched", async () => {
    let doc = makeDocument();
    doc = makeCompletedChapter(doc, 1, "Chapter 1", 5000);
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const result = await repairChapterWordCounts(tmp, loaded);

    expect(result.repaired).toBe(0);
    const chapter = getChildren(result.document, result.document.rootId)[0];
    expect(chapter.wordCount).toBe(5000);
  });

  it("skips planned chapters even when text.md exists", async () => {
    let doc = makeDocument();
    doc = createNode(doc, doc.rootId, makeChapterInput("Planned", 1));
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const result = await repairChapterWordCounts(tmp, loaded);

    expect(result.repaired).toBe(0);
    const chapter = getChildren(result.document, result.document.rootId)[0];
    expect(chapter.wordCount).toBe(0);
    expect(chapter.contentStatus).toBe("planned");
  });

  it("skips chapters with no text.md on disk", async () => {
    let doc = makeDocument();
    doc = makeCompletedChapter(doc, 1, "No text");
    await saveOutline(tmp, doc);

    const loaded = (await loadOutline(tmp))!;
    const result = await repairChapterWordCounts(tmp, loaded);

    expect(result.repaired).toBe(0);
    const chapter = getChildren(result.document, result.document.rootId)[0];
    expect(chapter.wordCount).toBe(0);
  });

  it("skips chapters without pipelineChapter", async () => {
    let doc = makeDocument();
    doc = createNode(doc, doc.rootId, {
      ...makeChapterInput("No chapter number", 1),
      pipelineChapter: undefined,
      contentStatus: "completed",
      wordCount: 0,
    });
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const result = await repairChapterWordCounts(tmp, loaded);

    expect(result.repaired).toBe(0);
  });

  it("falls back to unpadded chapter directory names (legacy data)", async () => {
    let doc = makeDocument();
    doc = makeCompletedChapter(doc, 7, "Chapter 7");
    await saveOutline(tmp, doc);
    // Legacy unpadded dir name — padded 0007 doesn't exist
    writeChapterText(7, FIXTURE_BODY, "7");

    const loaded = (await loadOutline(tmp))!;
    const result = await repairChapterWordCounts(tmp, loaded);

    expect(result.repaired).toBe(1);
    const chapter = getChildren(result.document, result.document.rootId)[0];
    expect(chapter.wordCount).toBe(FIXTURE_WORD_COUNT);
  });

  it("repairs multiple chapters in a single pass", async () => {
    let doc = makeDocument();
    doc = makeCompletedChapter(doc, 1, "Chapter 1");
    doc = makeCompletedChapter(doc, 2, "Chapter 2");
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);
    writeChapterText(2, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const result = await repairChapterWordCounts(tmp, loaded);

    expect(result.repaired).toBe(2);
    const chapters = getChildren(result.document, result.document.rootId);
    expect(chapters.map((c) => c.wordCount)).toEqual([FIXTURE_WORD_COUNT, FIXTURE_WORD_COUNT]);
  });

  it("does not write a derived count of 0 (punctuation-only text.md)", async () => {
    let doc = makeDocument();
    doc = makeCompletedChapter(doc, 1, "Punctuation only");
    await saveOutline(tmp, doc);
    writeChapterText(1, "   \n\t——「」。！　  ");

    const loaded = (await loadOutline(tmp))!;
    const result = await repairChapterWordCounts(tmp, loaded);

    expect(result.repaired).toBe(0);
    const chapter = getChildren(result.document, result.document.rootId)[0];
    expect(chapter.wordCount).toBe(0);
  });

  it("returns the same document reference when nothing is repaired", async () => {
    let doc = makeDocument();
    doc = makeCompletedChapter(doc, 1, "Already counted", 3000);
    await saveOutline(tmp, doc);

    const loaded = (await loadOutline(tmp))!;
    const result = await repairChapterWordCounts(tmp, loaded);

    expect(result.repaired).toBe(0);
    expect(result.document).toBe(loaded);
  });

  it("bumps document version and updatedAt when repairing", async () => {
    let doc = makeDocument();
    doc = makeCompletedChapter(doc, 1, "Chapter 1");
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const result = await repairChapterWordCounts(tmp, loaded);

    expect(result.document.version).toBe(loaded.version + 1);
    expect(Date.parse(result.document.updatedAt)).toBeGreaterThanOrEqual(
      Date.parse(loaded.updatedAt),
    );
  });

  it("bumps node version for repaired chapters", async () => {
    let doc = makeDocument();
    doc = makeCompletedChapter(doc, 1, "Chapter 1");
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const beforeChapter = getChildren(loaded, loaded.rootId)[0];
    const result = await repairChapterWordCounts(tmp, loaded);
    const afterChapter = getChildren(result.document, result.document.rootId)[0];

    expect(afterChapter.version).toBe(beforeChapter.version + 1);
  });

  it("produces a schema-valid document after repair", async () => {
    let doc = makeDocument();
    doc = makeCompletedChapter(doc, 1, "Chapter 1");
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const result = await repairChapterWordCounts(tmp, loaded);

    expect(OutlineDocumentSchema.safeParse(result.document).success).toBe(true);
  });
});

// Reverse reconciliation: a chapter node claiming written content
// (completed/drafted/revised) whose text.md no longer exists on disk is
// demoted back to planned so the Timeline/Kanban read model matches the
// book repo after a user deletes chapter files externally.
describe("reconcileDeletedChapters", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-outline-reconcile-"));
  });

  afterEach(() => {
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors from transient file locks.
    }
  });

  function makeChapterWithStatus(
    doc: OutlineDocument,
    chapter: number,
    title: string,
    contentStatus: OutlineNode["contentStatus"],
    wordCount = 4000,
  ): OutlineDocument {
    return createNode(doc, doc.rootId, {
      ...makeChapterInput(title, chapter),
      contentStatus,
      wordCount,
    });
  }

  function writeChapterText(chapter: number, body: string, dirName?: string): void {
    const name = dirName ?? String(chapter).padStart(4, "0");
    const dir = path.join(tmp, ".swarm", "chapters", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "text.md"), body, "utf-8");
  }

  const FIXTURE_BODY = "「他笑了。」 Hello, 世界！\n42";

  it("demotes a completed chapter whose text.md was deleted", async () => {
    let doc = makeDocument();
    doc = makeChapterWithStatus(doc, 1, "Kept", "completed");
    doc = makeChapterWithStatus(doc, 2, "Deleted", "completed");
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const result = await reconcileDeletedChapters(tmp, loaded);

    expect(result.demoted).toBe(1);
    const [kept, deleted] = getChildren(result.document, result.document.rootId);
    expect(kept).toMatchObject({ contentStatus: "completed", wordCount: 4000 });
    expect(deleted).toMatchObject({ contentStatus: "planned", wordCount: 0 });
  });

  it("demotes drafted and revised chapters whose text.md is gone", async () => {
    let doc = makeDocument();
    doc = makeChapterWithStatus(doc, 1, "Anchor", "completed");
    doc = makeChapterWithStatus(doc, 2, "Drafted", "drafted");
    doc = makeChapterWithStatus(doc, 3, "Revised", "revised");
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const result = await reconcileDeletedChapters(tmp, loaded);

    expect(result.demoted).toBe(2);
    const chapters = getChildren(result.document, result.document.rootId);
    expect(chapters.map((c) => c.contentStatus)).toEqual(["completed", "planned", "planned"]);
  });

  it("leaves planned chapters and chapters with text on disk untouched", async () => {
    let doc = makeDocument();
    doc = makeChapterWithStatus(doc, 1, "Written", "completed");
    doc = createNode(doc, doc.rootId, makeChapterInput("Planned", 2));
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const result = await reconcileDeletedChapters(tmp, loaded);

    expect(result.demoted).toBe(0);
    expect(result.document).toBe(loaded);
  });

  it("accepts legacy unpadded chapter directories as present", async () => {
    let doc = makeDocument();
    doc = makeChapterWithStatus(doc, 7, "Legacy dir", "completed");
    doc = makeChapterWithStatus(doc, 8, "Anchor", "completed");
    await saveOutline(tmp, doc);
    writeChapterText(7, FIXTURE_BODY, "7");
    writeChapterText(8, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const result = await reconcileDeletedChapters(tmp, loaded);

    expect(result.demoted).toBe(0);
  });

  it("skips entirely when no chapter text exists on disk (moved/corrupt book guard)", async () => {
    let doc = makeDocument();
    doc = makeChapterWithStatus(doc, 1, "Chapter 1", "completed");
    doc = makeChapterWithStatus(doc, 2, "Chapter 2", "completed");
    await saveOutline(tmp, doc);

    const loaded = (await loadOutline(tmp))!;
    const result = await reconcileDeletedChapters(tmp, loaded);

    expect(result.demoted).toBe(0);
    expect(result.document).toBe(loaded);
  });

  it("skips chapters without pipelineChapter", async () => {
    let doc = makeDocument();
    doc = makeChapterWithStatus(doc, 1, "Anchor", "completed");
    doc = createNode(doc, doc.rootId, {
      ...makeChapterInput("No number", 2),
      pipelineChapter: undefined,
      contentStatus: "completed",
      wordCount: 4000,
    });
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const result = await reconcileDeletedChapters(tmp, loaded);

    expect(result.demoted).toBe(0);
  });

  it("is idempotent: a second pass returns the same document reference", async () => {
    let doc = makeDocument();
    doc = makeChapterWithStatus(doc, 1, "Kept", "completed");
    doc = makeChapterWithStatus(doc, 2, "Deleted", "completed");
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const first = await reconcileDeletedChapters(tmp, loaded);
    expect(first.demoted).toBe(1);

    const second = await reconcileDeletedChapters(tmp, first.document);
    expect(second.demoted).toBe(0);
    expect(second.document).toBe(first.document);
  });

  it("bumps node and document versions and stays schema-valid", async () => {
    let doc = makeDocument();
    doc = makeChapterWithStatus(doc, 1, "Kept", "completed");
    doc = makeChapterWithStatus(doc, 2, "Deleted", "completed");
    await saveOutline(tmp, doc);
    writeChapterText(1, FIXTURE_BODY);

    const loaded = (await loadOutline(tmp))!;
    const before = getChildren(loaded, loaded.rootId)[1];
    const result = await reconcileDeletedChapters(tmp, loaded);
    const after = getChildren(result.document, result.document.rootId)[1];

    expect(result.document.version).toBe(loaded.version + 1);
    expect(after.version).toBe(before.version + 1);
    expect(Date.parse(result.document.updatedAt)).toBeGreaterThanOrEqual(Date.parse(loaded.updatedAt));
    expect(OutlineDocumentSchema.safeParse(result.document).success).toBe(true);
  });
});
