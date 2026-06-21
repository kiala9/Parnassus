import { describe, it, expect } from "vitest";
import type { CodexEntry } from "@muses/writing-contracts";
import { projectCodexToRuntimeState } from "./project.js";

function charEntry(): CodexEntry {
  return {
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
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    data: { role: "protagonist", contrastDetail: "外冷内热", currentLocation: "城西", currentState: "警觉", knownInfo: ["A"], unknownInfo: ["B"] },
  };
}

function secondCharEntry(): CodexEntry {
  return {
    id: "codex:character:mo",
    kind: "character",
    name: "莫",
    version: 1,
    aliases: ["阿莫"],
    tags: ["ally"],
    status: "active",
    links: [],
    source: "migrated",
    legacyKeys: ["characters/mo"],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    data: { role: "ally", contrastDetail: "沉稳", knownInfo: [], unknownInfo: [] },
  };
}

function hookEntry(): CodexEntry {
  return {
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
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    data: { description: "断剑之谜", type: "mystery", startChapter: 2 },
  };
}

function secondHookEntry(): CodexEntry {
  return {
    id: "codex:hook:h2",
    kind: "hook",
    name: "旧印",
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "migrated",
    legacyKeys: ["hooks/h2"],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    data: {
      description: "旧印之谜",
      type: "mystery",
      startChapter: 4,
      expectedPayoff: "揭开旧案",
      payoffTiming: "slow-burn",
    },
  };
}

describe("projectCodexToRuntimeState", () => {
  it("uses runtime id from legacyKeys and projects Codex-owned dynamic fields", () => {
    const { characters } = projectCodexToRuntimeState([charEntry()], {
      characters: [
        {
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
        },
      ],
      hooks: [],
      secrets: [],
      cheatProgress: [],
    });
    expect(characters).toHaveLength(1);
    expect(characters[0].id).toBe("lin");
    expect(characters[0].currentLocation).toBe("城西");
    expect(characters[0].knownInfo).toEqual(["A"]);
  });

  it("applies bela-M6 hook defaults when no runtime row exists", () => {
    const { hooks } = projectCodexToRuntimeState([hookEntry()], {
      characters: [],
      hooks: [],
      secrets: [],
      cheatProgress: [],
    });
    expect(hooks[0].id).toBe("h1");
    expect(hooks[0].status).toBe("planted");
    expect(hooks[0].lastAdvancedChapter).toBe(2);
    expect(hooks[0].expectedPayoff).toBe("");
    expect(hooks[0].payoffTiming).toBe("near-term");
  });

  it("skips archived entries", () => {
    const archived = { ...charEntry(), status: "archived" as const };
    const { characters } = projectCodexToRuntimeState([archived], {
      characters: [],
      hooks: [],
      secrets: [],
      cheatProgress: [],
    });
    expect(characters).toHaveLength(0);
  });

  it("preserves legacy runtime ordering before appending codex-only entries deterministically", () => {
    const codexOnlyZed: CodexEntry = {
      ...charEntry(),
      id: "codex:character:zed",
      name: "曾",
      legacyKeys: [],
    };
    const codexOnlyAlpha: CodexEntry = {
      ...charEntry(),
      id: "codex:character:alpha",
      name: "安",
      legacyKeys: [],
    };

    const { characters, hooks } = projectCodexToRuntimeState(
      [
        secondHookEntry(),
        hookEntry(),
        codexOnlyZed,
        secondCharEntry(),
        codexOnlyAlpha,
        charEntry(),
      ],
      {
        characters: [
          {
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
          },
          {
            id: "mo",
            name: "莫",
            role: "ally",
            tags: ["ally"],
            aliases: ["阿莫"],
            contrastDetail: "沉稳",
            currentLocation: "城东",
            currentState: "待命",
            knownInfo: ["C"],
            unknownInfo: ["D"],
          },
        ],
        hooks: [
          {
            id: "h1",
            description: "断剑之谜",
            status: "progressing",
            type: "mystery",
            startChapter: 2,
            lastAdvancedChapter: 5,
            expectedPayoff: "认祖归宗",
            payoffTiming: "mid-arc",
            promoted: false,
            coreHook: false,
            dependsOn: [],
          },
          {
            id: "h2",
            description: "旧印之谜",
            status: "planted",
            type: "mystery",
            startChapter: 4,
            lastAdvancedChapter: 4,
            expectedPayoff: "揭开旧案",
            payoffTiming: "slow-burn",
            promoted: false,
            coreHook: false,
            dependsOn: [],
          },
        ],
        secrets: [],
      cheatProgress: [],
      },
    );

    expect(characters.map((c) => c.id)).toEqual([
      "lin",
      "mo",
      "codex:character:alpha",
      "codex:character:zed",
    ]);
    expect(hooks.map((h) => h.id)).toEqual(["h1", "h2"]);
  });
});


