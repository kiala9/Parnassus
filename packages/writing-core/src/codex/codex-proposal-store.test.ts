import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CodexProposalStore } from "./codex-proposal-store.js";

describe("CodexProposalStore", () => {
  let bookRoot: string;

  beforeEach(() => {
    bookRoot = mkdtempSync(join(tmpdir(), "muses-codex-proposals-"));
  });

  afterEach(() => {
    rmSync(bookRoot, { recursive: true, force: true });
  });

  const proposal = (id = "proposal-1", createdAt = "2026-07-19T00:00:00.000Z") => ({
    id,
    bookId: "book-1",
    intents: [
      {
        action: "create" as const,
        entry: {
          kind: "glossary" as const,
          name: `Glossary ${id}`,
          data: { fields: { key: "value" } },
        },
        expectedVersion: null,
        evidence: { note: "Architect proposal", refs: ["chapter:1"] },
        sourceChapter: 1,
      },
    ],
    rationale: "Derived from chapter one",
    status: "pending" as const,
    createdAt,
    generatedBy: { agent: "architect" },
  });

  const storeDir = (): string => join(bookRoot, ".swarm", "codex-proposals");

  it("loads an empty book to an empty list", () => {
    expect(CodexProposalStore.load(bookRoot).list()).toEqual([]);
  });

  it("creates, reads, lists deterministically, and reloads schema-parsed proposals", () => {
    const store = CodexProposalStore.load(bookRoot);
    const later = store.create(proposal("proposal-2", "2026-07-19T00:01:00.000Z"));
    const earlier = store.create(proposal("proposal-1"));

    expect(earlier.fieldDeltas).toEqual([]);
    expect(store.read("proposal-2")).toEqual(later);
    expect(store.list().map((item) => item.id)).toEqual(["proposal-1", "proposal-2"]);
    expect(CodexProposalStore.load(bookRoot).list()).toEqual([earlier, later]);
  });

  it("fails loudly for duplicate create and missing update", () => {
    const store = CodexProposalStore.load(bookRoot);
    store.create(proposal());

    expect(() => store.create(proposal())).toThrow(/already exists/);
    expect(() => store.update(proposal("missing"))).toThrow(/not found/);
  });

  it("updates and deletes durable proposals", () => {
    const store = CodexProposalStore.load(bookRoot);
    const created = store.create(proposal());
    const updated = store.update({
      ...created,
      status: "rejected",
      decidedAt: "2026-07-19T00:05:00.000Z",
    });

    expect(updated.status).toBe("rejected");
    expect(CodexProposalStore.load(bookRoot).read(created.id)).toEqual(updated);

    store.delete(created.id);
    expect(store.read(created.id)).toBeNull();
    expect(CodexProposalStore.load(bookRoot).read(created.id)).toBeNull();
  });

  it("quarantines invalid files without changing or overwriting forensic bytes", () => {
    mkdirSync(storeDir(), { recursive: true });
    const brokenPath = join(storeDir(), "broken.json");
    const invalidPath = join(storeDir(), "invalid.json");
    const firstBytes = Buffer.from([0x7b, 0x20, 0xff, 0x00, 0x7d]);
    writeFileSync(brokenPath, firstBytes);
    writeFileSync(invalidPath, JSON.stringify({ id: "invalid" }), "utf-8");

    expect(CodexProposalStore.load(bookRoot).list()).toEqual([]);

    const secondBytes = Buffer.from("{ second broken payload", "utf-8");
    writeFileSync(brokenPath, secondBytes);
    expect(CodexProposalStore.load(bookRoot).list()).toEqual([]);

    const corruptDir = join(storeDir(), ".corrupt");
    const brokenArtifacts = readdirSync(corruptDir)
      .filter((name) => name.startsWith("broken.json."))
      .map((name) => readFileSync(join(corruptDir, name)));

    expect(brokenArtifacts).toHaveLength(2);
    expect(brokenArtifacts.some((bytes) => bytes.equals(firstBytes))).toBe(true);
    expect(brokenArtifacts.some((bytes) => bytes.equals(secondBytes))).toBe(true);
    expect(readdirSync(corruptDir).some((name) => name.startsWith("invalid.json."))).toBe(true);
  });

  it("uses atomic writes without leaving temporary files", () => {
    const store = CodexProposalStore.load(bookRoot);
    store.create(proposal());
    store.update({ ...store.read("proposal-1"), status: "applied" });

    expect(
      readdirSync(storeDir()).filter((name) => name.startsWith(".tmp-") || name.endsWith(".tmp")),
    ).toEqual([]);
  });

  it("never aliases caller-owned or returned mutable values", () => {
    const input = proposal();
    const store = CodexProposalStore.load(bookRoot);
    const created = store.create(input);

    input.intents[0].sourceChapter = 9;
    created.intents[0]!.sourceChapter = 8;
    expect(store.read(input.id)?.intents[0]?.sourceChapter).toBe(1);

    const read = store.read(input.id)!;
    read.intents[0]!.sourceChapter = 7;
    const listed = store.list();
    listed[0]!.intents[0]!.sourceChapter = 6;

    expect(store.read(input.id)?.intents[0]?.sourceChapter).toBe(1);
  });

  it("uses collision-safe filenames for ids that sanitize to the same text", () => {
    const store = CodexProposalStore.load(bookRoot);
    store.create(proposal("proposal:a"));
    store.create(proposal("proposal-a"));

    expect(readdirSync(storeDir()).filter((name) => name.endsWith(".json"))).toHaveLength(2);
    expect(CodexProposalStore.load(bookRoot).list().map((item) => item.id).sort()).toEqual([
      "proposal-a",
      "proposal:a",
    ]);
    expect(existsSync(storeDir())).toBe(true);
  });
});
