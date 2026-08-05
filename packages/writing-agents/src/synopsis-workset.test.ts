import { describe, expect, it } from "vitest";
import { ArchitectCodexEntriesSchema } from "@muses/writing-contracts";
import {
  openingContractParams,
  storyFrameDocV2,
  volumeMapParams,
} from "./architect.tool-fixtures.js";
import {
  SynopsisWorksetPreflightError,
  compileSynopsisWorkset,
  preflightSynopsisWorkset,
  type SynopsisWorksetSourceInput,
} from "./synopsis-workset.js";

function sourceInput(
  overrides: Partial<SynopsisWorksetSourceInput> = {},
): SynopsisWorksetSourceInput {
  return {
    bookTitle: "雪尽处",
    titleRationale: "大雪融尽前，主角必须找回被掩埋的真相。",
    currentSynopsis: "旧简介基线",
    instruction: "Must：突出追杀；Avoid：不要剧透真凶。",
    storyFrameDocument: storyFrameDocV2,
    openingContract: openingContractParams,
    openingVolume: volumeMapParams.volumes[0]!,
    codexEntries: ArchitectCodexEntriesSchema.parse([
      {
        id: "codex:character:shen",
        kind: "character",
        name: "沈砚",
        description: "旧案唯一幸存者",
        data: {
          role: "protagonist",
          motivation: { surface: "查案", hidden: "HIDDEN_MOTIVE" },
          weaknesses: ["不信任同伴"],
          behavioralConstraints: [],
          knownInfo: ["公开线索"],
          unknownInfo: ["UNKNOWN_INFORMATION"],
        },
      },
      {
        id: "codex:cheat:casebook",
        kind: "cheat",
        name: "旧案簿",
        description: "能显出矛盾证词",
        data: {
          cheatType: "acquired",
          maxLevel: 3,
          abilities: ["显出残缺墨迹"],
          usageConstraints: ["不能直接指出凶手"],
          sideEffects: ["失去一段记忆"],
        },
      },
    ]),
    pendingHooks: [{
      id: "H001",
      description: "名单提前写有沈砚的名字",
      type: "mystery",
      status: "planted",
      startChapter: 1,
      lastAdvancedChapter: 1,
      expectedPayoff: "揭示名单为何预知下一名死者",
      payoffTiming: "near-term",
      coreHook: true,
      notes: "",
    }],
    revisionRefs: {
      book: "book:book-1",
      draft: "draft:7:revision:3",
      synopsis: "synopsis-version:2",
      instruction: "instruction:sha256:abc",
    },
    ...overrides,
  };
}