describe("projectCodexToRuntimeState P8-5 lossless projection", () => {
  const emptyRuntime = {
    characters: [],
    hooks: [],
    secrets: [],
    cheatProgress: [],
  };

  it("projects character dynamic fields from Codex data without runtime fallback", () => {
    const entry: CodexEntry = {
      ...charEntry(),
      data: {
        role: "protagonist",
        currentLocation: "城西",
        currentState: "警觉",
        knownInfo: ["A"],
        unknownInfo: ["B"],
      },
    };
    const { characters } = projectCodexToRuntimeState([entry], emptyRuntime);
    expect(characters[0]).toMatchObject({
      currentLocation: "城西",
      currentState: "警觉",
      knownInfo: ["A"],
      unknownInfo: ["B"],
    });
  });

  it("projects old character entries with safe defaults", () => {
    const entry: CodexEntry = {
      ...charEntry(),
      data: { role: "protagonist", knownInfo: [], unknownInfo: [] },
    };
    const { characters } = projectCodexToRuntimeState([entry], emptyRuntime);
    expect(characters[0].currentLocation).toBeUndefined();
    expect(characters[0].knownInfo).toEqual([]);
  });

  it("projects hook dynamic fields from Codex data without runtime fallback", () => {
    const entry: CodexEntry = {
      ...hookEntry(),
      data: {
        description: "h1",
        type: "mystery",
        startChapter: 1,
        hookStatus: "near_payoff",
        lastAdvancedChapter: 3,
        notes: "备注",
      },
    };
    const { hooks } = projectCodexToRuntimeState([entry], emptyRuntime);
    expect(hooks[0]).toMatchObject({
      status: "near_payoff",
      lastAdvancedChapter: 3,
      notes: "备注",
    });
  });

  it("projects old hook entries with safe defaults", () => {
    const { hooks } = projectCodexToRuntimeState([hookEntry()], emptyRuntime);
    expect(hooks[0].status).toBe("planted");
    expect(hooks[0].lastAdvancedChapter).toBe(2);
    expect(hooks[0].notes).toBeUndefined();
  });

  it("projects secrets from Codex data", () => {
    const entry: CodexEntry = {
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
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
      data: {
        text: "管家",
        secretKind: "culprit",
        status: "hidden",
        revealChapter: 5,
        clues: [{ id: "c1", text: "线索", plantedChapter: 2 }],
      },
    };
    const { secrets } = projectCodexToRuntimeState([entry], emptyRuntime);
    expect(secrets[0]).toEqual({
      id: "s1",
      text: "管家",
      kind: "culprit",
      revealChapter: 5,
      status: "hidden",
      clues: [{ id: "c1", text: "线索", plantedChapter: 2 }],
      createdAt: "2026-01-01T00:00:00.000Z",
    });
  });

  it("falls back to matching runtime source for old secret entries missing revealChapter", () => {
    const entry: CodexEntry = {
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
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
      data: { text: "管家", secretKind: "culprit", status: "hidden", clues: [] },
    };
    const { secrets } = projectCodexToRuntimeState([entry], {
      ...emptyRuntime,
      secrets: [{ id: "s1", text: "old", kind: "culprit", revealChapter: 5, status: "hidden", clues: [], createdAt: "old" }],
    });
    expect(secrets[0].revealChapter).toBe(5);
  });

  it("throws for old secret entries missing revealChapter without runtime source", () => {
    const entry: CodexEntry = {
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
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
      data: { text: "管家", secretKind: "culprit", status: "hidden", clues: [] },
    };
    expect(() => projectCodexToRuntimeState([entry], emptyRuntime)).toThrow(/revealChapter/);
  });

  it("skips archived secret entries", () => {
    const entry: CodexEntry = {
      id: "codex:secret:s1",
      kind: "secret",
      name: "凶手身份",
      version: 1,
      aliases: [],
      tags: [],
      status: "archived",
      links: [],
      source: "migrated",
      legacyKeys: ["secrets/s1"],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
      data: { text: "管家", secretKind: "culprit", status: "hidden", revealChapter: 5, clues: [] },
    };
    const { secrets } = projectCodexToRuntimeState([entry], emptyRuntime);
    expect(secrets).toEqual([]);
  });

  it("orders secrets by runtime order before appending codex-native entries", () => {
    const makeSecret = (id: string, legacyKeys: string[]): CodexEntry => ({
      id: `codex:secret:${id}`,
      kind: "secret",
      name: id,
      version: 1,
      aliases: [],
      tags: [],
      status: "active",
      links: [],
      source: "migrated",
      legacyKeys,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
      data: { text: id, secretKind: "other", status: "hidden", revealChapter: 5, clues: [] },
    });
    const { secrets } = projectCodexToRuntimeState([
      makeSecret("codex-native-z", []),
      makeSecret("s2", ["secrets/s2"]),
      makeSecret("codex-native-a", []),
      makeSecret("s1", ["secrets/s1"]),
    ], {
      ...emptyRuntime,
      secrets: [
        { id: "s1", text: "s1", kind: "other", revealChapter: 5, status: "hidden", clues: [], createdAt: "old" },
        { id: "s2", text: "s2", kind: "other", revealChapter: 5, status: "hidden", clues: [], createdAt: "old" },
      ],
    });
    expect(secrets.map((s) => s.id)).toEqual(["s1", "s2", "codex:secret:codex-native-a", "codex:secret:codex-native-z"]);
  });
});
