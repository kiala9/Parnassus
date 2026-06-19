import { describe, expect, it } from "vitest";
import { emptyRuntimeState, type ChapterSummary, type OutlineDocument, type OutlineNode } from "@muses/writing-contracts";
import { createEmptyOutlineDocument } from "./outline-defaults.js";
import { backfillOutlineSummaries, readOutlineSummaries, writeApprovedSummariesToOutline } from "./summary-backfill.js";

function summary(chapter: number, overrides: Partial<ChapterSummary> = {}): ChapterSummary {
  return {
    chapter,
    title: `Chapter ${chapter}`,
    characters: [`C${chapter}`],
    events: `events ${chapter}`,
    kind: "chapter",
    ...overrides,
  };
}

function consolidated(chapter: number, start: number, end: number, title = `Consolidated ${start}-${end}`): ChapterSummary {
  return summary(chapter, {
    title,
    kind: "consolidated",
    coversRange: { start, end },
  });
}

function withChapter(doc: OutlineDocument, id: string, pipelineChapter: number, aiSummary?: ChapterSummary): OutlineDocument {
  const now = "2026-06-19T00:00:00.000Z";
  const root = doc.nodes[doc.rootId]!;
  const node: OutlineNode = {
    id,
    type: "chapter",
    version: 0,
    title: `Node ${pipelineChapter}`,
    synopsis: {
      synopsisTemplate: "chapter-default",
      summary: "author synopsis",
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: "human_draft",
    },
    contentStatus: "planned",
    provenance: { source: "human" },
    children: [],
    pipelineChapter,
    wordCount: 0,
    ...(aiSummary ? { aiSummary } : {}),
    createdAt: now,
    updatedAt: now,
  };
  return {
    ...doc,
    nodes: {
      ...doc.nodes,
      [doc.rootId]: { ...root, children: [...root.children, id] },
      [id]: node,
    },
  };
}

function baseDoc(): OutlineDocument {
  return createEmptyOutlineDocument("book-1", "Book");
}

describe("backfillOutlineSummaries", () => {
  it("backfills chapter summaries into matching outline nodes", () => {
    const doc = withChapter(baseDoc(), "ch-1", 1);
    const state = { ...emptyRuntimeState(), summaries: [summary(1)] };

    const result = backfillOutlineSummaries(doc, state);

    expect(result.doc.nodes["ch-1"]?.aiSummary?.chapter).toBe(1);
    expect(result.migrated).toBe(1);
    expect(result.orphans).toEqual([]);
    expect(doc.nodes["ch-1"]?.aiSummary).toBeUndefined();
    expect(result.doc.nodes["ch-1"]?.synopsis.summary).toBe("author synopsis");
  });

  it("does not overwrite existing node aiSummary", () => {
    const existing = summary(1, { title: "Existing" });
    const doc = withChapter(baseDoc(), "ch-1", 1, existing);
    const state = { ...emptyRuntimeState(), summaries: [summary(1, { title: "Runtime" })] };

    const result = backfillOutlineSummaries(doc, state);

    expect(result.doc.nodes["ch-1"]?.aiSummary?.title).toBe("Existing");
    expect(result.migrated).toBe(0);
  });

  it("backfills consolidation summaries into document-level summaries", () => {
    const doc = withChapter(baseDoc(), "ch-1", 1);
    const item = consolidated(3, 1, 3);
    const state = { ...emptyRuntimeState(), summaries: [item] };

    const result = backfillOutlineSummaries(doc, state);

    expect(result.doc.consolidationSummaries).toEqual([item]);
    expect(result.migrated).toBe(1);
  });

  it("routes orphan chapter summaries into consolidationSummaries and returns diagnostics", () => {
    const doc = withChapter(baseDoc(), "ch-1", 1);
    const orphan = summary(2, { title: "Orphan" });
    const state = { ...emptyRuntimeState(), summaries: [orphan] };

    const result = backfillOutlineSummaries(doc, state);

    expect(result.doc.consolidationSummaries).toEqual([orphan]);
    expect(result.orphans).toEqual([orphan]);
    expect(result.migrated).toBe(1);
  });

  it("handles mixed chapter, consolidation, and orphan summaries", () => {
    const doc = withChapter(baseDoc(), "ch-1", 1);
    const chapter = summary(1);
    const rollup = consolidated(3, 1, 3);
    const orphan = summary(4, { title: "Orphan 4" });
    const state = { ...emptyRuntimeState(), summaries: [chapter, rollup, orphan] };

    const result = backfillOutlineSummaries(doc, state);

    expect(result.doc.nodes["ch-1"]?.aiSummary).toEqual(chapter);
    expect(result.doc.consolidationSummaries).toEqual([rollup, orphan]);
    expect(result.orphans).toEqual([orphan]);
    expect(result.migrated).toBe(3);
  });

  it("deduplicates consolidation summaries by kind, chapter, and covered range", () => {
    const doc = { ...baseDoc(), consolidationSummaries: [consolidated(10, 1, 10, "Old")] };
    const replacement = consolidated(10, 1, 10, "Replacement");
    const adjacent = consolidated(10, 2, 10, "Adjacent");
    const state = { ...emptyRuntimeState(), summaries: [replacement, adjacent] };

    const result = backfillOutlineSummaries(doc, state);

    expect(result.doc.consolidationSummaries?.map((item) => item.title)).toEqual(["Replacement", "Adjacent"]);
    expect(result.migrated).toBe(2);
  });
});

