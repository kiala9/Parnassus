import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { OutlineDocument, OutlineNode } from "@muses/writing-contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createEmptyOutlineDocument } from "./outline-defaults.js";
import { addPlan, certifySynopsis, createNode, getChildren } from "./outline-manager.js";
import { loadOutline, saveOutline } from "./outline-store.js";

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
