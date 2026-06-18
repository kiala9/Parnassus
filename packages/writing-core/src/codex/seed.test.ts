import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  emptyRuntimeState,
  CharacterSchema,
  HookSchema,
  type RuntimeState,
} from "@muses/writing-contracts";
import { CodexStore } from "./fs-codex-store.js";
import { projectCodexToRuntimeState } from "./project.js";
import { seedCodexFromRuntime } from "./seed.js";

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
  return s;
}

describe("seedCodexFromRuntime", () => {
  it("seeds characters/world_rule/hooks with deterministic ids", () => {
    const store = tmpStore();
    const { seeded } = seedCodexFromRuntime(fixture(), store);
    expect(seeded).toBe(3);
    expect(store.get("codex:character:lin")?.kind).toBe("character");
    expect(store.get("codex:hook:h1")?.kind).toBe("hook");
    expect(store.byKind("world_rule")).toHaveLength(1);
    expect(store.get("codex:character:lin")?.source).toBe("migrated");
  });

  it("is idempotent - re-running seeds nothing new", () => {
    const store = tmpStore();
    seedCodexFromRuntime(fixture(), store);
    const second = seedCodexFromRuntime(fixture(), store);
    expect(second.seeded).toBe(0);
    expect(store.get("codex:character:lin")?.version).toBe(1);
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
  });
});
