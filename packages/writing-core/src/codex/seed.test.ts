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
import {
  seedCodexFromRuntime,
  planCodexSeed,
  deriveCodexSeedStatus,
  commitCodexSeedFromRuntime,
  legacyRuntimeId,
} from "./seed.js";
import { commitBookTransaction } from "./book-transaction.js";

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

describe("seedCodexFromRuntime", () => {
  it("seeds characters/world_rule/hooks with deterministic ids", () => {
    const store = tmpStore();
    const { seeded } = seedCodexFromRuntime(fixture(), store);
    expect(seeded).toBe(4);
    expect(store.get("codex:character:lin")?.kind).toBe("character");
    expect(store.get("codex:hook:h1")?.kind).toBe("hook");
    expect(store.get("codex:secret:s1")?.kind).toBe("secret");
    expect(store.byKind("world_rule")).toHaveLength(1);
    expect(store.get("codex:character:lin")?.source).toBe("migrated");
  });

  it("is idempotent - re-running seeds nothing new", () => {
    const store = tmpStore();
    seedCodexFromRuntime(fixture(), store);
    const second = seedCodexFromRuntime(fixture(), store);
    expect(second.seeded).toBe(0);
    expect(store.get("codex:character:lin")?.version).toBe(1);
    expect(store.get("codex:secret:s1")?.version).toBe(1);
  });

  it("does not mutate RuntimeState", () => {
    const store = tmpStore();
    const s = fixture();
    const before = JSON.stringify(s);
    seedCodexFromRuntime(s, store);
    expect(JSON.stringify(s)).toBe(before);
  });

  it("EQUIVALENCE GATE: seed->project round-trips characters/hooks", () => {
    const store = tmpStore();
    const s = fixture();
    seedCodexFromRuntime(s, store);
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

  it("seeds secrets with revealChapter, secretKind, and legacy key", () => {
    const store = tmpStore();
    const s = fixture();
    seedCodexFromRuntime(s, store);
    const entry = store.get("codex:secret:s1");
    expect(entry).toMatchObject({
      kind: "secret",
      legacyKeys: ["secrets/s1"],
      data: {
        text: "管家",
        secretKind: "culprit",
        status: "hidden",
        revealChapter: 5,
        clues: [],
      },
    });
  });

  it("patches missing secret revealChapter on existing entries without overwriting user edits", () => {
    const store = tmpStore();
    store.upsert({
      kind: "secret",
      id: "codex:secret:s1",
      name: "用户改名",
      legacyKeys: ["secrets/s1"],
      data: { text: "用户编辑文本", secretKind: "culprit", status: "hidden", clues: [] },
    }, "manual");
    const before = store.get("codex:secret:s1");
    seedCodexFromRuntime(fixture(), store);
    const after = store.get("codex:secret:s1");
    expect(after?.data).toMatchObject({ text: "用户编辑文本", revealChapter: 5 });
    expect(after?.name).toBe("用户改名");
    expect(after?.version).toBe((before?.version ?? 0) + 1);
  });

  it("throws when existing secret is missing revealChapter and no RuntimeState source exists", () => {
    const store = tmpStore();
    store.upsert({
      kind: "secret",
      id: "codex:secret:s1",
      name: "孤儿秘密",
      legacyKeys: ["secrets/s1"],
      data: { text: "孤儿", secretKind: "other", status: "hidden", clues: [] },
    }, "manual");
    const s = fixture();
    s.secrets = [];
    expect(() => seedCodexFromRuntime(s, store)).toThrow(/revealChapter/);
  });

  it("patches missing character and hook fields from runtime without overwriting user edits", () => {
    const store = tmpStore();
    store.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "用户林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", knownInfo: [], unknownInfo: [] },
    }, "manual");
    store.upsert({
      kind: "hook",
      id: "codex:hook:h1",
      name: "用户钩子",
      legacyKeys: ["hooks/h1"],
      data: { description: "用户描述", type: "mystery", startChapter: 2 },
    }, "manual");
    seedCodexFromRuntime(fixture(), store);
    expect(store.get("codex:character:lin")?.data).toMatchObject({
      role: "protagonist",
      currentLocation: "城西",
      currentState: "警觉",
      knownInfo: ["A"],
      unknownInfo: ["B"],
    });
    expect(store.get("codex:character:lin")?.name).toBe("用户林");
    expect(store.get("codex:hook:h1")?.data).toMatchObject({
      description: "用户描述",
      hookStatus: "progressing",
      lastAdvancedChapter: 5,
    });
  });
});

