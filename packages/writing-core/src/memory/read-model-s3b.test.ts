import { describe, expect, it } from "vitest";
import { emptyRuntimeState, type ChapterSummary, type CodexEntry, type OutlineDocument, type OutlineNode, type RuntimeState } from "@muses/writing-contracts";
import { createEmptyOutlineDocument } from "../outline/outline-defaults.js";
import { readOutlineSummaries } from "../outline/summary-backfill.js";
import { buildNarrativeReadModel } from "./read-model.js";

const ts = "2026-06-20T00:00:00.000Z";

function summary(chapter: number, title: string, overrides: Partial<ChapterSummary> = {}): ChapterSummary {
  return {
    chapter,
    title,
    characters: [],
    events: `${title} events`,
    kind: "chapter",
    ...overrides,
  };
}

function stateWithSummary(): RuntimeState {
  const state = emptyRuntimeState();
  state.summaries = [summary(1, "legacy summary")];
  return state;
}

function codexEntries(): CodexEntry[] {
  return [{
    id: "codex:character:lin",
    kind: "character",
    name: "林烬",
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "migrated",
    legacyKeys: ["characters/lin"],
    createdAt: ts,
    updatedAt: ts,
    data: {
      role: "protagonist",
      knownInfo: [],
      unknownInfo: [],
    },
  }];
}

function withChapter(doc: OutlineDocument, id: string, pipelineChapter: number, aiSummary?: ChapterSummary): OutlineDocument {
  const root = doc.nodes[doc.rootId]!;
  const node: OutlineNode = {
    id,
    type: "chapter",
    version: 0,
    title: `Chapter ${pipelineChapter}`,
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
    ...(aiSummary ? { aiSummary } : {}),
    createdAt: ts,
    updatedAt: ts,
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

function outlineWithSummaries(): OutlineDocument {
  return {
    ...withChapter(
      withChapter(createEmptyOutlineDocument("book-1", "Book"), "ch-1", 1, summary(1, "outline one")),
      "ch-2",
      2,
      summary(2, "outline two"),
    ),
    consolidationSummaries: [
      summary(3, "outline rollup", { kind: "consolidated", coversRange: { start: 1, end: 3 } }),
    ],
  };
}

describe("buildNarrativeReadModel S3b summaries source", () => {
  it("uses outline summaries when codexSeeded=true and outlineDocument has summaries", () => {
    const state = stateWithSummary();
    state.codexSeeded = true;
    const outlineDocument = outlineWithSummaries();

    const readModel = buildNarrativeReadModel({ state, codexEntries: codexEntries(), outlineDocument });

    expect(readModel.summaries).toEqual(readOutlineSummaries(outlineDocument));
    expect(readModel.summaries.map((item) => item.title)).toEqual(["outline one", "outline two", "outline rollup"]);
    expect(readModel.summaries.map((item) => item.title)).not.toContain("legacy summary");
  });

  it("falls back to RuntimeState summaries when codexSeeded=true and outlineDocument has no summaries", () => {
    const state = stateWithSummary();
    state.codexSeeded = true;
    const outlineDocument = createEmptyOutlineDocument("book-1", "Book");

    const readModel = buildNarrativeReadModel({ state, codexEntries: codexEntries(), outlineDocument });

    expect(readModel.summaries).toBe(state.summaries);
  });

  it("falls back to RuntimeState summaries when codexSeeded=true and outlineDocument is missing", () => {
    const state = stateWithSummary();
    state.codexSeeded = true;

    const readModel = buildNarrativeReadModel({ state, codexEntries: codexEntries() });

    expect(readModel.summaries).toBe(state.summaries);
  });

  it("keeps RuntimeState summaries when codexSeeded=false even if outlineDocument has summaries", () => {
    const state = stateWithSummary();
    const outlineDocument = outlineWithSummaries();

    const readModel = buildNarrativeReadModel({ state, outlineDocument });

    expect(readModel.summaries).toBe(state.summaries);
    expect(readModel.summaries.map((item) => item.title)).toEqual(["legacy summary"]);
  });

  it("keeps RuntimeState summaries when codexSeeded=false and outlineDocument is missing", () => {
    const state = stateWithSummary();

    const readModel = buildNarrativeReadModel({ state });

    expect(readModel.summaries).toBe(state.summaries);
  });

  it("does not merge legacy and outline summaries when outline summaries exist", () => {
    const state = stateWithSummary();
    state.codexSeeded = true;
    const outlineDocument = withChapter(createEmptyOutlineDocument("book-1", "Book"), "ch-5", 5, summary(5, "outline only"));

    const readModel = buildNarrativeReadModel({ state, codexEntries: codexEntries(), outlineDocument });

    expect(readModel.summaries).toEqual([summary(5, "outline only")]);
    expect(readModel.summaries).toHaveLength(1);
  });
});
