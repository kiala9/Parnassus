import { afterEach, describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexStore } from "./fs-codex-store.js";
import { emptyRuntimeState, type CodexEntry, type RuleWritebackPatch } from "@muses/writing-contracts";
import {
  buildMigratedRuleWritebackDesired,
  classifyRuleWritebackEntry,
  ruleWritebackEntryId,
  ruleWritebackMigrationLegacyKey,
  ruleWritebackRuleLine,
} from "./rule-writeback-entry.js";
import { planCodexSeed } from "./seed.js";
import {
  CODEX_MIGRATION_META_SCHEMA_VERSION,
  fingerprintLegacyCodexSource,
  planLegacyCodexMigration,
  resolveExactIdMigrationTarget,
  resolveMigrationTarget,
} from "./legacy-codex-migration.js";
import { renderCodexBookRules, renderCodexConstraintsForPlanner } from "./codex-render.js";

function patch(overrides: Partial<RuleWritebackPatch> = {}): RuleWritebackPatch {
  return {
    id: "rwp-1",
    targetStore: "book-rules",
    scope: "book",
    entityId: "Ye Yi",
    ruleFamily: "location",
    baseVersion: 0,
    expectedEntityHash: "",
    operations: [],
    sourceMaskIds: ["mask-1"],
    rationale: "settled continuity issue",
    status: "applied",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

/** A canonical entry of the given provenance for a patch. */
function entryFor(
  p: RuleWritebackPatch,
  provenance: "migrated" | "reconciler",
  overrides: Partial<CodexEntry> = {},
): CodexEntry {
  const ruleLine = ruleWritebackRuleLine(p);
  return {
    id: ruleWritebackEntryId(p.id),
    kind: "world_rule",
    name: "Rule Writeback",
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: provenance,
    sourceChapter: provenance === "migrated" ? 0 : 12,
    legacyKeys: provenance === "migrated" ? [ruleWritebackMigrationLegacyKey(p.id)] : [],
    createdAt: "t",
    updatedAt: "t",
    data: { ruleType: "general", scope: "universal", constraints: [ruleLine], raw: ruleLine },
    ...overrides,
  } as CodexEntry;
}

describe("rule-writeback canonical envelopes", () => {
  const p = patch();
  const ruleLine = ruleWritebackRuleLine(p);

  it("accepts a canonical migrated entry", () => {
    expect(classifyRuleWritebackEntry(entryFor(p, "migrated"), p.id, ruleLine)).toEqual({
      kind: "canonical",
      provenance: "migrated",
    });
  });

  // Chapter 0 is a legal live apply, so the reconciler envelope must not
  // constrain sourceChapter — the legacyKey is what distinguishes provenance.
  it.each([0, 12])("accepts a canonical reconciler entry at sourceChapter %i", (chapter) => {
    const entry = entryFor(p, "reconciler", { sourceChapter: chapter } as Partial<CodexEntry>);
    expect(classifyRuleWritebackEntry(entry, p.id, ruleLine)).toEqual({
      kind: "canonical",
      provenance: "reconciler",
    });
  });

  it("reports absent when there is no entry", () => {
    expect(classifyRuleWritebackEntry(undefined, p.id, ruleLine)).toEqual({ kind: "absent" });
  });

  // P1d matrix: each of these would mean the runtime says `applied` while
  // readers cannot see the rule, or the entry is not ours at all.
  const mismatches: Array<[string, Partial<CodexEntry>]> = [
    ["archived status", { status: "archived" }],
    ["future revealChapter", { revealChapter: 99 }],
    ["visibilityRange set", { visibilityRange: [5, 9] }],
    ["aliases present", { aliases: ["x"] }],
    ["tags present", { tags: ["x"] }],
    ["links present", { links: [{ type: "relates_to", targetId: "codex:character:x" }] }],
    ["description present", { description: "x" }],
    ["notes present", { notes: "x" }],
    ["foreign source", { source: "manual" }],
    // Rendered by planner/writer, so an entry carrying one is not ours.
    [
      "forbiddenAbilities present",
      {
        data: {
          ruleType: "general",
          scope: "universal",
          constraints: [ruleLine],
          raw: ruleLine,
          forbiddenAbilities: ["teleport"],
        },
      } as Partial<CodexEntry>,
    ],
  ];
  it.each(mismatches)("rejects a %s entry", (_label, overrides) => {
    const result = classifyRuleWritebackEntry(
      entryFor(p, "reconciler", overrides as Partial<CodexEntry>),
      p.id,
      ruleLine,
    );
    expect(result.kind).toBe("mismatch");
  });

  it("rejects forbiddenAbilities on a MIGRATED entry too", () => {
    const entry = entryFor(p, "migrated", {
      data: {
        ruleType: "general",
        scope: "universal",
        constraints: [ruleLine],
        raw: ruleLine,
        forbiddenAbilities: ["teleport"],
      },
    } as Partial<CodexEntry>);
    expect(classifyRuleWritebackEntry(entry, p.id, ruleLine).kind).toBe("mismatch");
  });

  it("rejects a migrated entry missing its exact migration legacyKey", () => {
    const entry = entryFor(p, "migrated", { legacyKeys: [] } as Partial<CodexEntry>);
    expect(classifyRuleWritebackEntry(entry, p.id, ruleLine).kind).toBe("mismatch");
  });

  it("rejects a reconciler entry that carries any legacyKeys", () => {
    const entry = entryFor(p, "reconciler", {
      legacyKeys: [ruleWritebackMigrationLegacyKey(p.id)],
    } as Partial<CodexEntry>);
    expect(classifyRuleWritebackEntry(entry, p.id, ruleLine).kind).toBe("mismatch");
  });

  it("rejects different rule content under the same id", () => {
    const other = ruleWritebackRuleLine(patch({ rationale: "a different reason" }));
    expect(classifyRuleWritebackEntry(entryFor(p, "reconciler"), p.id, other).kind).toBe("mismatch");
  });

  it("rejects a wrong-kind squatter at the id", () => {
    const squatter = { ...entryFor(p, "reconciler"), kind: "hook" } as unknown as CodexEntry;
    expect(classifyRuleWritebackEntry(squatter, p.id, ruleLine).kind).toBe("mismatch");
  });
});

describe("planCodexSeed rule-writeback backfill", () => {
  function stateWith(patches: RuleWritebackPatch[]) {
    return { ...emptyRuntimeState(), ruleWritebackPatches: patches };
  }

  it("creates a per-patch entry for an applied patch on first migration", () => {
    const plan = planCodexSeed(stateWith([patch()]), []);
    const created = plan.create.find((c) => c.id === ruleWritebackEntryId("rwp-1"));
    expect(created).toBeDefined();
    expect(created!.data).toMatchObject({
      constraints: [ruleWritebackRuleLine(patch())],
      raw: ruleWritebackRuleLine(patch()),
    });
    expect(plan.blockers).toEqual([]);
  });

  it("ignores patches that are not applied", () => {
    const plan = planCodexSeed(stateWith([patch({ status: "pending" })]), []);
    expect(plan.create.some((c) => c.id.includes("rule-writeback"))).toBe(false);
  });

  // Both provenances are legitimate here: `migrated` is our own re-run and
  // `reconciler` is an entry the live path already wrote. Neither may block.
  it.each(["migrated", "reconciler"] as const)(
    "is idempotent against an existing canonical %s entry",
    (provenance) => {
      const plan = planCodexSeed(stateWith([patch()]), [entryFor(patch(), provenance)]);
      expect(plan.create.some((c) => c.id.includes("rule-writeback"))).toBe(false);
      expect(plan.blockers).toEqual([]);
    },
  );

  it("blocks with zero writes when the id holds a non-canonical entry", () => {
    const bad = entryFor(patch(), "reconciler", { status: "archived" } as Partial<CodexEntry>);
    const plan = planCodexSeed(stateWith([patch()]), [bad]);
    expect(plan.create.some((c) => c.id.includes("rule-writeback"))).toBe(false);
    expect(plan.blockers.some((b) => b.entryId === ruleWritebackEntryId("rwp-1"))).toBe(true);
  });

  // Every rule-writeback entry shares one display name on purpose, so this also
  // guards the id-only resolution: two patches must produce two distinct ids.
  it("creates a separate entry per patch when two are applied", () => {
    const plan = planCodexSeed(
      stateWith([patch(), patch({ id: "rwp-2", rationale: "second reason" })]),
      [],
    );
    const ids = plan.create.filter((c) => c.id.includes("rule-writeback")).map((c) => c.id);
    expect(ids.sort()).toEqual(
      [ruleWritebackEntryId("rwp-1"), ruleWritebackEntryId("rwp-2")].sort(),
    );
    expect(plan.blockers).toEqual([]);
  });
});

describe("migration timing: a book already marked complete by an older version", () => {
  /**
   * The exact hole: the book migrated once (aggregate raw = BASE), the pre-P5
   * handler then appended a marker and marked the patch applied, and the
   * migration meta was written by a version that had no per-patch backfill. Its
   * `sourceFingerprint` already covers the post-append state, so the fingerprint
   * can NEVER go stale — without the scoped shortcut condition this book would
   * return already_complete forever and its applied rule would have no Codex
   * entry on any future run.
   */
  const applied = patch();
  const ruleLine = ruleWritebackRuleLine(applied);

  function postAppendState(): RuntimeState {
    const base = emptyRuntimeState();
    return {
      ...base,
      bookBible: { ...base.bookBible, bookRules: `BASE\n${ruleLine}` },
      ruleWritebackPatches: [applied],
    } as RuntimeState;
  }

  function aggregateEntry(): CodexEntry {
    return {
      id: "codex:world_rule:book-rules", kind: "world_rule", name: "Book Rules", version: 1,
      aliases: [], tags: [], status: "active", links: [], source: "migrated",
      legacyKeys: ["bookBible/bookRules"], sourceChapter: 0, createdAt: "t", updatedAt: "t",
      // The aggregate already carries the marker — carried in at first migration.
      data: { ruleType: "general", scope: "universal", constraints: [], raw: `BASE\n${ruleLine}` },
    } as CodexEntry;
  }

  it("still plans the per-patch backfill instead of short-circuiting to already_complete", () => {
    const state = postAppendState();
    const fingerprint = fingerprintLegacyCodexSource({
      bookId: "book-timing",
      foundationVersion: 2,
      state,
    });

    const result = planLegacyCodexMigration({
      bookId: "book-timing",
      foundationVersion: 2,
      state,
      entries: [aggregateEntry()],
      currentMeta: {
        schemaVersion: CODEX_MIGRATION_META_SCHEMA_VERSION,
        status: "complete",
        // Already equal to the post-append state — this is what makes the
        // fingerprint useless as a staleness signal here.
        sourceFingerprint: fingerprint,
        archiveRef: `.swarm/archive/codex-migration/${fingerprint}.json`,
        blockers: [],
        report: {},
      } as never,
      now: "2026-07-21T00:00:00.000Z",
    });

    expect({ outcome: result.outcome, blockers: result.blockers }).toEqual({
      outcome: "ready",
      blockers: [],
    });
    const created = result.intents.filter(
      (intent) =>
        intent.action === "create" && String(intent.entry.id) === ruleWritebackEntryId(applied.id),
    );
    expect(created).toHaveLength(1);
  });

  it("does not double-render: the aggregate marker suppresses the migrated per-patch raw", () => {
    const perPatch = entryFor(applied, "migrated");
    const out = renderCodexBookRules([aggregateEntry(), perPatch]);
    expect(out.split(ruleLine).length - 1).toBe(1);
    // ...while structured readers gain the parity they never had.
    expect(renderCodexConstraintsForPlanner([aggregateEntry(), perPatch])).toContain(ruleLine);
  });
});

describe("exact-id-only resolution for rule-writeback targets", () => {
  const first = patch();
  const second = patch({ id: "rwp-2", rationale: "second reason" });

  it("resolves a second patch to a MISS even though it shares the display name", () => {
    const current = [entryFor(first, "migrated")];
    const desired = { id: ruleWritebackEntryId(second.id), kind: "world_rule" as const };

    // Exact-id: patch B does not exist yet, so it must create its own id.
    expect(resolveExactIdMigrationTarget(desired, current).kind).toBe("miss");

    // The generic resolver is why this special path exists: with one existing
    // entry sharing the name, patch B resolves ONTO patch A and would silently
    // never create its own id. Silent at exactly two patches; three or more
    // surface as "ambiguous", so the smallest realistic case is the worst one.
    const generic = resolveMigrationTarget(
      { ...desired, name: "Rule Writeback" },
      current,
    );
    expect(generic.kind).toBe("hit");
    expect(generic.kind === "hit" && generic.entry.id).toBe(ruleWritebackEntryId(first.id));
  });

  it("resolves an existing id to a hit and a wrong-kind squatter to ambiguous", () => {
    const current = [entryFor(first, "migrated")];
    const hit = resolveExactIdMigrationTarget(
      { id: ruleWritebackEntryId(first.id), kind: "world_rule" },
      current,
    );
    expect(hit.kind).toBe("hit");

    const squatter = resolveExactIdMigrationTarget(
      { id: ruleWritebackEntryId(first.id), kind: "hook" },
      current,
    );
    expect(squatter.kind).toBe("ambiguous");
  });
});

describe("seed backfill persisted round-trip", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function freshStore() {
    const root = mkdtempSync(join(tmpdir(), "rwb-seed-"));
    dirs.push(root);
    return { root, store: CodexStore.load(root) };
  }

  function stateWith(patches: RuleWritebackPatch[]) {
    return { ...emptyRuntimeState(), ruleWritebackPatches: patches } as never;
  }

  /** Apply a plan's create + patchMissing inputs through the batch commit seam. */
  function applyPlan(store: CodexStore, plan: ReturnType<typeof planCodexSeed>): void {
    store.applyBatchForSeed([
      ...plan.create.map((input) => ({
        input,
        expectedVersion: null as number | null,
        source: "migrated" as const,
      })),
      ...plan.patchMissing.map((input) => {
        const id = input.id!;
        const cur = store.get(id);
        return {
          input,
          expectedVersion: cur?.version ?? null,
          source: "migrated" as const,
        };
      }),
    ]);
  }

  // The pure-plan test proves intent; this proves the entry it actually writes
  // is one the classifier will still accept on the NEXT run — the shape bug
  // (missing sourceChapter) was invisible to the plan-only test.
  it("writes a canonical entry, and a rerun is idempotent with zero writes", () => {
    const { store } = freshStore();
    const plan1 = planCodexSeed(stateWith([patch()]), store.list());
    expect(plan1.blockers).toHaveLength(0);
    applyPlan(store, plan1);

    const persisted = store.list().find((e) => e.id === ruleWritebackEntryId("rwp-1"));
    expect(persisted).toBeDefined();
    expect(
      classifyRuleWritebackEntry(persisted, "rwp-1", ruleWritebackRuleLine(patch())),
    ).toEqual({ kind: "canonical", provenance: "migrated" });

    const plan2 = planCodexSeed(stateWith([patch()]), store.list());
    expect(plan2.blockers).toHaveLength(0);
    expect(plan2.create.some((c) => c.id === ruleWritebackEntryId("rwp-1"))).toBe(false);
    applyPlan(store, plan2);
    expect(store.list().filter((e) => e.id === ruleWritebackEntryId("rwp-1"))).toHaveLength(1);
    // Re-read from the store: `persisted` above is a pre-rerun snapshot, so
    // asserting on it could not detect a version bump caused by the rerun.
    expect(store.get(ruleWritebackEntryId("rwp-1"))?.version).toBe(1);
    // No history entries at all: a rerun that rewrote the entry would have
    // archived the prior version even if it happened to produce the same bytes.
    expect(store.history(ruleWritebackEntryId("rwp-1"))).toEqual([]);
  });

  it("blocks with zero writes when the id is occupied by a foreign entry", () => {
    const { store } = freshStore();
    store.applyOps(
      [
        {
          type: "upsert",
          expectedVersion: null,
          entry: {
            id: ruleWritebackEntryId("rwp-1"),
            kind: "hook",
            name: "squatter",
            source: "manual",
            sourceChapter: 0,
            data: {
              description: "x", type: "mystery", startChapter: 1, expectedPayoff: "y",
              payoffTiming: "near-term", hookStatus: "planted", lastAdvancedChapter: 1,
            },
          },
        } as never,
      ],
      "manual",
    );
    const before = store.list().length;

    // The planner surfaces the id collision as a blocker; the migration caller
    // must refuse to apply, so nothing is written.
    const plan = planCodexSeed(stateWith([patch()]), store.list());

    expect(plan.blockers.length).toBeGreaterThan(0);
    expect(store.list()).toHaveLength(before);
    expect(store.list().find((e) => e.id === ruleWritebackEntryId("rwp-1"))?.kind).toBe("hook");
  });
});

describe("migrated per-patch suppression bridge", () => {
  const p = patch();
  const ruleLine = ruleWritebackRuleLine(p);

  function aggregate(raw: string, status: "active" | "archived" = "active"): CodexEntry {
    return {
      id: "codex:world_rule:book-rules", kind: "world_rule", name: "Book Rules", version: 1,
      aliases: [], tags: [], status, links: [], source: "migrated",
      legacyKeys: ["bookBible/bookRules"], sourceChapter: 0, createdAt: "t", updatedAt: "t",
      data: { ruleType: "general", scope: "universal", constraints: [], raw },
    } as CodexEntry;
  }

  it("renders the rule exactly once when the aggregate already contains the marker line", () => {
    const out = renderCodexBookRules([aggregate(`BASE\n${ruleLine}`), entryFor(p, "migrated")]);
    expect(out.split(ruleLine).length - 1).toBe(1);
  });

  it("still exposes the rule to structured readers even while raw is suppressed", () => {
    const entries = [aggregate(`BASE\n${ruleLine}`), entryFor(p, "migrated")];
    expect(renderCodexConstraintsForPlanner(entries)).toContain(ruleLine);
  });

  // The guarantee must live in the renderer: handed an UNFILTERED archived
  // aggregate, it must not hide the active per-patch copy.
  //
  // Asserting only `toContain` here would be vacuous — the archived aggregate
  // renders its own raw, which contains the same line either way. Counting
  // occurrences is what distinguishes "per-patch was suppressed" (1) from
  // "per-patch survived" (2).
  it("does not suppress the per-patch entry when the aggregate is archived", () => {
    const out = renderCodexBookRules([
      aggregate(`BASE\n${ruleLine}`, "archived"),
      entryFor(p, "migrated"),
    ]);
    expect(out.split(ruleLine).length - 1).toBe(2);
  });

  // The realistic path: callers filter archived entries out, so the aggregate
  // is absent and the per-patch entry is the ONLY copy left.
  it("renders the per-patch rule when the archived aggregate was filtered out", () => {
    const out = renderCodexBookRules([entryFor(p, "migrated")]);
    expect(out).toContain(ruleLine);
  });

  // Occurrence count, not toContain: the aggregate itself already renders the
  // line, so `toContain` passes even when the per-patch entry IS wrongly
  // suppressed. Only counting distinguishes suppressed (1) from surviving (2).
  it("does not suppress a live reconciler entry even if the text appears in the aggregate", () => {
    const out = renderCodexBookRules([aggregate(`BASE\n${ruleLine}`), entryFor(p, "reconciler")]);
    expect(out.split(ruleLine).length - 1).toBe(2);
  });

  it("does not suppress on a mere substring of aggregate prose", () => {
    const out = renderCodexBookRules([
      aggregate(`BASE and then ${ruleLine} inline in a sentence`),
      entryFor(p, "migrated"),
    ]);
    expect(out.split(ruleLine).length - 1).toBe(2);
  });

  it("does not suppress using another patch's marker line", () => {
    const other = ruleWritebackRuleLine(patch({ id: "rwp-2" }));
    const out = renderCodexBookRules([aggregate(`BASE\n${other}`), entryFor(p, "migrated")]);
    expect(out).toContain(ruleLine);
  });
});