describe("planCodexSeed + commit (P9·SEED)", () => {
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

  it("deriveCodexSeedStatus eligible / not-needed / blocked", () => {
    const empty = deriveCodexSeedStatus(emptyRuntimeState(), []);
    expect(empty.status).toBe("not-needed");

    const eligible = deriveCodexSeedStatus(fixture(), []);
    expect(eligible.status).toBe("eligible");
    expect(eligible.shouldMarkSeeded).toBe(true);

    const seeded = fixture();
    seeded.codexSeeded = true;
    expect(deriveCodexSeedStatus(seeded, []).status).toBe("not-needed");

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
    expect(deriveCodexSeedStatus(s, store.list()).status).toBe("blocked");
  });

  it("commit marks seeded when create=0 and candidates already covered", () => {
    const store = tmpStore();
    seedCodexFromRuntime(fixture(), store);
    const mark = { n: 0 };
    const s = fixture();
    s.codexSeeded = false;
    const result = commitCodexSeedFromRuntime(s, store, {
      markCodexSeeded: () => {
        mark.n++;
      },
    });
    expect(result.ok).toBe(true);
    expect(result.seeded).toBe(0);
    expect(result.markedSeeded).toBe(true);
    expect(mark.n).toBe(1);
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

  it("orphan secret commit is zero-write", () => {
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
    const before = store.list().map((e) => e.id).sort();
    const result = commitCodexSeedFromRuntime(s, store);
    expect(result.ok).toBe(false);
    expect(store.list().map((e) => e.id).sort()).toEqual(before);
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
    seedCodexFromRuntime(fixture(), store);
    const after = store.get("codex:secret:s1")!;
    expect(after.description).toBe("envelope-desc");
    expect(after.notes).toBe("envelope-notes");
    expect(after.visibilityRange).toEqual([1, 10]);
    expect(after.sourceChapter).toBe(3);
    expect(after.data).toMatchObject({ text: "用户文本", revealChapter: 5 });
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

  it("D: schema-invalid RuntimeState yields code=schema with zero writes", () => {
    const store = tmpStore();
    store.upsert({
      kind: "glossary",
      id: "codex:glossary:g",
      name: "g",
      data: { fields: {} },
    }, "manual");
    const before = store.list().length;
    const badState = { not: "a runtime state" } as unknown as RuntimeState;
    const result = commitCodexSeedFromRuntime(badState, store);
    expect(result.ok).toBe(false);
    expect(result.code).toBe("schema");
    expect(store.list()).toHaveLength(before);
  });

  it("D: schema-invalid existing Codex entry yields code=schema with zero writes", () => {
    const store = tmpStore();
    store.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      data: { role: "protagonist", knownInfo: [], unknownInfo: [] },
    }, "manual");
    // Inject invalid entry into memory without going through schema parse
    const invalid = {
      kind: "character",
      id: "codex:character:poison",
      name: "毒",
      version: 1,
      aliases: [],
      tags: [],
      status: "active",
      source: "manual",
      legacyKeys: [],
      links: [],
      createdAt: "t",
      updatedAt: "t",
      data: { role: "NOT_A_ROLE", knownInfo: [], unknownInfo: [] },
    } as unknown as CodexEntry;
    (store as unknown as { entries: Map<string, CodexEntry> }).entries.set(
      invalid.id,
      invalid,
    );
    const beforeHist = store.history("codex:character:lin").length;
    const result = commitCodexSeedFromRuntime(fixture(), store);
    expect(result.ok).toBe(false);
    expect(result.code).toBe("schema");
    // original valid entry unchanged (no seed writes)
    expect(store.get("codex:character:lin")?.version).toBe(1);
    expect(store.history("codex:character:lin")).toHaveLength(beforeHist);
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

  it("#104257 mark callback throw undoes Codex batch (no committed residue)", () => {
    const store = tmpStore();
    const s = fixture();
    const result = commitCodexSeedFromRuntime(s, store, {
      markCodexSeeded: () => {
        throw new Error("mark boom");
      },
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/mark boom/);
    expect(store.list()).toHaveLength(0);
    expect(store.get("codex:character:lin")).toBeNull();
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

  it("G: accept re-plans after store change; patch-only and already-covered mark", () => {
    const store = tmpStore();
    // status-time plan would create; then pre-seed so accept sees already-covered
    const s = fixture();
    const statusPlan = planCodexSeed(s, store.list());
    expect(statusPlan.counts.create).toBeGreaterThan(0);
    seedCodexFromRuntime(s, store);
    const mark = { n: 0 };
    s.codexSeeded = false;
    const accept = commitCodexSeedFromRuntime(s, store, {
      markCodexSeeded: () => {
        mark.n++;
      },
    });
    expect(accept.ok).toBe(true);
    expect(accept.seeded).toBe(0);
    expect(accept.plan.counts.alreadyCovered).toBeGreaterThan(0);
    expect(accept.markedSeeded).toBe(true);
    expect(mark.n).toBe(1);

    // patch-only path
    const store2 = tmpStore();
    store2.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", knownInfo: [], unknownInfo: [] },
    }, "manual");
    const s2 = emptyRuntimeState();
    s2.characters = fixture().characters;
    s2.codexSeeded = false;
    const mark2 = { n: 0 };
    const patchOnly = commitCodexSeedFromRuntime(s2, store2, {
      markCodexSeeded: () => {
        mark2.n++;
      },
    });
    expect(patchOnly.ok).toBe(true);
    expect(patchOnly.seeded).toBe(0);
    expect(patchOnly.patched).toBeGreaterThan(0);
    expect(patchOnly.markedSeeded).toBe(true);
    expect(mark2.n).toBe(1);
  });
});
