import { describe, it, expect, afterEach } from "vitest";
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
  emptyRuntimeState,
  CharacterSchema,
  HookSchema,
  SecretSchema,
  type RuntimeState,
  type CodexEntry,
} from "@muses/writing-contracts";
import { CodexStore } from "./fs-codex-store.js";
import { codexEntryFilename } from "./codex-id.js";
import { projectCodexToRuntimeState } from "./project.js";
import { planCodexSeed, legacyRuntimeId } from "./seed.js";
import { commitBookTransaction } from "./book-transaction.js";

// P7b B2: the codex-seed status/commit wrappers were retired along with the
// seed flag. Their focused tests are gone with them. The surviving coverage
// below exercises the LIVE P5 migration primitives: planCodexSeed (the pure
// planner still called by legacy-codex-migration), legacyRuntimeId,
// CodexStore.applyBatchForSeed (the batch commit seam), and commitBookTransaction
// (the generic UoW helper).

const dirs: string[] = [];
function tmpStore(): CodexStore {
  const d = mkdtempSync(join(tmpdir(), "codex-seed-"));
  dirs.push(d);
  return CodexStore.load(d);
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function fixture(): RuntimeState {
  const s = emptyRuntimeState();
  s.bookBible.bookRules = "战力上限：化神。";
  s.characters = [
    CharacterSchema.parse({
      id: "lin",
      name: "林",
      role: "protagonist",
      tags: ["mc"],
      aliases: ["小林"],
      contrastDetail: "外冷内热",
      currentLocation: "城西",
      currentState: "警觉",
      knownInfo: ["A"],
      unknownInfo: ["B"],
    }),
  ];
  s.hooks = [
    HookSchema.parse({
      id: "h1",
      description: "断剑之谜",
      status: "progressing",
      type: "mystery",
      startChapter: 2,
      lastAdvancedChapter: 5,
      expectedPayoff: "认祖归宗",
      payoffTiming: "mid-arc",
    }),
  ];
  s.secrets = [
    SecretSchema.parse({
      id: "s1",
      text: "管家",
      kind: "culprit",
      revealChapter: 5,
      status: "hidden",
      clues: [],
      createdAt: "2026-01-01T00:00:00.000Z",
    }),
  ];
  return s;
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

describe("planCodexSeed + legacyRuntimeId + applyBatchForSeed (P9·SEED)", () => {
  it("EQUIVALENCE GATE: plan->applyBatch->project round-trips characters/hooks", () => {
    const store = tmpStore();
    const s = fixture();
    applyPlan(store, planCodexSeed(s, store.list()));
    const projected = projectCodexToRuntimeState(store.list(), s);
    expect(projected.characters).toEqual(s.characters);
    expect(projected.hooks).toEqual(s.hooks);
    expect(projected.secrets).toHaveLength(1);
    expect(projected.secrets[0]).toMatchObject({
      id: "s1",
      text: "管家",
      kind: "culprit",
      revealChapter: 5,
      status: "hidden",
      clues: [],
    });
  });

  it("plan is pure and classifies create/patch/covered/manual", () => {
    const store = tmpStore();
    store.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "用户林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", knownInfo: [], unknownInfo: [] },
    }, "manual");
    const before = store.list().length;
    const plan = planCodexSeed(fixture(), store.list());
    expect(store.list()).toHaveLength(before);
    expect(plan.create.some((c) => c.id === "codex:hook:h1")).toBe(true);
    expect(plan.patchMissing.some((c) => c.id === "codex:character:lin")).toBe(true);
    expect(plan.preservedManual).toContain("codex:character:lin");
    expect(plan.blockers).toHaveLength(0);
    expect(plan.counts.candidates).toBeGreaterThan(0);
  });

  it("plan blocks on orphan secret missing revealChapter with no runtime source", () => {
    const store = tmpStore();
    store.upsert({
      kind: "secret",
      id: "codex:secret:s1",
      name: "孤儿",
      legacyKeys: ["secrets/s1"],
      data: { text: "x", secretKind: "other", status: "hidden", clues: [] },
    }, "manual");
    const s = fixture();
    s.secrets = [];
    const plan = planCodexSeed(s, store.list());
    expect(plan.blockers.some((b) => b.code === "orphan_secret")).toBe(true);
  });

  it("book transaction validate failure never calls apply", () => {
    let applied = false;
    const r = commitBookTransaction({
      validate: () => ({ ok: false, error: "blocked", code: "orphan_secret" }),
      apply: () => {
        applied = true;
        return 1;
      },
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("orphan_secret");
    expect(applied).toBe(false);
  });

  // ── A–G CORE REVIEW closure ────────────────────────────────────────

  it("A: patchMissing preserves base envelope fields (description/notes/visibilityRange/sourceChapter)", () => {
    const store = tmpStore();
    store.upsert({
      kind: "secret",
      id: "codex:secret:s1",
      name: "用户名",
      description: "envelope-desc",
      notes: "envelope-notes",
      visibilityRange: [1, 10],
      sourceChapter: 3,
      legacyKeys: ["secrets/s1"],
      data: { text: "用户文本", secretKind: "culprit", status: "hidden", clues: [] },
    }, "manual");
    const plan = planCodexSeed(fixture(), store.list());
    const patch = plan.patchMissing.find((p) => p.id === "codex:secret:s1");
    expect(patch).toBeDefined();
    expect(patch).toMatchObject({
      name: "用户名",
      description: "envelope-desc",
      notes: "envelope-notes",
      visibilityRange: [1, 10],
      sourceChapter: 3,
      data: { text: "用户文本", revealChapter: 5 },
    });
    applyPlan(store, plan);
    const after = store.get("codex:secret:s1")!;
    expect(after.description).toBe("envelope-desc");
    expect(after.notes).toBe("envelope-notes");
    expect(after.visibilityRange).toEqual([1, 10]);
    expect(after.sourceChapter).toBe(3);
    expect(after.data).toMatchObject({ text: "用户文本", revealChapter: 5 });
  });

  it("A: empty world_rule raw is patchMissing from bookRules; non-empty raw stays alreadyCovered", () => {
    const store = tmpStore();
    store.upsert({
      kind: "world_rule",
      id: "codex:world_rule:book-rules",
      name: "Book Rules",
      description: "envelope-wr",
      legacyKeys: ["bookBible/bookRules"],
      data: { ruleType: "general", scope: "universal", constraints: [], raw: "   " },
    }, "manual");
    const s = fixture();
    const plan = planCodexSeed(s, store.list());
    const patch = plan.patchMissing.find((p) => p.id === "codex:world_rule:book-rules");
    expect(patch).toBeDefined();
    expect(plan.alreadyCovered).not.toContain("codex:world_rule:book-rules");
    expect(plan.preservedManual).toContain("codex:world_rule:book-rules");
    expect(patch).toMatchObject({
      name: "Book Rules",
      description: "envelope-wr",
      data: { raw: "战力上限：化神。" },
    });

    applyPlan(store, plan);
    const after = store.get("codex:world_rule:book-rules")!;
    expect(after.description).toBe("envelope-wr");
    expect(after.source).toBe("manual");
    expect(after.data).toMatchObject({ raw: "战力上限：化神。" });

    const covered = planCodexSeed(s, store.list());
    expect(covered.patchMissing.some((p) => p.id === "codex:world_rule:book-rules")).toBe(false);
    expect(covered.alreadyCovered).toContain("codex:world_rule:book-rules");
  });

  it("B: secret legacyRuntimeId strips codex:secret: when legacyKeys absent", () => {
    const entry = {
      kind: "secret" as const,
      id: "codex:secret:orphan-x",
      name: "x",
      version: 1,
      aliases: [],
      tags: [],
      status: "active" as const,
      source: "manual" as const,
      legacyKeys: [] as string[],
      links: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      data: { text: "t", secretKind: "other" as const, status: "hidden" as const, clues: [] },
    };
    expect(legacyRuntimeId(entry, "secrets/")).toBe("orphan-x");
  });

  it("C: duplicate runtime ids are collision blockers; preservedManual counts are deduped", () => {
    const s = fixture();
    s.characters = [...s.characters, s.characters[0]!];
    const plan = planCodexSeed(s, []);
    expect(plan.blockers.some((b) => b.code === "collision" && b.message.includes("duplicate runtime character"))).toBe(true);

    const store = tmpStore();
    store.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", knownInfo: [], unknownInfo: [] },
    }, "manual");
    // plan will list preservedManual once even if patch + path hits manual
    const p2 = planCodexSeed(fixture(), store.list());
    const manualCount = p2.preservedManual.filter((id) => id === "codex:character:lin").length;
    expect(manualCount).toBe(1);
    expect(p2.counts.preservedManual).toBe(p2.preservedManual.length);
  });

  it("E: applyBatch rolls back disk+memory when a later write fails", () => {
    const store = tmpStore();
    store.upsert({
      kind: "character",
      id: "codex:character:keep",
      name: "保留",
      data: { role: "protagonist", knownInfo: [], unknownInfo: [] },
    }, "manual");
    const beforeIds = store.list().map((e) => e.id).sort();
    const beforeHist = store.history("codex:character:keep").length;

    // Monkey-patch private writeAtomic on the instance for mid-batch failure
    let writes = 0;
    const proto = Object.getPrototypeOf(store) as {
      writeAtomic: (entry: CodexEntry) => void;
    };
    const origWrite = proto.writeAtomic;
    proto.writeAtomic = function (this: CodexStore, entry: CodexEntry) {
      writes++;
      if (writes > 1) throw new Error("disk boom");
      return origWrite.call(this, entry);
    };

    try {
      expect(() =>
        store.applyBatchForSeed([
          {
            input: {
              kind: "hook",
              id: "codex:hook:new1",
              name: "h1",
              data: { description: "d", type: "mystery", startChapter: 1 },
            },
            expectedVersion: null,
            source: "migrated",
          },
          {
            input: {
              kind: "hook",
              id: "codex:hook:new2",
              name: "h2",
              data: { description: "d2", type: "mystery", startChapter: 1 },
            },
            expectedVersion: null,
            source: "migrated",
          },
        ]),
      ).toThrow(/disk boom/);
    } finally {
      proto.writeAtomic = origWrite;
    }
    expect(store.list().map((e) => e.id).sort()).toEqual(beforeIds);
    expect(store.get("codex:hook:new1")).toBeNull();
    expect(store.history("codex:character:keep")).toHaveLength(beforeHist);
  });

  it("#104497 (a) pure first-plan/apply/second-plan version-stable for no-reveal secret", () => {
    const store = tmpStore();
    store.upsert({
      kind: "secret",
      id: "codex:secret:s1",
      name: "无章密",
      legacyKeys: ["secrets/s1"],
      data: { text: "仍缺章", secretKind: "other", status: "hidden", clues: [] },
    }, "manual");
    const s = fixture();
    // Source present, no revealChapter on runtime secret (defensive cast)
    s.secrets = [
      {
        id: "s1",
        text: "仍缺章",
        kind: "other",
        status: "hidden",
        clues: [],
        createdAt: "2026-01-01T00:00:00.000Z",
      } as (typeof s.secrets)[number],
    ];
    // 1) first plan: no orphan blocker; secret alreadyCovered; other creates exist
    const plan1 = planCodexSeed(s, store.list());
    expect(plan1.blockers).toHaveLength(0);
    expect(plan1.alreadyCovered).toContain("codex:secret:s1");
    expect(plan1.patchMissing.some((p) => p.id === "codex:secret:s1")).toBe(false);
    expect(plan1.create.some((c) => c.id === "codex:character:lin")).toBe(true);
    // 2) apply only the creates/patches from plan1 (not full fixture with reveal)
    store.applyBatchForSeed([
      ...plan1.create.map((input) => ({
        input,
        expectedVersion: null as const,
        source: "migrated" as const,
      })),
      ...plan1.patchMissing.map((input) => {
        const id = input.id!;
        const cur = store.get(id);
        return {
          input,
          expectedVersion: cur?.version ?? null,
          source: "migrated" as const,
        };
      }),
    ]);
    const secretAfter = store.get("codex:secret:s1")!;
    expect(secretAfter.data.revealChapter).toBeUndefined();
    const secretVersion = secretAfter.version;
    // 3) second plan: still no blocker; secret still covered; version stable
    const plan2 = planCodexSeed(s, store.list());
    expect(plan2.blockers).toHaveLength(0);
    expect(plan2.alreadyCovered).toContain("codex:secret:s1");
    expect(plan2.create.some((c) => c.id === "codex:character:lin")).toBe(false);
    expect(store.get("codex:secret:s1")?.version).toBe(secretVersion);
  });

  it("#104497 (b) history restore hits prospective 2.json sentinel (not untouched 1.json)", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-batch-"));
    dirs.push(root);
    const store = CodexStore.load(root);
    store.create(
      {
        kind: "character",
        id: "codex:character:keep",
        name: "v1",
        data: { role: "protagonist", knownInfo: [], unknownInfo: [] },
      },
      "manual",
    );
    // v1 → v2 via versioned update; batch then goes 2→3 writing prospective history **2.json**.
    store.update("codex:character:keep", 1, {
      kind: "character",
      ops: [
        { op: "set", field: "name", value: "v2" },
        { op: "set", field: "data.knownInfo", value: ["k"] },
      ],
    });
    expect(store.get("codex:character:keep")?.version).toBe(2);

    const histDir = join(
      root,
      ".swarm",
      "codex",
      ".history",
      codexEntryFilename("codex:character:keep").replace(/\.json$/, ""),
    );
    // Precreate exact prospective 2.json sentinel that batch will overwrite
    mkdirSync(histDir, { recursive: true });
    const prospectivePath = join(histDir, "2.json");
    const sentinel = Buffer.from(JSON.stringify({ sentinel: "pre-batch-2" }), "utf8");
    writeFileSync(prospectivePath, sentinel);

    let writes = 0;
    const proto = Object.getPrototypeOf(store) as {
      writeAtomic: (entry: CodexEntry, tmpTrack?: string[]) => void;
    };
    const origWrite = proto.writeAtomic;
    proto.writeAtomic = function (this: CodexStore, entry: CodexEntry, tmpTrack?: string[]) {
      writes++;
      if (writes > 1) {
        const tmp = join(root, ".swarm", "codex", `${codexEntryFilename("codex:character:keep")}.tmp`);
        writeFileSync(tmp, "{partial", "utf8");
        tmpTrack?.push(tmp);
        throw new Error("disk boom");
      }
      return origWrite.call(this, entry, tmpTrack);
    };

    try {
      expect(() =>
        store.applyBatchForSeed([
          {
            input: {
              kind: "character",
              id: "codex:character:keep",
              name: "v3",
              data: { role: "protagonist", knownInfo: ["k"], unknownInfo: [] },
            },
            // keep is already at version 2; seed OCC requires the version read.
            expectedVersion: 2,
            source: "migrated",
          },
          {
            input: {
              kind: "hook",
              id: "codex:hook:new",
              name: "n",
              data: { description: "d", type: "mystery", startChapter: 1 },
            },
            expectedVersion: null,
            source: "migrated",
          },
        ]),
      ).toThrow(/disk boom/);
    } finally {
      proto.writeAtomic = origWrite;
    }

    // Must restore the prospective 2.json sentinel bytes (not merely leave 1.json alone)
    expect(existsSync(prospectivePath)).toBe(true);
    expect(readFileSync(prospectivePath)).toEqual(sentinel);
    const debris = readdirSync(join(root, ".swarm", "codex")).filter((n) => n.endsWith(".tmp"));
    expect(debris).toEqual([]);
    expect(store.get("codex:character:keep")?.name).toBe("v2");
    expect(store.get("codex:character:keep")?.version).toBe(2);
    const reloaded = CodexStore.load(root);
    expect(reloaded.get("codex:character:keep")?.name).toBe("v2");
    expect(readFileSync(prospectivePath)).toEqual(sentinel);
  });

  it("#104257 applyBatch success reload-from-disk sees all committed entries", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-batch-ok-"));
    dirs.push(root);
    const store = CodexStore.load(root);
    const { entries } = store.applyBatchForSeed([
      {
        input: {
          kind: "character",
          id: "codex:character:lin",
          name: "林",
          data: { role: "protagonist", knownInfo: [], unknownInfo: [] },
        },
        expectedVersion: null,
            source: "migrated",
      },
      {
        input: {
          kind: "hook",
          id: "codex:hook:h1",
          name: "钩",
          data: { description: "d", type: "mystery", startChapter: 1 },
        },
        expectedVersion: null,
            source: "migrated",
      },
    ]);
    expect(entries).toHaveLength(2);
    const reloaded = CodexStore.load(root);
    expect(reloaded.get("codex:character:lin")?.name).toBe("林");
    expect(reloaded.get("codex:hook:h1")?.name).toBe("钩");
  });
});
