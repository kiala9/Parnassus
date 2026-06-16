import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { OutlineDocumentSchema } from "@muses/writing-contracts";
import type { OutlineDocument } from "@muses/writing-contracts";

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