describe("readOutlineSummaries", () => {
  it("reads node aiSummary plus document consolidation summaries sorted by chapter", () => {
    const doc = {
      ...withChapter(
        withChapter(baseDoc(), "ch-2", 2, summary(2)),
        "ch-1",
        1,
        summary(1),
      ),
      consolidationSummaries: [consolidated(3, 1, 3)],
    };

    expect(readOutlineSummaries(doc).map((item) => item.chapter)).toEqual([1, 2, 3]);
  });

  it("returns an empty array for an outline with no summaries", () => {
    expect(readOutlineSummaries(baseDoc())).toEqual([]);
  });
});

describe("writeApprovedSummariesToOutline", () => {
  it("writes approved chapter and consolidation deltas without mixing the sources", () => {
    const doc = withChapter(baseDoc(), "ch-1", 1);
    const chapterSummary = summary(1, { title: "Approved chapter" });
    const rollup = consolidated(10, 1, 10, "Approved rollup");

    const result = writeApprovedSummariesToOutline(
      doc,
      { chapter: 1, summaryAppends: [chapterSummary], notes: [] },
      { chapter: 10, summaryConsolidations: [{ removeChapters: [1], appendSummary: rollup }], notes: [] },
    );

    expect(result.doc.nodes["ch-1"]?.aiSummary).toEqual(chapterSummary);
    expect(result.doc.consolidationSummaries).toEqual([rollup]);
    expect(result.orphans).toEqual([]);
    expect(result.migrated).toBe(2);
  });

  it("does not block chapter approval when the chapter summary has no matching node", () => {
    const doc = baseDoc();
    const chapterSummary = summary(5, { title: "No matching node" });

    const result = writeApprovedSummariesToOutline(
      doc,
      { chapter: 5, summaryAppends: [chapterSummary], notes: [] },
    );

    expect(result.doc.consolidationSummaries).toEqual([chapterSummary]);
    expect(result.orphans).toEqual([chapterSummary]);
    expect(result.migrated).toBe(1);
  });

  it("overwrites an existing node aiSummary with the approved chapter summary", () => {
    const existing = summary(1, { title: "Existing approved summary" });
    const replacement = summary(1, { title: "Replacement approved summary" });
    const doc = withChapter(baseDoc(), "ch-1", 1, existing);

    const result = writeApprovedSummariesToOutline(
      doc,
      { chapter: 1, summaryAppends: [replacement], notes: [] },
    );

    expect(result.doc.nodes["ch-1"]?.aiSummary).toEqual(replacement);
    expect(result.migrated).toBe(1);
    expect(doc.nodes["ch-1"]?.aiSummary).toEqual(existing);
  });
});
