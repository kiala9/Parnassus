import { describe, expect, it } from "vitest";
import type { OutlineDocument, OutlineNode } from "@muses/writing-contracts";

import { createEmptyOutlineDocument } from "./outline-defaults.js";
import { createNode } from "./outline-manager.js";
import { deriveChapterNumberProbe } from "./derive-chapter-probe.js";

function makeNodeInput(
  type: OutlineNode["type"],
  title: string,
  pipelineChapter?: number,
): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
  return {
    type,
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: type === "volume" ? "volume-default" : "chapter-default",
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

function chapter(title: string, pipelineChapter?: number): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
  return makeNodeInput("chapter", title, pipelineChapter);
}

function addRootChapter(
  doc: OutlineDocument,
  title: string,
  pipelineChapter?: number,
): { doc: OutlineDocument; nodeId: string } {
  const updated = createNode(doc, doc.rootId, chapter(title, pipelineChapter));
  const nodeId = updated.nodes[updated.rootId].children.at(-1);
  if (!nodeId) {
    throw new Error("missing created node");
  }
  return { doc: updated, nodeId };
}

describe("deriveChapterNumberProbe", () => {
  it("returns high confidence from a unique Arabic chapter title", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    ({ doc } = addRootChapter(doc, "第1章 已有", 1));
    const created = addRootChapter(doc, "第2章 镜中门");

    const probe = deriveChapterNumberProbe(created.doc, created.nodeId);

    expect(probe).toMatchObject({
      candidate: 2,
      confidence: "high",
      conflict: false,
      signals: { title: 2, ordinal: 2, neighborLo: 1 },
    });
  });

  it("parses common Chinese numerals in chapter titles", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    ({ doc } = addRootChapter(doc, "第一章 已有", 1));
    const created = addRootChapter(doc, "第十二章 风起");

    const probe = deriveChapterNumberProbe(created.doc, created.nodeId);

    expect(probe.candidate).toBe(12);
    expect(probe.confidence).toBe("high");
    expect(probe.conflict).toBe(false);
    expect(probe.signals.title).toBe(12);
  });

  it("keeps a valid unique title high when ordinal differs", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    ({ doc } = addRootChapter(doc, "序章"));
    ({ doc } = addRootChapter(doc, "第1章 已有", 1));
    const created = addRootChapter(doc, "第4章 插章");

    const probe = deriveChapterNumberProbe(created.doc, created.nodeId);

    expect(probe.candidate).toBe(4);
    expect(probe.confidence).toBe("high");
    expect(probe.conflict).toBe(false);
    expect(probe.signals).toMatchObject({ title: 4, ordinal: 3, neighborLo: 1 });
  });

  it("returns low confidence for the unique empty slot between numbered neighbors", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    ({ doc } = addRootChapter(doc, "第1章 已有", 1));
    const middle = addRootChapter(doc, "镜中门");
    ({ doc } = addRootChapter(middle.doc, "第3章 已有", 3));

    const probe = deriveChapterNumberProbe(doc, middle.nodeId);

    expect(probe).toMatchObject({
      candidate: 2,
      confidence: "low",
      conflict: false,
      signals: { ordinal: 2, neighborLo: 1, neighborHi: 3 },
    });
  });

  it("returns conflict when the title violates an existing neighbor boundary", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    ({ doc } = addRootChapter(doc, "第5章 已有", 5));
    const created = addRootChapter(doc, "第4章 倒序");

    const probe = deriveChapterNumberProbe(created.doc, created.nodeId);

    expect(probe.candidate).toBeUndefined();
    expect(probe.confidence).toBe("none");
    expect(probe.conflict).toBe(true);
    expect(probe.signals).toMatchObject({ title: 4, ordinal: 2, neighborLo: 5 });
  });

  it("returns conflict when the title chapter number is already occupied", () => {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    ({ doc } = addRootChapter(doc, "第2章 已有", 2));
    const created = addRootChapter(doc, "第2章 重复");

    const probe = deriveChapterNumberProbe(created.doc, created.nodeId);

    expect(probe.candidate).toBeUndefined();
    expect(probe.confidence).toBe("none");
    expect(probe.conflict).toBe(true);
    expect(probe.signals.title).toBe(2);
  });

  it("returns none for unnumbered prologue-like titles without constraining neighbors", () => {
    const doc = createEmptyOutlineDocument("book-1", "Test Book");
    const created = addRootChapter(doc, "楔子");

    const probe = deriveChapterNumberProbe(created.doc, created.nodeId);

    expect(probe.candidate).toBeUndefined();
    expect(probe.confidence).toBe("none");
    expect(probe.conflict).toBe(false);
    expect(probe.signals).toEqual({ ordinal: 1 });
  });
});
