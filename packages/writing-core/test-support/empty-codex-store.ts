import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexStore } from "../src/codex/fs-codex-store.js";

/** Test-only empty CodexStore (lives outside src/ so tsc never emits it). */
export function emptyCodexStore(): { store: CodexStore; dispose: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "muses-empty-codex-"));
  return {
    store: CodexStore.load(dir),
    dispose: () => rmSync(dir, { recursive: true, force: true }),
  };
}
