import { describe, expect, it } from "vitest";
import { emptyRuntimeState, type CodexEntry, type RuntimeState } from "@muses/writing-contracts";
import { projectCodexToRuntimeState } from "../codex/project.js";
import {
  buildNarrativeReadModel,
  resolveChars,
  resolveHooks,
  resolveSecrets,
  resolveSummaries,
} from "./read-model.js";

const ts = "2026-01-01T00:00:00.000Z";

function stateWithLegacyTruth(): RuntimeState {
  const state = emptyRuntimeState();
  state.characters = [{
    id: "legacy-char",
    name: "旧角色",
    role: "ally",
    currentLocation: "旧城",
    knownInfo: ["legacy"],
  }];
  state.hooks = [{
    id: "legacy-hook",
    description: "旧伏笔",
    status: "planted",
    type: "mystery",
    startChapter: 1,
    lastAdvancedChapter: 1,
    expectedPayoff: "旧回收",
    payoffTiming: "near-term",
  }];
  state.secrets = [{
    id: "legacy-secret",
    text: "旧秘密",
    kind: "other",
    revealChapter: 9,
    status: "hidden",
    clues: [],
    createdAt: ts,
  }];
  state.summaries = [{
    chapter: 1,
    title: "旧摘要",
    characters: ["旧角色"],
    events: "旧事件",
  }];
  return state;
}

function codexEntries(): CodexEntry[] {
  return [
    {
      id: "codex:character:lin",
      kind: "character",
      name: "林",
      version: 1,
      aliases: ["小林"],
      tags: ["mc"],
      status: "active",
      links: [],
      source: "migrated",
      legacyKeys: ["characters/lin"],
      createdAt: ts,
      updatedAt: ts,
      data: {
        role: "protagonist",
        contrastDetail: "外冷内热",
        currentLocation: "城西",
        currentState: "警觉",
        knownInfo: ["A"],
        unknownInfo: ["B"],
      },
    },
    {
      id: "codex:hook:h1",
      kind: "hook",
      name: "断剑",
      version: 1,
      aliases: [],
      tags: [],
      status: "active",
      links: [],
      source: "migrated",
      legacyKeys: ["hooks/h1"],
      createdAt: ts,
      updatedAt: ts,
      data: {
        description: "断剑之谜",
        type: "mystery",
        startChapter: 2,
        expectedPayoff: "揭开断剑",
        payoffTiming: "mid-arc",
        hookStatus: "progressing",
        lastAdvancedChapter: 4,
        notes: "推进中",
      },
    },
    {
      id: "codex:secret:s1",
      kind: "secret",
      name: "凶手身份",
      version: 1,
      aliases: [],
      tags: [],
      status: "active",
      links: [],
      source: "migrated",
      legacyKeys: ["secrets/s1"],
      createdAt: ts,
      updatedAt: ts,
      data: {
        text: "管家",
        secretKind: "culprit",
        status: "hidden",
        revealChapter: 5,
        clues: [{ id: "c1", text: "线索", plantedChapter: 2 }],
      },
    },
  ];
}

describe("buildNarrativeReadModel", () => {
  it("projects Codex even when codexSeeded=false (stale RuntimeState loses)", () => {
    const state = stateWithLegacyTruth();
    expect(state.codexSeeded).toBe(false);

    const readModel = buildNarrativeReadModel({ state, codexEntries: codexEntries() });

    expect(readModel.characters.map((c) => c.id)).toEqual(["lin"]);
    expect(readModel.characters.map((c) => c.id)).not.toContain("legacy-char");
    expect(readModel.hooks.map((h) => h.id)).toEqual(["h1"]);
    expect(readModel.hooks.map((h) => h.id)).not.toContain("legacy-hook");
    expect(readModel.secrets.map((s) => s.id)).toEqual(["s1"]);
    expect(readModel.secrets.map((s) => s.id)).not.toContain("legacy-secret");
  });

  it("uses Codex projection for characters, hooks, and secrets", () => {
    const state = stateWithLegacyTruth();
    state.codexSeeded = true;

    const readModel = buildNarrativeReadModel({ state, codexEntries: codexEntries() });

    expect(readModel.characters.map((c) => c.id)).toEqual(["lin"]);
    expect(readModel.characters[0]).toMatchObject({
      name: "林",
      currentLocation: "城西",
      currentState: "警觉",
      knownInfo: ["A"],
    });
    expect(readModel.hooks.map((h) => h.id)).toEqual(["h1"]);
    expect(readModel.hooks[0]).toMatchObject({
      status: "progressing",
      lastAdvancedChapter: 4,
      notes: "推进中",
    });
    expect(readModel.secrets.map((s) => s.id)).toEqual(["s1"]);
    expect(readModel.secrets[0]).toMatchObject({ text: "管家", revealChapter: 5 });
  });

  it("requires codexEntries regardless of codexSeeded", () => {
    const seeded = stateWithLegacyTruth();
    seeded.codexSeeded = true;
    const unseeded = stateWithLegacyTruth();
    expect(unseeded.codexSeeded).toBe(false);

    // TypeScript requires the field; runtime callers that omit it must fail.
    expect(() =>
      buildNarrativeReadModel({ state: seeded } as never),
    ).toThrow();
    expect(() =>
      buildNarrativeReadModel({ state: unseeded } as never),
    ).toThrow();
  });

  it("keeps summaries from RuntimeState when outline is absent", () => {
    const state = stateWithLegacyTruth();

    const readModel = buildNarrativeReadModel({ state, codexEntries: codexEntries() });

    expect(readModel.summaries).toBe(state.summaries);
    expect(readModel.summaries[0]!.title).toBe("旧摘要");
  });

  it("matches projectCodexToRuntimeState projection output", () => {
    const state = stateWithLegacyTruth();
    const entries = codexEntries();

    const readModel = buildNarrativeReadModel({ state, codexEntries: entries });
    const projected = projectCodexToRuntimeState(entries, state);

    expect(readModel.characters).toEqual(projected.characters);
    expect(readModel.hooks).toEqual(projected.hooks);
    expect(readModel.secrets).toEqual(projected.secrets);
  });
});

describe("resolveChars / resolveHooks / resolveSecrets / resolveSummaries", () => {
  it("fails loud without readModel regardless of codexSeeded", () => {
    const seeded = stateWithLegacyTruth();
    seeded.codexSeeded = true;
    const unseeded = stateWithLegacyTruth();

    for (const state of [seeded, unseeded]) {
      expect(() => resolveChars(undefined, state)).toThrow(/resolveChars: readModel not provided/);
      expect(() => resolveHooks(undefined, state)).toThrow(/resolveHooks: readModel not provided/);
      expect(() => resolveSecrets(undefined, state)).toThrow(/resolveSecrets: readModel not provided/);
    }
  });

  it("resolveSummaries keeps RuntimeState fallback without readModel", () => {
    const state = stateWithLegacyTruth();
    expect(resolveSummaries(undefined, state)).toBe(state.summaries);
  });

  it("returns readModel slices when provided", () => {
    const state = stateWithLegacyTruth();
    const readModel = buildNarrativeReadModel({ state, codexEntries: codexEntries() });
    expect(resolveChars(readModel, state)).toBe(readModel.characters);
    expect(resolveHooks(readModel, state)).toBe(readModel.hooks);
    expect(resolveSecrets(readModel, state)).toBe(readModel.secrets);
    expect(resolveSummaries(readModel, state)).toBe(readModel.summaries);
  });
});
