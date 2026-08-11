import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ChapterTag, NarrativeFunction } from "@muses/writing-contracts";

import {
  deriveLegacyChapterTagFromRouteSignals,
  LEGACY_GOLDEN_OPENING_MAX_CHAPTER,
  resolveDisplayChapterTag,
} from "./legacy-tag-adapter.js";

function revision(value: string) {
  return { authority: "test", revision: value };
}

describe("deriveLegacyChapterTagFromRouteSignals", () => {
  it.each<[readonly NarrativeFunction[], ChapterTag | undefined]>([
    [["HOOK"], "buildup"],
    [["SETUP"], "buildup"],
    [["HOOK", "SETUP"], "buildup"],
    [["ESCALATION"], "buildup"],
    [["REVERSAL"], "climax"],
    [["ESCALATION", "PAYOFF"], "climax"],
    [["REVEAL", "PAYOFF"], "climax"],
    [["PAYOFF"], "aftermath"],
    [["RECOVERY"], "aftermath"],
    [["TRANSITION"], "transit"],
    [["TRANSITION", "SETUP"], "buildup"],
    [[], undefined],
  ])("maps %j to %s", (narrativeFunctions, expected) => {
    expect(
      deriveLegacyChapterTagFromRouteSignals({ narrativeFunctions }),
    ).toBe(expected);
  });

  it("derives opening on golden-opening chapters with an opening contract ref", () => {
    expect(
      deriveLegacyChapterTagFromRouteSignals({
        chapterNumber: 2,
        narrativeFunctions: ["REVERSAL"],
        openingContractRef: revision("opening-1"),
      }),
    ).toBe("opening");
  });

  it("derives opening for isGoldenOpening only on early chapters", () => {
    expect(
      deriveLegacyChapterTagFromRouteSignals({
        chapterNumber: 2,
        narrativeFunctions: ["REVERSAL"],
        isGoldenOpening: true,
      }),
    ).toBe("opening");
  });

  it("does not derive opening from isGoldenOpening on late chapters", () => {
    expect(
      deriveLegacyChapterTagFromRouteSignals({
        chapterNumber: 50,
        narrativeFunctions: ["REVERSAL"],
        isGoldenOpening: true,
      }),
    ).toBe("climax");
  });

  it("derives climax on late chapters even when an opening contract ref exists", () => {
    expect(
      deriveLegacyChapterTagFromRouteSignals({
        chapterNumber: 50,
        narrativeFunctions: ["REVERSAL"],
        openingContractRef: revision("opening-1"),
      }),
    ).toBe("climax");
  });

  it("ignores openingContractId without a golden-opening chapter number", () => {
    expect(
      deriveLegacyChapterTagFromRouteSignals({
        chapterNumber: 50,
        narrativeFunctions: ["SETUP"],
        openingContractId: "opening-contract-1",
      }),
    ).toBe("buildup");
  });

  it("treats openingContractId as an opening signal only on early chapters", () => {
    expect(
      deriveLegacyChapterTagFromRouteSignals({
        chapterNumber: LEGACY_GOLDEN_OPENING_MAX_CHAPTER,
        narrativeFunctions: ["SETUP"],
        openingContractId: "opening-contract-1",
      }),
    ).toBe("opening");
  });
});

describe("resolveDisplayChapterTag", () => {
  it("prefers adapter-derived tags over stored legacy metadata", () => {
    expect(
      resolveDisplayChapterTag({
        narrativeFunctions: ["REVERSAL"],
        storedLegacyTag: "buildup",
      }),
    ).toBe("climax");
  });

  it("falls back to stored legacy metadata for old archives", () => {
    expect(
      resolveDisplayChapterTag({
        storedLegacyTag: "buildup",
      }),
    ).toBe("buildup");
  });

  it("returns undefined when no typed or stored tag exists", () => {
    expect(resolveDisplayChapterTag({})).toBeUndefined();
  });
});

describe("legacy tag adapter import guard", () => {
  const srcRoot = fileURLToPath(new URL("..", import.meta.url));

  function listContextModules(): string[] {
    const contextDir = join(srcRoot, "context");
    const files: string[] = [];
    for (const name of readdirSync(contextDir)) {
      if (!name.endsWith(".ts") || name.endsWith(".test.ts")) continue;
      files.push(join("context", name));
    }
    return files;
  }

  const decisionModules = [
    ...readdirSync(fileURLToPath(new URL(".", import.meta.url)))
      .filter((name) => name.endsWith(".ts") && name !== "legacy-tag-adapter.ts" && !name.endsWith(".test.ts"))
      .map((name) => join("routing", name)),
    join("pipeline", "pipeline.ts"),
    join("pipeline", "agent-dispatcher.ts"),
    ...listContextModules(),
  ];

  it.each(decisionModules)("%s does not import the display adapter", (relativePath) => {
    const source = readFileSync(join(srcRoot, relativePath), "utf8");
    expect(source).not.toMatch(/legacy-tag-adapter/);
  });
});