describe("compileSynopsisWorkset", () => {
  it("is deterministic, immutable, and uses canonical serialization", () => {
    const first = compileSynopsisWorkset(sourceInput());
    const reorderedStoryFrame = {
      schemaVersion: 2 as const,
      cards: storyFrameDocV2.cards.map((card) =>
        Object.fromEntries(Object.entries(card).reverse()),
      ),
    } as SynopsisWorksetSourceInput["storyFrameDocument"];
    const second = compileSynopsisWorkset(sourceInput({
      storyFrameDocument: reorderedStoryFrame,
      revisionRefs: {
        instruction: "instruction:sha256:abc",
        synopsis: "synopsis-version:2",
        draft: "draft:7:revision:3",
        book: "book:book-1",
      },
    }));

    expect(second).toEqual(first);
    expect(first.worksetDigest).toMatch(/^sha256:[a-f0-9]{16}$/);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.items)).toBe(true);
    expect(Object.isFrozen(first.items[0])).toBe(true);
  });

  it("uses a fixed source order and sorted source revision refs", () => {
    const workset = compileSynopsisWorkset(sourceInput());
    expect(workset.sourceRevisionRefs).toEqual([
      "book:book-1",
      "draft:7:revision:3",
      "instruction:sha256:abc",
      "synopsis-version:2",
    ]);
    expect(workset.items.map((item) => item.source)).toEqual([
      "book-metadata",
      "book-metadata",
      "opening-contract",
      "opening-contract",
      "opening-contract",
      "opening-contract",
      "story-frame",
      "story-frame",
      "story-frame",
      "opening-volume",
      "codex",
      "codex",
      "pending-hooks",
      "synopsis",
      "instruction",
    ]);
  });

  it("normalizes equivalent Unicode, line endings, and formatting characters", () => {
    const decomposed = compileSynopsisWorkset(sourceInput({
      titleRationale: "Cafe\u0301\r\n\u200B真相",
    }));
    const composed = compileSynopsisWorkset(sourceInput({
      titleRationale: "Café 真相",
    }));
    expect(decomposed.worksetDigest).toBe(composed.worksetDigest);
    expect(decomposed.items[1]!.text).toBe("Café 真相");
  });

  it("filters secrets, hidden fields, remote/archived entries, and unreferenced private Codex", () => {
    const entries = ArchitectCodexEntriesSchema.parse([
      ...sourceInput().codexEntries,
      {
        id: "codex:secret:culprit",
        kind: "secret",
        name: "真凶",
        data: {
          text: "SECRET_PAYOFF",
          secretKind: "culprit",
          status: "hidden",
          clues: [],
          authorApproved: false,
        },
      },
      {
        id: "codex:world:unreferenced",
        kind: "world_rule",
        name: "远端规则",
        data: { ruleType: "general", scope: "universal", constraints: [] },
      },
      {
        id: "codex:cheat:remote",
        kind: "cheat",
        name: "后期能力",
        revealChapter: 99,
        data: {
          cheatType: "innate",
          maxLevel: 1,
          abilities: ["REMOTE_POWER"],
          usageConstraints: [],
        },
      },
      {
        id: "codex:cheat:archived",
        kind: "cheat",
        name: "废弃能力",
        status: "archived",
        data: {
          cheatType: "innate",
          maxLevel: 1,
          abilities: ["ARCHIVED_POWER"],
          usageConstraints: [],
        },
      },
    ]);
    const workset = compileSynopsisWorkset(sourceInput({ codexEntries: entries }));
    const publicText = workset.items.map((item) => item.text).join("\n");
    expect(publicText).toContain("显出残缺墨迹");
    expect(publicText).not.toContain("SECRET_PAYOFF");
    expect(publicText).not.toContain("HIDDEN_MOTIVE");
    expect(publicText).not.toContain("UNKNOWN_INFORMATION");
    expect(publicText).not.toContain("REMOTE_POWER");
    expect(publicText).not.toContain("ARCHIVED_POWER");
    expect(publicText).not.toContain("远端规则");
  });

  it("maps the four mandatory opening promises to explicit legal bases", () => {
    const promiseItems = compileSynopsisWorkset(sourceInput()).items.filter(
      (item) => item.kind === "opening-promise",
    );
    expect(promiseItems.map((item) => item.coverageBases)).toEqual([
      ["titleExplanation"],
      ["crisis"],
      ["cheatMechanism"],
      ["hook"],
    ]);
  });

  it("exposes only the public claim and kind from opening promises", () => {
    const openingContract = {
      ...openingContractParams,
      promises: openingContractParams.promises.map((promise, index) =>
        index === 0
          ? {
              ...promise,
              architectureRefs: ["INTERNAL_ARCH_REF_SECRET"],
              proofCriteria: ["INTERNAL_PROOF_SECRET"],
            }
          : promise,
      ),
    };
    const workset = compileSynopsisWorkset(sourceInput({ openingContract }));
    const promiseText = workset.items
      .filter((item) => item.kind === "opening-promise")
      .map((item) => item.text)
      .join("\n");

    expect(promiseText).toContain("claim");
    expect(promiseText).toContain("kind");
    expect(promiseText).not.toContain("architectureRefs");
    expect(promiseText).not.toContain("proofCriteria");
    expect(promiseText).not.toContain("dueByChapter");
    expect(promiseText).not.toContain("targetStatus");
    expect(promiseText).not.toContain("INTERNAL_ARCH_REF_SECRET");
    expect(promiseText).not.toContain("INTERNAL_PROOF_SECRET");
  });

  it("matches Codex architecture refs exactly without prefix collisions", () => {
    const entries = ArchitectCodexEntriesSchema.parse([
      {
        id: "codex:world:x",
        kind: "world_rule",
        name: "不应泄露的短 ID 规则",
        data: { ruleType: "general", scope: "regional", constraints: ["SHORT_SECRET"] },
      },
      {
        id: "codex:world:x-extra",
        kind: "world_rule",
        name: "公开长 ID 规则",
        data: { ruleType: "general", scope: "regional", constraints: ["LONG_PUBLIC"] },
      },
    ]);
    const openingContract = {
      ...openingContractParams,
      promises: openingContractParams.promises.map((promise, index) =>
        index === 0
          ? { ...promise, architectureRefs: ["codex:world:x-extra"] }
          : promise,
      ),
    };

    const publicText = compileSynopsisWorkset(sourceInput({
      codexEntries: entries,
      openingContract,
    })).items.map((item) => item.text).join("\n");

    expect(publicText).toContain("LONG_PUBLIC");
    expect(publicText).not.toContain("SHORT_SECRET");
  });

  it("withholds a promise basis when any architecture ref cannot be resolved", () => {
    const openingContract = {
      ...openingContractParams,
      promises: openingContractParams.promises.map((promise) =>
        promise.kind === "title-explanation"
          ? { ...promise, architectureRefs: ["story_frame.cards.missing.theme"] }
          : promise,
      ),
    };
    const workset = compileSynopsisWorkset(sourceInput({
      titleRationale: undefined,
      openingContract,
    }));

    expect(workset.items.find((item) =>
      item.kind === "opening-promise" && item.label.includes("title-explanation")
    )?.coverageBases).toEqual([]);
    expect(() => preflightSynopsisWorkset(workset)).toThrow(
      expect.objectContaining({ missingBases: ["titleExplanation"] }),
    );
  });
});

describe("preflightSynopsisWorkset", () => {
  it("accepts a Workset with all four legal bases", () => {
    expect(() => preflightSynopsisWorkset(
      compileSynopsisWorkset(sourceInput()),
    )).not.toThrow();
  });

  it("throws a typed actionable error naming every missing basis", () => {
    const workset = compileSynopsisWorkset(sourceInput({
      openingContract: undefined,
      codexEntries: ArchitectCodexEntriesSchema.parse([]),
    }));
    expect(() => preflightSynopsisWorkset(workset)).toThrow(
      SynopsisWorksetPreflightError,
    );
    try {
      preflightSynopsisWorkset(workset);
    } catch (error) {
      expect(error).toMatchObject({
        code: "SYNOPSIS_WORKSET_MISSING_BASES",
        missingBases: ["cheatMechanism"],
      });
      expect(String(error)).toContain("cheatMechanism");
    }
  });

  it("does not treat a bare book title as title-explanation support", () => {
    const openingContract = {
      ...openingContractParams,
      promises: openingContractParams.promises.filter(
        (promise) => promise.kind !== "title-explanation",
      ),
    };
    const workset = compileSynopsisWorkset(sourceInput({
      titleRationale: undefined,
      openingContract,
    }));

    expect(workset.items.find((item) => item.kind === "book-title")?.coverageBases)
      .toEqual([]);
    expect(() => preflightSynopsisWorkset(workset)).toThrow(
      expect.objectContaining({ missingBases: ["titleExplanation"] }),
    );
  });
});
