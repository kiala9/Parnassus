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
    data: { role: "protagonist", contrastDetail: "外冷内热" },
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
    data: { role: "ally", contrastDetail: "沉稳" },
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
  it("uses runtime id from legacyKeys and merges runtime-dynamic fields", () => {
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
