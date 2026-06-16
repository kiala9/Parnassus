import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ScratchpadDocument } from "@muses/writing-contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createEmptyScratchpad, loadScratchpad, saveScratchpad } from "./scratchpad-store.js";

function scratchpadPath(bookRoot: string): string {
  return path.join(bookRoot, ".swarm", "scratchpad.json");
}

function makeDocument(notes = "outline workshop notes"): ScratchpadDocument {
  return {
    schemaVersion: 1,
    notes,
    updatedAt: "2026-06-16T12:00:00.000Z",
  };
}

describe("ScratchpadStore", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-scratchpad-"));
  });

  afterEach(() => {
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors from transient file locks.
    }
  });

  it("creates an empty scratchpad document with an ISO updatedAt", () => {
    const doc = createEmptyScratchpad();

    expect(doc.schemaVersion).toBe(1);
    expect(doc.notes).toBe("");
    expect(new Date(doc.updatedAt).toISOString()).toBe(doc.updatedAt);
  });

  it("returns null when scratchpad.json is missing", async () => {
    await expect(loadScratchpad(tmp)).resolves.toBeNull();
  });

  it("saving creates .swarm/scratchpad.json with a trailing newline", async () => {
    await saveScratchpad(tmp, makeDocument());

    expect(existsSync(path.join(tmp, ".swarm"))).toBe(true);
    expect(existsSync(scratchpadPath(tmp))).toBe(true);
    expect(readFileSync(scratchpadPath(tmp), "utf-8").endsWith("\n")).toBe(true);
  });

  it("round-trips notes, schemaVersion, and a valid updatedAt", async () => {
    const doc = makeDocument("scene board notes\nsecond line");

    await saveScratchpad(tmp, doc);
    const loaded = await loadScratchpad(tmp);

    expect(loaded?.schemaVersion).toBe(1);
    expect(loaded?.notes).toBe(doc.notes);
    expect(loaded?.updatedAt).toBe(doc.updatedAt);
    expect(new Date(loaded?.updatedAt ?? "").toISOString()).toBe(doc.updatedAt);
  });

  it("rejects invalid JSON on load", async () => {
    mkdirSync(path.join(tmp, ".swarm"), { recursive: true });
    writeFileSync(scratchpadPath(tmp), "{invalid", "utf-8");

    await expect(loadScratchpad(tmp)).rejects.toThrow();
  });

  it("rejects invalid scratchpad documents on load", async () => {
    mkdirSync(path.join(tmp, ".swarm"), { recursive: true });
    writeFileSync(
      scratchpadPath(tmp),
      JSON.stringify({ schemaVersion: 2, notes: "bad", updatedAt: "2026-06-16T12:00:00.000Z" }, null, 2),
      "utf-8",
    );

    await expect(loadScratchpad(tmp)).rejects.toThrow();
  });

  it("rejects invalid documents on save and does not write a target file", async () => {
    const invalidDoc = {
      schemaVersion: 2,
      notes: "bad",
      updatedAt: "2026-06-16T12:00:00.000Z",
    } as ScratchpadDocument;

    await expect(saveScratchpad(tmp, invalidDoc)).rejects.toThrow();

    expect(existsSync(scratchpadPath(tmp))).toBe(false);
  });
});
