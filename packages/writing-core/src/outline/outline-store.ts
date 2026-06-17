import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { OutlineDocumentSchema } from "@muses/writing-contracts";
import type { OutlineDocument, OutlineNode } from "@muses/writing-contracts";

import { countLegacyChapterWords, readChapterText } from "./outline-migration.js";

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
// signal and re-derives from .swarm/chapters/NNNN/text.md, reusing
// countLegacyChapterWords from outline-migration.ts so the counting
// semantics are identical to a fresh migration.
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

    const padded = String(node.pipelineChapter).padStart(4, "0");
    const paddedDir = path.join(bookRoot, ".swarm", "chapters", padded);
    let text = await readChapterText(paddedDir);

    if (text.body === null) {
      const unpadded = String(node.pipelineChapter);
      if (unpadded !== padded) {
        const unpaddedDir = path.join(bookRoot, ".swarm", "chapters", unpadded);
        text = await readChapterText(unpaddedDir);
      }
    }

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

  if (repaired === 0) {
    return { document, repaired: 0 };
  }

  const updated: OutlineDocument = {
    ...document,
    nodes,
    version: document.version + 1,
    updatedAt: now,
  };

  return { document: OutlineDocumentSchema.parse(updated), repaired };
}
