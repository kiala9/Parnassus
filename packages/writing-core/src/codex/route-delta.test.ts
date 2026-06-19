import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  emptyRuntimeState,
  CharacterSchema,
  HookSchema,
  SecretSchema,
  type RuntimeStateDelta,
} from "@muses/writing-contracts";
import { CodexStore } from "./fs-codex-store.js";
import { seedCodexFromRuntime } from "./seed.js";
import { projectCodexToRuntimeState } from "./project.js";
import { routeDelta } from "./route-delta.js";

const dirs: string[] = [];
function tmpStore(): CodexStore {
  const d = mkdtempSync(join(tmpdir(), "codex-route-"));
  dirs.push(d);
  return CodexStore.load(d);
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function seededStore(): CodexStore {
  const store = tmpStore();
  const s = emptyRuntimeState();
  s.characters = [
    CharacterSchema.parse({ id: "lin", name: "林", role: "protagonist" }),
  ];
  seedCodexFromRuntime(s, store);
  return store;
}

function charUpsertDelta(): RuntimeStateDelta {
  return {
    chapter: 7,
    characterOps: {
      upsert: [
        CharacterSchema.parse({
          id: "lin",
          name: "林惊蛰",
          role: "protagonist",
          currentLocation: "北境",
          currentState: "受伤",
        }),
      ],
      remove: [],
    },
    summaryAppends: [],
    summaryConsolidations: [],
    notes: [],
  };
}

describe("routeDelta (HR1)", () => {
  it("emits a codex patch for codex-owned changes and a full projected runtimeDelta", () => {
    const store = seededStore();
    const routed = routeDelta(charUpsertDelta(), store);
    expect(routed.codexOps).toHaveLength(1);
    expect(routed.codexOps[0].type).toBe("patch");
    const upserts = routed.runtimeDelta.characterOps?.upsert ?? [];
    expect(upserts).toHaveLength(1);
    expect(upserts[0]).toMatchObject({
      id: "lin",
      name: "林惊蛰",
    });
  });

  it("does NOT mutate the store", () => {
    const store = seededStore();
    const before = store.get("codex:character:lin")?.version;
    routeDelta(charUpsertDelta(), store);
    expect(store.get("codex:character:lin")?.version).toBe(before);
    expect(store.get("codex:character:lin")?.name).toBe("林");
  });

  it("preview == post-commit recompute (bela watchpoint)", () => {
    const store = seededStore();
    const delta = charUpsertDelta();
    const routed = routeDelta(delta, store);
    store.applyOps(routed.codexOps, "extracted");
    const recomputed = projectCodexToRuntimeState(store.list(), {
      characters: delta.characterOps?.upsert ?? [],
      hooks: delta.hookOps?.upsert ?? [],
      secrets: [], cheatProgress: [],
    }).characters.filter((c) => c.id === "lin");
    expect(recomputed).toEqual(routed.runtimeDelta.characterOps?.upsert);
  });

  it("creates a codex upsert for a brand-new character", () => {
    const store = seededStore();
    const delta = charUpsertDelta();
    delta.characterOps!.upsert = [
      CharacterSchema.parse({ id: "new", name: "新角", role: "ally" }),
    ];
    const routed = routeDelta(delta, store);
    expect(routed.codexOps[0].type).toBe("upsert");
  });

  it("unchanged character identity emits no codex op", () => {
    const store = seededStore();
    const delta = charUpsertDelta();
    delta.characterOps!.upsert = [
      CharacterSchema.parse({ id: "lin", name: "林", role: "protagonist" }),
    ];
    const routed = routeDelta(delta, store);
    expect(routed.codexOps).toHaveLength(0);
  });

  it("character removal emits a Codex archive op + keeps runtimeDelta.remove (bela-B2)", () => {
    const store = seededStore();
    const delta: RuntimeStateDelta = {
      chapter: 9,
      characterOps: { upsert: [], remove: ["lin"] },
      summaryAppends: [],
      summaryConsolidations: [],
      notes: [],
    };
    const routed = routeDelta(delta, store);
    expect(routed.codexOps).toEqual([{ type: "archive", id: "codex:character:lin" }]);
    expect(routed.runtimeDelta.characterOps?.remove).toEqual(["lin"]);
  });

  it("archives a codex-native character (no legacyKeys) on remove (bela-B2 round-2)", () => {
    const store = tmpStore();
    store.upsert(
      { kind: "character", id: "codex:character:ghost", name: "影", data: { role: "minor" } },
      "manual",
    );
    const projected = projectCodexToRuntimeState(store.list(), {
      characters: [], hooks: [], secrets: [], cheatProgress: [],
    });
    expect(projected.characters.find((c) => c.id === "codex:character:ghost")).toBeTruthy();
    const delta: RuntimeStateDelta = {
      chapter: 3,
      characterOps: { upsert: [], remove: ["codex:character:ghost"] },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    const routed = routeDelta(delta, store);
    expect(routed.codexOps).toEqual([{ type: "archive", id: "codex:character:ghost" }]);
  });

  it("unchanged hook identity emits no codex op", () => {
    const store = tmpStore();
    const s = emptyRuntimeState();
    s.hooks = [
      HookSchema.parse({
        id: "h1", description: "断剑", status: "planted", type: "mystery",
        startChapter: 2, lastAdvancedChapter: 2, expectedPayoff: "X", payoffTiming: "near-term",
      }),
    ];
    seedCodexFromRuntime(s, store);
    const delta: RuntimeStateDelta = {
      chapter: 6,
      hookOps: {
        upsert: [
          HookSchema.parse({
            id: "h1", description: "断剑", status: "planted", type: "mystery",
            startChapter: 2, lastAdvancedChapter: 2, expectedPayoff: "X",
            payoffTiming: "near-term",
          }),
        ],
        mention: [], resolve: [], defer: [],
      },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    const routed = routeDelta(delta, store);
    expect(routed.codexOps).toHaveLength(0);
  });

  it("end-to-end: route remove -> applyOps -> projection drops the character (archive-not-delete)", () => {
    const store = seededStore();
    const delta: RuntimeStateDelta = {
      chapter: 9,
      characterOps: { upsert: [], remove: ["lin"] },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    const routed = routeDelta(delta, store);
    store.applyOps(routed.codexOps, "extracted");
    const projected = projectCodexToRuntimeState(store.list(), {
      characters: [], hooks: [], secrets: [], cheatProgress: [],
    });
    expect(projected.characters.find((c) => c.id === "lin")).toBeUndefined();
    expect(store.get("codex:character:lin")?.status).toBe("archived");
  });
});


describe("routeDelta secretOps", () => {
  function secretUpsert() {
    return SecretSchema.parse({
      id: "s1",
      text: "管家",
      kind: "culprit",
      revealChapter: 5,
      status: "hidden",
      clues: [],
      createdAt: "2026-01-01T00:00:00.000Z",
    });
  }

  function upsertDraftSecret(store: CodexStore): void {
    store.upsert({
      kind: "secret",
      id: "codex:secret:s1",
      name: "管家",
      aliases: ["老周"],
      tags: ["mystery"],
      status: "draft",
      visibilityRange: [2, 8],
      description: "original description",
      notes: "original notes",
      links: [{ targetId: "codex:character:lin", role: "keeper" }],
      source: "manual",
      sourceChapter: 4,
      legacyKeys: ["secrets/s1"],
      data: { text: "管家", secretKind: "culprit", revealChapter: 5, status: "hidden", clues: [] },
    }, "manual");
  }

  it("routes secretOps.upsert to a Codex secret upsert", () => {
    const store = tmpStore();
    const secret = secretUpsert();
    const delta: RuntimeStateDelta = {
      chapter: 5,
      secretOps: { upsert: [secret], setStatus: [] },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    const routed = routeDelta(delta, store);
    expect(routed.codexOps).toHaveLength(1);
    expect(routed.codexOps[0]).toMatchObject({
      type: "upsert",
      entry: {
        kind: "secret",
        id: "codex:secret:s1",
        data: { text: "管家", secretKind: "culprit", revealChapter: 5, status: "hidden", clues: [] },
      },
    });
    expect(routed.runtimeDelta.secretOps).toEqual(delta.secretOps);
  });

  it("routes secretOps.setStatus by reading existing entry and emitting full upsert", () => {
    const store = tmpStore();
    store.upsert({
      kind: "secret",
      id: "codex:secret:s1",
      name: "管家",
      legacyKeys: ["secrets/s1"],
      data: { text: "管家", secretKind: "culprit", revealChapter: 5, status: "hidden", clues: [] },
    }, "migrated");
    const delta: RuntimeStateDelta = {
      chapter: 6,
      secretOps: { upsert: [], setStatus: [{ id: "s1", status: "revealed" }] },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    const routed = routeDelta(delta, store);
    expect(routed.codexOps).toHaveLength(1);
    expect(routed.codexOps[0]).toMatchObject({
      type: "upsert",
      entry: { kind: "secret", id: "codex:secret:s1", data: { status: "revealed", revealChapter: 5 } },
    });
    expect(routed.runtimeDelta.secretOps).toEqual(delta.secretOps);
  });

  it("preserves existing secret base metadata when applying setStatus full upsert", () => {
    const store = tmpStore();
    upsertDraftSecret(store);
    const delta: RuntimeStateDelta = {
      chapter: 6,
      secretOps: { upsert: [], setStatus: [{ id: "s1", status: "revealed" }] },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    const routed = routeDelta(delta, store);
    store.applyOps(routed.codexOps, "extracted");
    const entry = store.get("codex:secret:s1");
    expect(entry).toMatchObject({
      status: "draft",
      visibilityRange: [2, 8],
      description: "original description",
      notes: "original notes",
      links: [{ targetId: "codex:character:lin", role: "keeper" }],
      source: "manual",
      sourceChapter: 4,
      legacyKeys: ["secrets/s1"],
      data: { status: "revealed" },
    });
  });

  it("preserves existing secret base metadata when applying changed secret full upsert", () => {
    const store = tmpStore();
    upsertDraftSecret(store);
    const secret = SecretSchema.parse({
      ...secretUpsert(),
      text: "管家其实是旧王党",
    });
    const delta: RuntimeStateDelta = {
      chapter: 6,
      secretOps: { upsert: [secret], setStatus: [] },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    const routed = routeDelta(delta, store);
    store.applyOps(routed.codexOps, "extracted");
    const entry = store.get("codex:secret:s1");
    expect(entry).toMatchObject({
      status: "draft",
      links: [{ targetId: "codex:character:lin", role: "keeper" }],
      source: "manual",
      sourceChapter: 4,
      data: { text: "管家其实是旧王党", status: "hidden" },
    });
  });

  it("routes mixed character, hook, and secret changes", () => {
    const store = tmpStore();
    const delta: RuntimeStateDelta = {
      chapter: 7,
      characterOps: { upsert: [CharacterSchema.parse({ id: "lin", name: "林", role: "protagonist" })], remove: [] },
      hookOps: { upsert: [HookSchema.parse({ id: "h1", description: "断剑", status: "planted", type: "mystery", startChapter: 1, lastAdvancedChapter: 1, expectedPayoff: "X", payoffTiming: "near-term" })], mention: [], resolve: [], defer: [] },
      secretOps: { upsert: [secretUpsert()], setStatus: [] },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    const routed = routeDelta(delta, store);
    expect(routed.codexOps.map((op) => op.type)).toEqual(["upsert", "upsert", "upsert"]);
    expect(routed.codexOps.map((op) => op.type === "upsert" ? op.entry.kind : "archive")).toEqual(["character", "hook", "secret"]);
  });

  it("throws when secretOps.setStatus target is missing", () => {
    const store = tmpStore();
    const delta: RuntimeStateDelta = {
      chapter: 6,
      secretOps: { upsert: [], setStatus: [{ id: "missing", status: "revealed" }] },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    expect(() => routeDelta(delta, store)).toThrow(/secret/);
  });

  it("skips unchanged secret upsert", () => {
    const store = tmpStore();
    const secret = secretUpsert();
    store.upsert({
      kind: "secret",
      id: "codex:secret:s1",
      name: "管家",
      legacyKeys: ["secrets/s1"],
      data: { text: "管家", secretKind: "culprit", revealChapter: 5, status: "hidden", clues: [] },
    }, "migrated");
    const delta: RuntimeStateDelta = {
      chapter: 5,
      secretOps: { upsert: [secret], setStatus: [] },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    const routed = routeDelta(delta, store);
    expect(routed.codexOps).toEqual([]);
    expect(routed.runtimeDelta.secretOps).toEqual(delta.secretOps);
  });
});


describe("routeDelta character/hook full-field routing", () => {
  it("routes character dynamic fields into Codex data", () => {
    const store = seededStore();
    const delta = charUpsertDelta();
    const routed = routeDelta(delta, store);
    expect(routed.codexOps).toHaveLength(1);
    expect(routed.codexOps[0]).toMatchObject({
      type: "patch",
      patch: { data: { currentLocation: "北境", currentState: "受伤" } },
    });
    expect(routed.runtimeDelta.characterOps?.upsert?.[0]).toMatchObject({
      currentLocation: "北境",
      currentState: "受伤",
    });
  });

  it("character unchanged check includes full dynamic fields", () => {
    const store = tmpStore();
    const s = emptyRuntimeState();
    const character = CharacterSchema.parse({
      id: "lin",
      name: "林",
      role: "protagonist",
      currentLocation: "城西",
      currentState: "警觉",
      knownInfo: ["A"],
      unknownInfo: ["B"],
    });
    s.characters = [character];
    seedCodexFromRuntime(s, store);
    const delta: RuntimeStateDelta = {
      chapter: 7,
      characterOps: { upsert: [character], remove: [] },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    const routed = routeDelta(delta, store);
    expect(routed.codexOps).toEqual([]);
  });

  it("routes hook status, lastAdvancedChapter, and notes into Codex data", () => {
    const store = tmpStore();
    const s = emptyRuntimeState();
    s.hooks = [HookSchema.parse({
      id: "h1", description: "断剑", status: "planted", type: "mystery",
      startChapter: 2, lastAdvancedChapter: 2, expectedPayoff: "X", payoffTiming: "near-term",
    })];
    seedCodexFromRuntime(s, store);
    const delta: RuntimeStateDelta = {
      chapter: 6,
      hookOps: {
        upsert: [HookSchema.parse({
          id: "h1", description: "断剑", status: "progressing", type: "mystery",
          startChapter: 2, lastAdvancedChapter: 6, expectedPayoff: "X",
          payoffTiming: "near-term", notes: "advanced",
        })],
        mention: [], resolve: [], defer: [],
      },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    const routed = routeDelta(delta, store);
    expect(routed.codexOps).toHaveLength(1);
    expect(routed.codexOps[0]).toMatchObject({
      type: "patch",
      patch: { data: { hookStatus: "progressing", lastAdvancedChapter: 6, notes: "advanced" } },
    });
    const up = routed.runtimeDelta.hookOps?.upsert?.[0];
    expect(up?.status).toBe("progressing");
    expect(up?.lastAdvancedChapter).toBe(6);
    expect(up?.notes).toBe("advanced");
  });

  it("hook unchanged check includes full dynamic fields", () => {
    const store = tmpStore();
    const s = emptyRuntimeState();
    s.hooks = [HookSchema.parse({
      id: "h1", description: "断剑", status: "planted", type: "mystery",
      startChapter: 2, lastAdvancedChapter: 2, expectedPayoff: "X", payoffTiming: "near-term",
    })];
    seedCodexFromRuntime(s, store);
    const delta: RuntimeStateDelta = {
      chapter: 6,
      hookOps: {
        upsert: [HookSchema.parse({
          id: "h1", description: "断剑", status: "planted", type: "mystery",
          startChapter: 2, lastAdvancedChapter: 2, expectedPayoff: "X", payoffTiming: "near-term",
        })],
        mention: [], resolve: [], defer: [],
      },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    const routed = routeDelta(delta, store);
    expect(routed.codexOps).toEqual([]);
  });

  it("routes hook resolve and defer to hookStatus updates", () => {
    const store = tmpStore();
    const s = emptyRuntimeState();
    s.hooks = [HookSchema.parse({
      id: "h1", description: "断剑", status: "planted", type: "mystery",
      startChapter: 2, lastAdvancedChapter: 2, expectedPayoff: "X", payoffTiming: "near-term",
    })];
    seedCodexFromRuntime(s, store);
    const resolveDelta: RuntimeStateDelta = {
      chapter: 7,
      hookOps: { upsert: [], mention: [], resolve: ["h1"], defer: [] },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    const deferDelta: RuntimeStateDelta = {
      chapter: 7,
      hookOps: { upsert: [], mention: [], resolve: [], defer: ["h1"] },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    expect(routeDelta(resolveDelta, store).codexOps[0]).toMatchObject({
      type: "upsert",
      entry: { kind: "hook", data: { hookStatus: "resolved" } },
    });
    expect(routeDelta(deferDelta, store).codexOps[0]).toMatchObject({
      type: "upsert",
      entry: { kind: "hook", data: { hookStatus: "deferred" } },
    });
  });


  it("preserves existing hook base metadata when applying resolve full upsert", () => {
    const store = tmpStore();
    store.upsert({
      kind: "hook",
      id: "codex:hook:h1",
      name: "断剑",
      aliases: ["blade"],
      tags: ["main"],
      status: "draft",
      visibilityRange: [1, 10],
      description: "entry description",
      notes: "entry notes",
      links: [{ targetId: "codex:character:lin", role: "owner" }],
      source: "manual",
      sourceChapter: 2,
      legacyKeys: ["hooks/h1"],
      data: {
        description: "断剑",
        type: "mystery",
        startChapter: 2,
        expectedPayoff: "X",
        payoffTiming: "near-term",
        hookStatus: "planted",
        lastAdvancedChapter: 2,
      },
    }, "manual");
    const delta: RuntimeStateDelta = {
      chapter: 7,
      hookOps: { upsert: [], mention: [], resolve: ["h1"], defer: [] },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    const routed = routeDelta(delta, store);
    store.applyOps(routed.codexOps, "extracted");
    const entry = store.get("codex:hook:h1");
    expect(entry).toMatchObject({
      status: "draft",
      visibilityRange: [1, 10],
      description: "entry description",
      notes: "entry notes",
      links: [{ targetId: "codex:character:lin", role: "owner" }],
      source: "manual",
      sourceChapter: 2,
      legacyKeys: ["hooks/h1"],
      data: { hookStatus: "resolved" },
    });
  });
});
