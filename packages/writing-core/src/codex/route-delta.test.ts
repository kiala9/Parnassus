import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  emptyRuntimeState,
  CharacterSchema,
  HookSchema,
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
      currentLocation: "北境",
      currentState: "受伤",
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
      cheatProgress: [],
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

  it("dynamic-only update emits NO codex op but still updates runtimeDelta (bela-B3)", () => {
    const store = seededStore();
    const delta = charUpsertDelta();
    delta.characterOps!.upsert = [
      CharacterSchema.parse({ id: "lin", name: "林", role: "protagonist", currentLocation: "雪原" }),
    ];
    const routed = routeDelta(delta, store);
    expect(routed.codexOps).toHaveLength(0);
    expect(routed.runtimeDelta.characterOps?.upsert?.[0].currentLocation).toBe("雪原");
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
      characters: [], hooks: [], cheatProgress: [],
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

  it("hook dynamic-only update emits NO codex op but still updates runtimeDelta (bela-B3 hooks)", () => {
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
            id: "h1", description: "断剑", status: "progressing", type: "mystery",
            startChapter: 2, lastAdvancedChapter: 6, expectedPayoff: "X",
            payoffTiming: "near-term", notes: "advanced",
          }),
        ],
        mention: [], resolve: [], defer: [],
      },
      summaryAppends: [], summaryConsolidations: [], notes: [],
    };
    const routed = routeDelta(delta, store);
    expect(routed.codexOps).toHaveLength(0);
    const up = routed.runtimeDelta.hookOps?.upsert?.[0];
    expect(up?.status).toBe("progressing");
    expect(up?.lastAdvancedChapter).toBe(6);
    expect(up?.notes).toBe("advanced");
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
      characters: [], hooks: [], cheatProgress: [],
    });
    expect(projected.characters.find((c) => c.id === "lin")).toBeUndefined();
    expect(store.get("codex:character:lin")?.status).toBe("archived");
  });
});
