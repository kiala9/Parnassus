import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  emptyRuntimeState,
  CharacterSchema,
  HookSchema,
  SecretSchema,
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
