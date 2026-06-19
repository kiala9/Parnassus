import type { ChapterSummary, OutlineDocument, RuntimeState, RuntimeStateDelta } from "@muses/writing-contracts";
import { findByPipelineChapter } from "./outline-manager.js";

export interface OutlineSummaryWriteResult {
  readonly doc: OutlineDocument;
  readonly orphans: ChapterSummary[];
  readonly migrated: number;
}

function summaryKey(summary: ChapterSummary): string {
  const range = summary.coversRange;
  return `${summary.kind ?? "chapter"}:${summary.chapter}:${range?.start ?? ""}:${range?.end ?? ""}`;
}

function upsertSummary(
  summaries: readonly ChapterSummary[],
  summary: ChapterSummary,
): { summaries: ChapterSummary[]; changed: boolean } {
  const key = summaryKey(summary);
  const next = [...summaries];
  const index = next.findIndex((item) => summaryKey(item) === key);
  if (index >= 0) {
    next[index] = summary;
    return { summaries: next, changed: true };
  }
  next.push(summary);
  return { summaries: next, changed: true };
}

function writeChapterSummary(
  doc: OutlineDocument,
  summary: ChapterSummary,
  options: { overwriteExisting: boolean },
): { doc: OutlineDocument; orphan?: ChapterSummary; migrated: number } {
  const node = findByPipelineChapter(doc, summary.chapter);
  if (!node) {
    const existing = doc.consolidationSummaries ?? [];
    const updated = upsertSummary(existing, summary);
    return {
      doc: { ...doc, consolidationSummaries: updated.summaries },
      orphan: summary,
      migrated: updated.changed ? 1 : 0,
    };
  }

  if (node.aiSummary && !options.overwriteExisting) {
    return { doc, migrated: 0 };
  }

  return {
    doc: {
      ...doc,
      nodes: {
        ...doc.nodes,
        [node.id]: { ...node, aiSummary: summary },
      },
    },
    migrated: 1,
  };
}

function writeDocumentSummary(
  doc: OutlineDocument,
  summary: ChapterSummary,
): { doc: OutlineDocument; migrated: number } {
  const existing = doc.consolidationSummaries ?? [];
  const updated = upsertSummary(existing, summary);
  return {
    doc: { ...doc, consolidationSummaries: updated.summaries },
    migrated: updated.changed ? 1 : 0,
  };
}

/** Backfill old RuntimeState.summaries into OutlineDocument. Idempotent: only fills empty node.aiSummary, never overwrites. */
export function backfillOutlineSummaries(doc: OutlineDocument, state: RuntimeState): OutlineSummaryWriteResult {
  let current = doc;
  const orphans: ChapterSummary[] = [];
  let migrated = 0;

  for (const summary of state.summaries) {
    if (summary.kind === "consolidated" || summary.coversRange) {
      const result = writeDocumentSummary(current, summary);
      current = result.doc;
      migrated += result.migrated;
      continue;
    }

    const result = writeChapterSummary(current, summary, { overwriteExisting: false });
    current = result.doc;
    migrated += result.migrated;
    if (result.orphan) {
      orphans.push(result.orphan);
      console.warn("[outline] orphan chapter summary backfilled to consolidationSummaries", {
        chapter: result.orphan.chapter,
        title: result.orphan.title,
      });
    }
  }

  return { doc: current, orphans, migrated };
}

/** Read all ChapterSummary[] from OutlineDocument (node.aiSummary + document.consolidationSummaries). */
export function readOutlineSummaries(doc: OutlineDocument): ChapterSummary[] {
  return [
    ...Object.values(doc.nodes)
      .map((node) => node.aiSummary)
      .filter((summary): summary is ChapterSummary => summary !== undefined),
    ...(doc.consolidationSummaries ?? []),
  ].sort((a, b) => a.chapter - b.chapter);
}

/** Persist approved summaries to outline without changing RuntimeState summary compatibility writes. */
export function writeApprovedSummariesToOutline(
  doc: OutlineDocument,
  chapterDelta?: RuntimeStateDelta,
  consolidationDelta?: RuntimeStateDelta,
): OutlineSummaryWriteResult {
  let current = doc;
  const orphans: ChapterSummary[] = [];
  let migrated = 0;

  for (const summary of chapterDelta?.summaryAppends ?? []) {
    const result = writeChapterSummary(current, summary, { overwriteExisting: true });
    current = result.doc;
    migrated += result.migrated;
    if (result.orphan) {
      orphans.push(result.orphan);
      console.warn("[outline] approved chapter summary has no matching outline node", {
        chapter: result.orphan.chapter,
        title: result.orphan.title,
      });
    }
  }

  for (const consolidation of consolidationDelta?.summaryConsolidations ?? []) {
    const result = writeDocumentSummary(current, consolidation.appendSummary);
    current = result.doc;
    migrated += result.migrated;
  }

  return { doc: current, orphans, migrated };
}
