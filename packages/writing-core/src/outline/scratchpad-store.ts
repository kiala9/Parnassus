import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { ScratchpadDocumentSchema } from "@muses/writing-contracts";
import type { ScratchpadDocument } from "@muses/writing-contracts";

const SCRATCHPAD_FILE = "scratchpad.json";

function swarmDir(bookRoot: string): string {
  return path.join(bookRoot, ".swarm");
}

function scratchpadPath(bookRoot: string): string {
  return path.join(swarmDir(bookRoot), SCRATCHPAD_FILE);
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function tempScratchpadPath(dir: string): string {
  return path.join(
    dir,
    `.tmp-${SCRATCHPAD_FILE}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );
}

export function createEmptyScratchpad(): ScratchpadDocument {
  return ScratchpadDocumentSchema.parse({
    schemaVersion: 1,
    notes: "",
    updatedAt: new Date().toISOString(),
  });
}

export async function loadScratchpad(bookRoot: string): Promise<ScratchpadDocument | null> {
  let raw: string;
  try {
    raw = await readFile(scratchpadPath(bookRoot), "utf-8");
  } catch (error) {
    if (isMissingFile(error)) {
      return null;
    }
    throw error;
  }

  return ScratchpadDocumentSchema.parse(JSON.parse(raw));
}

export async function saveScratchpad(bookRoot: string, doc: ScratchpadDocument): Promise<void> {
  const parsed = ScratchpadDocumentSchema.parse(doc);
  const dir = swarmDir(bookRoot);
  const target = scratchpadPath(bookRoot);
  const temp = tempScratchpadPath(dir);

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
