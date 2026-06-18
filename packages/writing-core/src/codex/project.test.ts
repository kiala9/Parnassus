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
});
