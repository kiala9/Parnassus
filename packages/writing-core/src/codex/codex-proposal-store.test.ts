import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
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

import {
  CodexProposalStore,
  setCodexProposalStoreFsForTests,
} from "./codex-proposal-store.js";

describe("CodexProposalStore", () => {
  let bookRoot: string;

  beforeEach(() => {
    bookRoot = mkdtempSync(join(tmpdir(), "muses-codex-proposals-"));
  });

  afterEach(() => {
    setCodexProposalStoreFsForTests(null);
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

  const reconcilerUpdate = (
    id: string,
    options: {
      readonly createdAt?: string;
      readonly location?: string;
      readonly note?: string;
      readonly refs?: string[];
      readonly bookId?: string;
    } = {},
  ) => {
    const location = options.location ?? "皇城";
    return {
      id,
      bookId: options.bookId ?? "book-1",
      intents: [
        {
          action: "update" as const,
          id: "codex:character:lin",
          kind: "character" as const,
          expectedVersion: 1,
          baseVersion: 1,
          patch: {
            kind: "character" as const,
            ops: [{ op: "set" as const, field: "data.currentLocation", value: location }],
          },
          evidence: {
            note: options.note ?? `note-${id}`,
            refs: options.refs ?? [`ref:${id}`],
            field: "data.currentLocation",
            base: "山门",
            proposed: location,
          },
          sourceChapter: 7,
        },
      ],
      status: "pending" as const,
      fieldDeltas: [
        {
          field: "data.currentLocation",
          base: "山门",
          proposed: location,
          evidence: `delta-${id}`,
        },
      ],
      createdAt: options.createdAt ?? "2026-07-19T00:00:00.000Z",
      generatedBy: { agent: "reconciler" },
    };
  };

  const storeDir = (): string => join(bookRoot, ".swarm", "codex-proposals");

  const proposalFileName = (id: string): string => {
    // Mirror production: surrogate-safe truncate (must match file-plan / store).
    const raw =
      id.replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").replace(/[. ]+$/g, "-");
    let safe = raw;
    if (safe.length > 120) {
      let end = 120;
      const last = safe.charCodeAt(end - 1);
      if (last >= 0xd800 && last <= 0xdbff) end -= 1;
      safe = safe.slice(0, end);
    }
    if (!safe) safe = "proposal";
    const hash = createHash("sha1").update(id).digest("hex").slice(0, 12);
    return `${safe}-${hash}.json`;
  };

  it("loads an empty book to an empty list", () => {
    expect(CodexProposalStore.load(bookRoot).list()).toEqual([]);
  });

  it("fail-closed on unpaired surrogate proposal ids (no D800↔FFFD hash fold, zero writes)", () => {
    const store = CodexProposalStore.load(bookRoot);
    const d800 = "proposal-\uD800";
    const d801 = "proposal-\uD801";
    const fffd = "proposal-\uFFFD";
    // Would collide under createHash UTF-8 replacement if allowed.
    expect(createHash("sha1").update(d800).digest("hex")).toBe(
      createHash("sha1").update(d801).digest("hex"),
    );
    expect(createHash("sha1").update(d800).digest("hex")).toBe(
      createHash("sha1").update(fffd).digest("hex"),
    );

    expect(() => store.create(proposal(d800))).toThrow(
      /unpaired high surrogate|malformed_unicode/,
    );
    expect(() => store.create(proposal(d801))).toThrow(
      /unpaired high surrogate|malformed_unicode/,
    );
    // No durable proposal files (dir may exist from store bootstrap).
    expect(store.list()).toEqual([]);
    if (existsSync(storeDir())) {
      expect(
        readdirSync(storeDir()).filter((n) => n.endsWith(".json")),
      ).toEqual([]);
    }

    // U+FFFD alone is a valid scalar — create succeeds and is durable.
    const ok = store.create(proposal(fffd));
    expect(ok.id).toBe(fffd);
    expect(existsSync(join(storeDir(), proposalFileName(fffd)))).toBe(true);
  });

  it("proposal filename algorithm stays in parity with file-plan helper on safe ids", async () => {
    const { proposalFileName: planName } = await import(
      "./book-transaction-file-plan.js"
    );
    for (const id of ["prop-a", "prop:colon", "中文-id", "emoji-🌙"]) {
      expect(proposalFileName(id)).toBe(planName(id));
    }
    // Boundary: 119 a's + emoji — code-point-safe truncate, both sides match.
    const boundary = "a".repeat(119) + "🌙";
    expect(proposalFileName(boundary)).toBe(planName(boundary));
    expect(proposalFileName(boundary)).not.toMatch(/\uD800|\uD801/);
    // Round-trip create + reload.
    const store = CodexProposalStore.load(bookRoot);
    store.create(proposal(boundary));
    const reloaded = CodexProposalStore.load(bookRoot);
    expect(reloaded.read(boundary)?.id).toBe(boundary);
  });

  it("foreign-book legacy file quarantined under original name before migrate", () => {
    const boundary = "a".repeat(119) + "🌙";
    const legacyUtf8 = (() => {
      const safe =
        boundary
          .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
          .replace(/[. ]+$/g, "-")
          .slice(0, 120) || "proposal";
      const hash = createHash("sha1").update(boundary).digest("hex").slice(0, 12);
      const exact = `${safe}-${hash}.json`;
      return exact.replace(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|[\uDC00-\uDFFF]/g,
        "\uFFFD",
      );
    })();
    const canonical = proposalFileName(boundary);
    mkdirSync(storeDir(), { recursive: true });
    // Same-book canonical must sort *before* legacy "aaa…" name (readdir order).
    const sameId = "0-same-book";
    writeFileSync(
      join(storeDir(), proposalFileName(sameId)),
      JSON.stringify(proposal(sameId), null, 2),
      "utf-8",
    );
    // Foreign-book boundary under legacy physical name.
    const foreign = {
      ...proposal(boundary),
      bookId: "book-foreign",
    };
    writeFileSync(
      join(storeDir(), legacyUtf8),
      JSON.stringify(foreign, null, 2),
      "utf-8",
    );

    expect(() => CodexProposalStore.load(bookRoot)).toThrow(
      /quarantined invalid proposal|cross-book/,
    );
    // Foreign original + its canonical absent from live dir.
    expect(existsSync(join(storeDir(), legacyUtf8))).toBe(false);
    expect(existsSync(join(storeDir(), canonical))).toBe(false);
    const corrupt = join(storeDir(), ".corrupt");
    expect(existsSync(corrupt)).toBe(true);
    expect(readdirSync(corrupt).length).toBeGreaterThan(0);
    // Same-book still live on disk; second load stable.
    expect(existsSync(join(storeDir(), proposalFileName(sameId)))).toBe(true);
    const again = CodexProposalStore.load(bookRoot);
    expect(again.list().map((p) => p.id)).toEqual([sameId]);
    expect(again.read(boundary)).toBeNull();
  });

  it("lexically-first non-canonical foreign file does not claim bookId before accept (0-invalid)", () => {
    // Inverse of same-book-first: a schema-valid foreign proposal under a
    // non-canonical physical name that sorts *before* the real canonical file
    // must not poison store bookId, or the real book is wrongly cross-booked.
    const realId = "real-canonical";
    const realName = proposalFileName(realId);
    // Physical name forces readdir order ahead of "real-…"; content id's
    // canonical is NOT this name and is not a legacy prepatch form either.
    const poisonName = "0-invalid.json";
    expect(poisonName < realName).toBe(true);
    expect(poisonName).not.toBe(proposalFileName("foreign-payload"));

    mkdirSync(storeDir(), { recursive: true });
    writeFileSync(
      join(storeDir(), poisonName),
      JSON.stringify(
        {
          ...proposal("foreign-payload"),
          bookId: "book-foreign",
        },
        null,
        2,
      ),
      "utf-8",
    );
    writeFileSync(
      join(storeDir(), realName),
      JSON.stringify(proposal(realId), null, 2),
      "utf-8",
    );

    // First load: only the poison file is quarantined (filename not accepted).
    expect(() => CodexProposalStore.load(bookRoot)).toThrow(
      /quarantined invalid proposal|filename does not match canonical/,
    );
    expect(existsSync(join(storeDir(), poisonName))).toBe(false);
    expect(existsSync(join(storeDir(), realName))).toBe(true);
    // Must NOT have been quarantined as cross-book against book-foreign.
    const corrupt = join(storeDir(), ".corrupt");
    expect(existsSync(corrupt)).toBe(true);
    const corruptNames = readdirSync(corrupt);
    expect(corruptNames.some((n) => n.includes("0-invalid") || n.includes("foreign"))).toBe(
      true,
    );
    expect(corruptNames.some((n) => n.includes("real-canonical"))).toBe(false);

    // Retry stable: real book loads alone.
    const again = CodexProposalStore.load(bookRoot);
    expect(again.list().map((p) => p.id)).toEqual([realId]);
    expect(again.read(realId)?.bookId).toBe("book-1");
    expect(again.read("foreign-payload")).toBeNull();
  });

  it("migrates legacy prepatch boundary filename (119a+emoji) to canonical; no corrupt", () => {
    const boundary = "a".repeat(119) + "🌙";
    // Logical id is valid; old physical name used raw slice(0,120).
    const legacyExact = (() => {
      const safe =
        boundary
          .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
          .replace(/[. ]+$/g, "-")
          .slice(0, 120) || "proposal";
      const hash = createHash("sha1").update(boundary).digest("hex").slice(0, 12);
      return `${safe}-${hash}.json`;
    })();
    // OS-visible form: unpaired high → U+FFFD in the stem.
    const legacyUtf8 = legacyExact.replace(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|[\uDC00-\uDFFF]/g,
      "\uFFFD",
    );
    const canonical = proposalFileName(boundary);
    expect(canonical).not.toBe(legacyExact);
    expect(canonical).not.toBe(legacyUtf8);

    mkdirSync(storeDir(), { recursive: true });
    // Prefer writing the UTF-8 replacement form (what readdir often returns).
    writeFileSync(
      join(storeDir(), legacyUtf8),
      JSON.stringify(proposal(boundary), null, 2),
      "utf-8",
    );

    const loaded = CodexProposalStore.load(bookRoot);
    expect(loaded.read(boundary)?.id).toBe(boundary);
    expect(existsSync(join(storeDir(), canonical))).toBe(true);
    expect(existsSync(join(storeDir(), legacyUtf8))).toBe(false);
    expect(existsSync(join(storeDir(), legacyExact))).toBe(false);
    // No quarantine noise for this migration.
    const corrupt = join(storeDir(), ".corrupt");
    if (existsSync(corrupt)) {
      expect(readdirSync(corrupt)).toEqual([]);
    }
    // Restart stable under canonical name.
    const again = CodexProposalStore.load(bookRoot);
    expect(again.list().map((p) => p.id)).toEqual([boundary]);
    expect(existsSync(join(storeDir(), canonical))).toBe(true);
  });

  it("legacy D800 proposal on disk is quarantined — U+FFFD create does not overwrite", () => {
    const d800 = "legacy-\uD800";
    const fffd = "legacy-\uFFFD";
    // Pre-guard filename (same algorithm as old store: UTF-16 slice + hash).
    const legacyName = (() => {
      const safe =
        d800.replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").replace(/[. ]+$/g, "-").slice(0, 120)
        || "proposal";
      const hash = createHash("sha1").update(d800).digest("hex").slice(0, 12);
      return `${safe}-${hash}.json`;
    })();
    mkdirSync(storeDir(), { recursive: true });
    writeFileSync(
      join(storeDir(), legacyName),
      JSON.stringify(proposal(d800), null, 2),
      "utf-8",
    );

    expect(() => CodexProposalStore.load(bookRoot)).toThrow(
      /quarantined invalid proposal|unpaired high surrogate|malformed_unicode/,
    );
    // File moved to .corrupt, not in map.
    expect(existsSync(join(storeDir(), legacyName))).toBe(false);
    const corrupt = join(storeDir(), ".corrupt");
    expect(existsSync(corrupt)).toBe(true);
    expect(readdirSync(corrupt).some((n) => n.includes("legacy"))).toBe(true);

    // After quarantine, U+FFFD can be created without clobbering lost D800 identity.
    // (May share hash path shape with legacy name stem; corrupt is separate.)
    const store = CodexProposalStore.load(bookRoot);
    const created = store.create(proposal(fffd));
    expect(created.id).toBe(fffd);
    expect(store.read(d800)).toBeNull();
    expect(store.read(fffd)?.id).toBe(fffd);
    expect(store.list().map((p) => p.id)).toEqual([fffd]);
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

  it("quarantines invalid files then throws (no silent drop)", () => {
    mkdirSync(storeDir(), { recursive: true });
    const brokenPath = join(storeDir(), "broken.json");
    const invalidPath = join(storeDir(), "invalid.json");
    const firstBytes = Buffer.from([0x7b, 0x20, 0xff, 0x00, 0x7d]);
    writeFileSync(brokenPath, firstBytes);
    writeFileSync(invalidPath, JSON.stringify({ id: "invalid" }), "utf-8");

    expect(() => CodexProposalStore.load(bookRoot)).toThrow(/quarantined invalid proposal files/i);

    const corruptDir = join(storeDir(), ".corrupt");
    const brokenArtifacts = readdirSync(corruptDir)
      .filter((name) => name.startsWith("broken.json."))
      .map((name) => readFileSync(join(corruptDir, name)));

    expect(brokenArtifacts).toHaveLength(1);
    expect(brokenArtifacts[0]!.equals(firstBytes)).toBe(true);
    expect(readdirSync(corruptDir).some((name) => name.startsWith("invalid.json."))).toBe(true);
    expect(existsSync(brokenPath)).toBe(false);
    expect(existsSync(invalidPath)).toBe(false);
  });

  it("preserves distinct forensic quarantine artifacts across failed loads", () => {
    mkdirSync(storeDir(), { recursive: true });
    const brokenPath = join(storeDir(), "broken.json");
    const firstBytes = Buffer.from([0x7b, 0x20, 0xff, 0x00, 0x7d]);
    writeFileSync(brokenPath, firstBytes);
    expect(() => CodexProposalStore.load(bookRoot)).toThrow(/quarantined/i);

    const secondBytes = Buffer.from("{ second broken payload", "utf-8");
    writeFileSync(brokenPath, secondBytes);
    expect(() => CodexProposalStore.load(bookRoot)).toThrow(/quarantined/i);

    const corruptDir = join(storeDir(), ".corrupt");
    const brokenArtifacts = readdirSync(corruptDir)
      .filter((name) => name.startsWith("broken.json."))
      .map((name) => readFileSync(join(corruptDir, name)));

    expect(brokenArtifacts).toHaveLength(2);
    expect(brokenArtifacts.some((bytes) => bytes.equals(firstBytes))).toBe(true);
    expect(brokenArtifacts.some((bytes) => bytes.equals(secondBytes))).toBe(true);
  });

  it("uses staged writes without leaving temporary files on success", () => {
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

  describe("upsertIncoming (reconciler inbox)", () => {
    it("inserts, merges same-value evidence, and supersedes different values with history", () => {
      const store = CodexProposalStore.load(bookRoot);
      const first = store.upsertIncoming(reconcilerUpdate("p1", {
        createdAt: "2026-07-19T00:00:00.000Z",
        location: "皇城",
        refs: ["a"],
        note: "one",
      }));
      expect(first.outcome.kind).toBe("insert");
      expect(first.pending.id).toBe("p1");

      const merged = store.upsertIncoming(reconcilerUpdate("p2", {
        createdAt: "2026-07-19T01:00:00.000Z",
        location: "皇城",
        refs: ["b"],
        note: "two",
      }));
      expect(merged.outcome.kind).toBe("merge");
      expect(merged.pending.id).toBe("p1");
      expect(merged.pending.intents[0]!.evidence.refs).toEqual(["a", "b"]);
      expect(store.list().filter((item) => item.status === "pending")).toHaveLength(1);

      const replaced = store.upsertIncoming(reconcilerUpdate("p3", {
        createdAt: "2026-07-19T02:00:00.000Z",
        location: "北境",
      }));
      expect(replaced.outcome.kind).toBe("supersede");
      expect(replaced.pending.id).toBe("p3");
      expect(store.read("p1")?.status).toBe("superseded");
      expect(store.read("p1")?.decidedAt).toBe("2026-07-19T02:00:00.000Z");
      expect(store.list().filter((item) => item.status === "pending")).toHaveLength(1);
    });

    it("is idempotent for same-id identical content (noop, no duplicate history)", () => {
      const store = CodexProposalStore.load(bookRoot);
      const input = reconcilerUpdate("p1", { location: "皇城" });
      store.upsertIncoming(input);
      const again = store.upsertIncoming(structuredClone(input));

      expect(again.outcome.kind).toBe("noop");
      expect(again.writes).toEqual([]);
      expect(store.list()).toHaveLength(1);
      expect(store.read("p1")?.status).toBe("pending");
    });

    it("fails loud on same-id different content instead of overwriting history", () => {
      const store = CodexProposalStore.load(bookRoot);
      store.upsertIncoming(reconcilerUpdate("p1", {
        createdAt: "2026-07-19T00:00:00.000Z",
        location: "皇城",
      }));

      expect(() =>
        store.upsertIncoming(reconcilerUpdate("p1", {
          createdAt: "2026-07-19T01:00:00.000Z",
          location: "北境",
        }))
      ).toThrow(/already exists with different content/i);

      expect(store.read("p1")?.intents[0]!.evidence.proposed).toBe("皇城");
      expect(store.list()).toHaveLength(1);
    });

    it("rejects create/update bypass of reconciler pending uniqueness", () => {
      const store = CodexProposalStore.load(bookRoot);

      expect(() => store.create(reconcilerUpdate("bypass-1"))).toThrow(/upsertIncoming/i);

      store.upsertIncoming(reconcilerUpdate("p1", { location: "皇城" }));
      const pending = store.read("p1")!;
      expect(() =>
        store.update({
          ...pending,
          intents: reconcilerUpdate("p1", { location: "北境" }).intents,
          fieldDeltas: reconcilerUpdate("p1", { location: "北境" }).fieldDeltas,
        })
      ).toThrow(/upsertIncoming/i);

      const rejected = store.update({
        ...pending,
        status: "rejected",
        decidedAt: "2026-07-19T00:05:00.000Z",
      });
      expect(rejected.status).toBe("rejected");
    });

    it("rolls back memory and disk when a multi-write commit fails mid-rename", () => {
      const store = CodexProposalStore.load(bookRoot);
      store.upsertIncoming(reconcilerUpdate("p1", {
        createdAt: "2026-07-19T00:00:00.000Z",
        location: "皇城",
      }));

      // Block the second write's final path so renameSync fails after the first rename.
      mkdirSync(join(storeDir(), proposalFileName("p2")), { recursive: true });

      expect(() =>
        store.upsertIncoming(reconcilerUpdate("p2", {
          createdAt: "2026-07-19T01:00:00.000Z",
          location: "北境",
        }))
      ).toThrow();

      expect(store.read("p1")?.status).toBe("pending");
      expect(store.read("p2")).toBeNull();
      expect(JSON.parse(readFileSync(join(storeDir(), proposalFileName("p1")), "utf-8")).status)
        .toBe("pending");
      expect(
        readdirSync(storeDir()).filter((name) => name.startsWith(".tmp-") || name.startsWith(".bak-")),
      ).toEqual([]);
    });

    it("does not leak .bak files when staging write fails after backup", () => {
      const store = CodexProposalStore.load(bookRoot);
      store.upsertIncoming(reconcilerUpdate("p1", {
        createdAt: "2026-07-19T00:00:00.000Z",
        location: "皇城",
      }));

      let writeCalls = 0;
      setCodexProposalStoreFsForTests({
        ...nodeFs,
        writeFileSync: ((...args: Parameters<typeof nodeFs.writeFileSync>) => {
          writeCalls += 1;
          if (writeCalls === 1) throw new Error("stage write boom");
          return nodeFs.writeFileSync(...args);
        }) as typeof nodeFs.writeFileSync,
      });

      expect(() =>
        store.upsertIncoming(reconcilerUpdate("p2", {
          createdAt: "2026-07-19T01:00:00.000Z",
          location: "北境",
        }))
      ).toThrow(/stage write boom/);

      expect(store.read("p1")?.status).toBe("pending");
      expect(
        readdirSync(storeDir()).filter((name) => name.startsWith(".bak-") || name.startsWith(".tmp-")),
      ).toEqual([]);
    });

    it("aggregates commit + rollback errors when restore rename also fails", () => {
      const store = CodexProposalStore.load(bookRoot);
      store.upsertIncoming(reconcilerUpdate("p1", {
        createdAt: "2026-07-19T00:00:00.000Z",
        location: "皇城",
      }));

      let renameCalls = 0;
      setCodexProposalStoreFsForTests({
        ...nodeFs,
        renameSync: ((...args: Parameters<typeof nodeFs.renameSync>) => {
          renameCalls += 1;
          // 1: commit rename of superseded p1 — allow
          // 2: commit rename of incoming p2 — fail
          // 3+: rollback restore rename — fail
          if (renameCalls === 2) throw new Error("commit rename boom");
          if (renameCalls >= 3) throw new Error("rollback rename boom");
          return nodeFs.renameSync(...args);
        }) as typeof nodeFs.renameSync,
      });

      let caught: unknown;
      try {
        store.upsertIncoming(reconcilerUpdate("p2", {
          createdAt: "2026-07-19T01:00:00.000Z",
          location: "北境",
        }));
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(AggregateError);
      const aggregate = caught as AggregateError;
      expect(aggregate.message).toMatch(/rollback\/cleanup also failed/i);
      const messages = aggregate.errors.map((item) =>
        item instanceof Error ? item.message : String(item)
      );
      expect(messages.some((message) => /commit rename boom/.test(message))).toBe(true);
      expect(messages.some((message) => /rollback rename boom/.test(message))).toBe(true);
      expect(store.read("p1")?.status).toBe("pending");
    });

    it("lists with raw code-unit id order for equal createdAt", () => {
      const store = CodexProposalStore.load(bookRoot);
      store.create(proposal("proposal-b", "2026-07-19T00:00:00.000Z"));
      store.create(proposal("proposal-a", "2026-07-19T00:00:00.000Z"));
      expect(store.list().map((item) => item.id)).toEqual(["proposal-a", "proposal-b"]);
    });

    it("roundtrips inbox state across restart", () => {
      const store = CodexProposalStore.load(bookRoot);
      store.upsertIncoming(reconcilerUpdate("r1", {
        createdAt: "2026-07-19T00:00:00.000Z",
        location: "皇城",
      }));
      store.upsertIncoming(reconcilerUpdate("r2", {
        createdAt: "2026-07-19T01:00:00.000Z",
        location: "北境",
      }));

      const reloaded = CodexProposalStore.load(bookRoot);
      expect(reloaded.list().map((item) => ({ id: item.id, status: item.status }))).toEqual([
        { id: "r1", status: "superseded" },
        { id: "r2", status: "pending" },
      ]);
      expect(reloaded.list().filter((item) => item.status === "pending")).toHaveLength(1);
    });

    it("rejects cross-book upsert against an occupied store bookId", () => {
      const store = CodexProposalStore.load(bookRoot);
      store.upsertIncoming(reconcilerUpdate("b1"));
      expect(() => store.upsertIncoming(reconcilerUpdate("b2", { bookId: "book-2" }))).toThrow(
        /bookId mismatch/,
      );
    });

    it("does not alias upsert caller input or returned pending", () => {
      const store = CodexProposalStore.load(bookRoot);
      const input = reconcilerUpdate("alias-1", { refs: ["x"] });
      const result = store.upsertIncoming(input);
      input.intents[0]!.evidence.refs.push("mutated");
      result.pending.intents[0]!.evidence.refs.push("returned-mutated");
      expect(store.read("alias-1")!.intents[0]!.evidence.refs).toEqual(["x"]);
    });
  });

  describe("upsertIncomingBatch (same UoW)", () => {
    it("plans insert then merge/supersede on one working snapshot and commits once", () => {
      const store = CodexProposalStore.load(bookRoot);
      const batch = store.upsertIncomingBatch([
        reconcilerUpdate("p1", {
          createdAt: "2026-07-19T00:00:00.000Z",
          location: "皇城",
          refs: ["a"],
          note: "one",
        }),
        reconcilerUpdate("p2", {
          createdAt: "2026-07-19T01:00:00.000Z",
          location: "皇城",
          refs: ["b"],
          note: "two",
        }),
        reconcilerUpdate("p3", {
          createdAt: "2026-07-19T02:00:00.000Z",
          location: "北境",
        }),
      ]);

      expect(batch.results.map((item) => item.outcome.kind)).toEqual([
        "insert",
        "merge",
        "supersede",
      ]);
      expect(batch.pending.map((item) => item.id)).toEqual(["p1", "p1", "p3"]);
      expect(store.read("p1")?.status).toBe("superseded");
      expect(store.read("p3")?.status).toBe("pending");
      expect(store.list().filter((item) => item.status === "pending")).toHaveLength(1);
      expect(typeof batch.undo).toBe("function");
      expect(Object.keys(batch)).not.toContain("transaction");
    });

    it("leaves zero durable writes when a later input fails validation", () => {
      const store = CodexProposalStore.load(bookRoot);
      expect(() =>
        store.upsertIncomingBatch([
          reconcilerUpdate("p1", {
            createdAt: "2026-07-19T00:00:00.000Z",
            location: "皇城",
          }),
          { id: "bad" },
        ])
      ).toThrow();

      expect(store.list()).toEqual([]);
      expect(existsSync(storeDir()) ? readdirSync(storeDir()).filter((name) => name.endsWith(".json")) : []).toEqual([]);
    });

    it("leaves zero durable writes when a later input fails planning", () => {
      const store = CodexProposalStore.load(bookRoot);
      expect(() =>
        store.upsertIncomingBatch([
          reconcilerUpdate("p1", {
            createdAt: "2026-07-19T00:00:00.000Z",
            location: "皇城",
          }),
          reconcilerUpdate("p1", {
            createdAt: "2026-07-19T01:00:00.000Z",
            location: "北境",
          }),
        ])
      ).toThrow(/different content/i);

      expect(store.list()).toEqual([]);
      expect(existsSync(storeDir()) ? readdirSync(storeDir()).filter((name) => name.endsWith(".json")) : []).toEqual([]);
    });

    it("undo restores pre-batch disk bytes and memory (second undo is no-op)", () => {
      const store = CodexProposalStore.load(bookRoot);
      store.upsertIncoming(reconcilerUpdate("seed", {
        createdAt: "2026-07-19T00:00:00.000Z",
        location: "山门",
      }));
      const before = store.list();
      const beforeBytes = new Map(
        before.map((item) => [
          item.id,
          readFileSync(join(storeDir(), proposalFileName(item.id))),
        ]),
      );

      const batch = store.upsertIncomingBatch([
        reconcilerUpdate("p2", {
          createdAt: "2026-07-19T01:00:00.000Z",
          location: "皇城",
        }),
        reconcilerUpdate("p3", {
          createdAt: "2026-07-19T02:00:00.000Z",
          location: "北境",
        }),
      ]);
      expect(store.list().length).toBeGreaterThan(before.length);

      batch.undo();
      expect(store.list()).toEqual(before);
      for (const [id, bytes] of beforeBytes) {
        expect(readFileSync(join(storeDir(), proposalFileName(id)))).toEqual(bytes);
      }
      expect(store.read("p2")).toBeNull();
      expect(store.read("p3")).toBeNull();
      expect(existsSync(join(storeDir(), proposalFileName("p2")))).toBe(false);
      expect(existsSync(join(storeDir(), proposalFileName("p3")))).toBe(false);

      batch.undo();
      expect(store.list()).toEqual(before);
    });

    it("aggregates undo disk restore failures", () => {
      const store = CodexProposalStore.load(bookRoot);
      const batch = store.upsertIncomingBatch([
        reconcilerUpdate("p1", {
          createdAt: "2026-07-19T00:00:00.000Z",
          location: "皇城",
        }),
      ]);

      setCodexProposalStoreFsForTests({
        ...nodeFs,
        writeFileSync: (() => {
          throw new Error("undo write boom");
        }) as typeof nodeFs.writeFileSync,
        rmSync: (() => {
          throw new Error("undo rm boom");
        }) as typeof nodeFs.rmSync,
      });

      let caught: unknown;
      try {
        batch.undo();
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(AggregateError);
      const aggregate = caught as AggregateError;
      expect(aggregate.message).toMatch(/disk restore failed/i);
      const messages = aggregate.errors.map((item) =>
        item instanceof Error ? item.message : String(item)
      );
      expect(messages.some((message) => /undo (write|rm) boom/.test(message))).toBe(true);
      // Memory still restored even when disk restore fails.
      expect(store.list()).toEqual([]);
    });

    it("upsertIncoming delegates to batch without exposing undo", () => {
      const store = CodexProposalStore.load(bookRoot);
      const result = store.upsertIncoming(reconcilerUpdate("solo", { location: "皇城" }));
      expect(result.outcome.kind).toBe("insert");
      expect(result.pending.id).toBe("solo");
      expect(result).not.toHaveProperty("undo");
      expect(store.read("solo")?.status).toBe("pending");
    });
  });

  describe("reloadFromDisk", () => {
    it("preserves object identity and reflects external disk writes", () => {
      const store = CodexProposalStore.load(bookRoot);
      store.create(proposal("p-old"));
      const holder = store;

      // External writer drops a new proposal file (UoW path).
      const id = "p-external";
      const payload = proposal(id, "2026-07-20T00:00:00.000Z");
      const hash = createHash("sha1").update(id).digest("hex").slice(0, 12);
      const fileName = `${id}-${hash}.json`;
      const dir = join(bookRoot, ".swarm", "codex-proposals");
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, fileName),
        `${JSON.stringify(payload, null, 2)}\n`,
        "utf-8",
      );

      store.reloadFromDisk();
      expect(store).toBe(holder);
      expect(store.read("p-old")?.id).toBe("p-old");
      expect(store.read("p-external")?.id).toBe("p-external");
      expect(store.list().map((p) => p.id).sort()).toEqual(["p-external", "p-old"]);
    });

    it("failed load does not pollute existing memory", () => {
      const store = CodexProposalStore.load(bookRoot);
      store.create(proposal("keep-me"));
      expect(store.read("keep-me")?.id).toBe("keep-me");

      // Plant a corrupt proposal file so hydrate throws after quarantine.
      const dir = join(bookRoot, ".swarm", "codex-proposals");
      writeFileSync(join(dir, "broken.json"), "{not-json", "utf-8");

      expect(() => store.reloadFromDisk()).toThrow(/quarantined invalid/i);
      // Prior memory intact — same identity, same entry.
      expect(store.read("keep-me")?.id).toBe("keep-me");
      expect(store.list().map((p) => p.id)).toEqual(["keep-me"]);
    });
  });
});
