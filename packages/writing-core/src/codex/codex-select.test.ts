import { describe, it, expect } from "vitest";
import { isCodexRevealed, resolveCodexEntryIds } from "./codex-select.js";

describe("isCodexRevealed", () => {
  it("hides entries whose revealChapter is in the future", () => {
    expect(isCodexRevealed({ revealChapter: 10 }, 5)).toBe(false);
    expect(isCodexRevealed({ revealChapter: 10 }, 10)).toBe(true);
  });

  it("respects visibilityRange bounds", () => {
    expect(isCodexRevealed({ visibilityRange: [3, 8] }, 2)).toBe(false);
    expect(isCodexRevealed({ visibilityRange: [3, 8] }, 5)).toBe(true);
    expect(isCodexRevealed({ visibilityRange: [3, 8] }, 9)).toBe(false);
  });

  it("defaults to revealed when neither is set", () => {
    expect(isCodexRevealed({}, 1)).toBe(true);
  });
});

describe("resolveCodexEntryIds (bela-M7)", () => {
  it("resolves beat link ids via codexLinks and merges usedContext entry ids", () => {
    const ids = resolveCodexEntryIds({
      usedContext: { codexEntryIds: ["codex:world_rule:r1"] },
      beats: [{ codexLinkIds: ["lnk1"] }, { codexLinkIds: ["lnk2", "lnkMissing"] }],
      codexLinks: {
        lnk1: { entryId: "codex:character:lin" },
        lnk2: { entryId: "codex:character:lin" },
      },
    });
    expect([...ids].sort()).toEqual(["codex:character:lin", "codex:world_rule:r1"]);
  });

  it("is empty when nothing is linked", () => {
    expect(resolveCodexEntryIds({})).toEqual([]);
  });
});
