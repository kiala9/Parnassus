import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ChapterExecutionContext, ChapterTag, NarrativeFunction } from "@muses/writing-contracts";

import {
  deriveLegacyChapterTagFromExecutionContext,
  deriveLegacyChapterTagFromRouteSignals,
  resolveDisplayChapterTag,
} from "./legacy-tag-adapter.js";

function revision(value: string) {
  return { authority: "test", revision: value };
}

function executionContext(
  overrides: Partial<ChapterExecutionContext> = {},
): ChapterExecutionContext {
  return {
    executionContextId: "exec-1",
    chapterId: "chapter-1",
    chapterNumber: 5,
    compilationKeyHash: "hash-compilation",
    protocolFence: {
      contextContractVersion: "m1-v0",
      routingPolicyVersion: "route-v0",
      validationPolicyVersion: "validation-v0",
      persistenceProtocolVersion: "persistence-v0",
    },
    narrativeFunctions: [],
    riskFlags: [],
    codexUseProfiles: [],
    hasRequiredBeats: false,
    hasDisclosureOperations: false,
    hasExpectedStateDeltas: false,
    planningRoutePlan: {
      stage: "PLANNING",
      ruleSetVersion: "route-v0",
      decisions: [],
    },
    postPlanRoutePlan: {
      stage: "POST_PLAN",
      ruleSetVersion: "route-v0",
      decisions: [],
    },
    ...overrides,
  };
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

  it("prefers opening when an opening contract ref is present", () => {
    expect(
      deriveLegacyChapterTagFromRouteSignals({
        narrativeFunctions: ["REVERSAL"],
        openingContractRef: revision("opening-1"),
      }),
    ).toBe("opening");
  });

  it("prefers opening for golden-opening display hints", () => {
    expect(
      deriveLegacyChapterTagFromRouteSignals({
        narrativeFunctions: ["REVERSAL"],
        isGoldenOpening: true,
      }),
    ).toBe("opening");
  });

  it("treats openingContractId as an opening-contract signal", () => {
    expect(
      deriveLegacyChapterTagFromRouteSignals({
        narrativeFunctions: ["SETUP"],
        openingContractId: "opening-contract-1",
      }),
    ).toBe("opening");
  });
});

describe("deriveLegacyChapterTagFromExecutionContext", () => {
  it("derives from typed execution-context predicates", () => {
    expect(
      deriveLegacyChapterTagFromExecutionContext(
        executionContext({
          narrativeFunctions: ["REVERSAL"],
          openingContractRef: revision("opening-1"),
        }),
      ),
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
  const routingDir = fileURLToPath(new URL(".", import.meta.url));
  const decisionModules = readdirSync(routingDir)
    .filter((name) => name.endsWith(".ts") && name !== "legacy-tag-adapter.ts" && !name.endsWith(".test.ts"));

  it.each(decisionModules)("routing/%s does not import the display adapter", (fileName) => {
    const source = readFileSync(join(routingDir, fileName), "utf8");
    expect(source).not.toMatch(/legacy-tag-adapter/);
  });

  it("pipeline route-authority code does not import the display adapter", () => {
    const source = readFileSync(
      new URL("../pipeline/agent-dispatcher.ts", import.meta.url),
      "utf8",
    );
    expect(source).not.toMatch(/legacy-tag-adapter/);
  });
});
