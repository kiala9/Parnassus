import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { OutlineDocumentSchema } from "@muses/writing-contracts";
import type { OutlineDocument, OutlineNode } from "@muses/writing-contracts";

import { countLegacyChapterWords, readChapterText } from "./outline-migration.js";
import { applyChapterApproval } from "./outline-bridge.js";
import { findByPipelineChapter } from "./outline-manager.js";

const OUTLINE_FILE = "outline.json";

function swarmDir(bookRoot: string): string {
  return path.join(bookRoot, ".swarm");
}

function outlinePath(bookRoot: string): string {
  return path.join(swarmDir(bookRoot), OUTLINE_FILE);
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function tempOutlinePath(dir: string): string {
  return path.join(
    dir,
    `.tmp-${OUTLINE_FILE}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );
}

export async function loadOutline(bookRoot: string): Promise<OutlineDocument | null> {
  let raw: string;
  try {
    raw = await readFile(outlinePath(bookRoot), "utf-8");
  } catch (error) {
    if (isMissingFile(error)) {
      return null;
    }
    throw error;
  }

  return OutlineDocumentSchema.parse(JSON.parse(raw));
}

export async function saveOutline(bookRoot: string, doc: OutlineDocument): Promise<void> {
  const parsed = OutlineDocumentSchema.parse(doc);
  const dir = swarmDir(bookRoot);
  const target = outlinePath(bookRoot);
  const temp = tempOutlinePath(dir);

  await mkdir(dir, { recursive: true });
  try {
    await writeFile(temp, `${JSON.stringify(parsed, null, 2)}\n`, "utf-8");
    await rename(temp, target);
  } catch (error) {
    try {
      await rm(temp, { force: true });
    } catch {
      // Best-effort cleanup only; preserve the original write or rename failure.
    }
    throw error;
  }
}

// Post-load repair for outlines migrated before Fix A (422eada4).
// The old migration path didn't derive wordCount from text.md, so
// completed chapters were saved with wordCount=0. Since migration only
// runs when outline.json is absent, the fix never reached existing docs.
//
// This function scans chapter nodes for the (completed, wordCount=0)
// signal and re-derives from .swarm/chapters/NNNN/text.md. It also
// repairs pipeline-direct chapters that have text.md on disk but no
// outline node, so the Timeline/Kanban read model can catch up after
// an older run completed outside the outline workflow.
//
// Idempotent: only touches completed+wordCount=0 nodes, and only
// writes when derivation yields >0. A chapter already repaired
// (wordCount>0), one with no readable text.md, or one whose text.md
// yields 0 countable code points is left alone — so a second pass is
// a no-op and returns the same document reference.
export async function repairChapterWordCounts(
  bookRoot: string,
  document: OutlineDocument,
): Promise<{ document: OutlineDocument; repaired: number }> {
  let repaired = 0;
  let current = document;
  const nodes: Record<string, OutlineNode> = { ...document.nodes };

  const prevMs = Date.parse(document.updatedAt);
  const nowMs = Date.now();
  const now = !Number.isNaN(prevMs) && nowMs <= prevMs
    ? new Date(prevMs + 1).toISOString()
    : new Date(nowMs).toISOString();

  for (const [nodeId, node] of Object.entries(document.nodes)) {
    if (node.type !== "chapter") continue;
    if (node.contentStatus !== "completed") continue;
    if (node.wordCount !== 0) continue;
    if (node.pipelineChapter === undefined) continue;

    const text = await readChapterTextForNumber(bookRoot, node.pipelineChapter);

    if (text.body === null) continue;

    const derived = countLegacyChapterWords(text.body);
    if (derived === 0) continue;

    nodes[nodeId] = {
      ...node,
      wordCount: derived,
      version: node.version + 1,
      updatedAt: now,
    };
    repaired++;
  }

  if (repaired > 0) {
    current = OutlineDocumentSchema.parse({
      ...document,
      nodes,
      version: document.version + 1,
      updatedAt: now,
    });
  }

  const hasUnnumberedChapter = Object.values(current.nodes).some(
    (node) => node.type === "chapter" && node.pipelineChapter === undefined,
  );
  if (!hasUnnumberedChapter) {
    for (const chapter of await discoverChapterTextNumbers(bookRoot)) {
      if (findByPipelineChapter(current, chapter)) continue;

      const text = await readChapterTextForNumber(bookRoot, chapter);
      if (text.body === null) continue;

      const derived = countLegacyChapterWords(text.body);
      if (derived === 0) continue;

      current = applyChapterApproval(current, chapter, derived, { createIfMissing: true });
      repaired++;
    }
  }

  if (repaired === 0) {
    return { document, repaired: 0 };
  }

  return { document: OutlineDocumentSchema.parse(current), repaired };
}

// Reverse reconciliation for chapters deleted from the book repo.
// applyChapterApproval persists contentStatus/wordCount into outline.json
// at approval time, so deleting .swarm/chapters/NNNN afterwards leaves the
// Timeline/Kanban read model claiming the chapter is still written. This
// scans chapter nodes whose contentStatus implies prose on disk
// (drafted/revised/completed) and demotes any whose text.md is gone
// (padded and legacy unpadded dirs both checked) back to planned with
// wordCount 0. Outline data (title, synopsis, plans) is left intact.
//
// Guard: when no chapter text exists on disk at all, the whole pass is
// skipped — a moved or half-copied book root should not demote every
// chapter in the document.
//
// Idempotent: demoted nodes are planned on the next pass and no longer
// match, so a second pass returns the same document reference.
export async function reconcileDeletedChapters(
  bookRoot: string,
  document: OutlineDocument,
): Promise<{ document: OutlineDocument; demoted: number }> {
  const writtenStatuses = new Set(["drafted", "revised", "completed"]);
  const candidates = Object.entries(document.nodes).filter(([, node]) =>
    node.type === "chapter" &&
    node.pipelineChapter !== undefined &&
    writtenStatuses.has(node.contentStatus),
  );
  if (candidates.length === 0) {
    return { document, demoted: 0 };
  }

  if ((await discoverChapterTextNumbers(bookRoot)).length === 0) {
    return { document, demoted: 0 };
  }

  const prevMs = Date.parse(document.updatedAt);
  const nowMs = Date.now();
  const now = !Number.isNaN(prevMs) && nowMs <= prevMs
    ? new Date(prevMs + 1).toISOString()
    : new Date(nowMs).toISOString();

  let demoted = 0;
  const nodes: Record<string, OutlineNode> = { ...document.nodes };

  for (const [nodeId, node] of candidates) {
    const text = await readChapterTextForNumber(bookRoot, node.pipelineChapter!);
    if (text.exists) continue;

    nodes[nodeId] = {
      ...node,
      contentStatus: "planned",
      wordCount: 0,
      version: node.version + 1,
      updatedAt: now,
    };
    demoted++;
  }

  if (demoted === 0) {
    return { document, demoted: 0 };
  }

  return {
    document: OutlineDocumentSchema.parse({
      ...document,
      nodes,
      version: document.version + 1,
      updatedAt: now,
    }),
    demoted,
  };
}

async function readChapterTextForNumber(
  bookRoot: string,
  chapter: number,
): Promise<Awaited<ReturnType<typeof readChapterText>>> {
  const padded = String(chapter).padStart(4, "0");
  const paddedDir = path.join(bookRoot, ".swarm", "chapters", padded);
  let text = await readChapterText(paddedDir);

  if (text.body === null) {
    const unpadded = String(chapter);
    if (unpadded !== padded) {
      const unpaddedDir = path.join(bookRoot, ".swarm", "chapters", unpadded);
      text = await readChapterText(unpaddedDir);
    }
  }

  return text;
}

async function discoverChapterTextNumbers(bookRoot: string): Promise<number[]> {
  const chaptersRoot = path.join(bookRoot, ".swarm", "chapters");
  let entries: Array<{ isDirectory(): boolean; name: string }>;
  try {
    entries = await readdir(chaptersRoot, { withFileTypes: true }) as Array<{
      isDirectory(): boolean;
      name: string;
    }>;
  } catch (error) {
    if (isMissingFile(error)) return [];
    throw error;
  }

  const chapters = new Set<number>();
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!/^\d+$/.test(entry.name)) continue;
    const chapter = Number.parseInt(entry.name, 10);
    if (Number.isSafeInteger(chapter) && chapter > 0) {
      chapters.add(chapter);
    }
  }

  return [...chapters].sort((a, b) => a - b);
}
