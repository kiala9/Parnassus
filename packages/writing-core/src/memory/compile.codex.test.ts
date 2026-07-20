import { describe, it, expect } from "vitest";
import { emptyRuntimeState } from "@muses/writing-contracts";
import type { CodexEntry } from "@muses/writing-contracts";
import { compileContext } from "./compile.js";
import { readModelFromState } from "../../test-support/read-model-from-state.js";

function entry(kind: CodexEntry["kind"], id: string, data: unknown, reveal?: number): CodexEntry {
  return {
    id,
    kind,
    name: id,
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    legacyKeys: [],
    createdAt: "t",
    updatedAt: "t",
    ...(reveal != null ? { revealChapter: reveal } : {}),
    data,
  } as CodexEntry;
}

const planStub = (chapter: number) => ({ frontmatter: { chapter, threadRefs: [] }, body: "" });
const emptyRm = () => readModelFromState(emptyRuntimeState());

describe("buildCodexLayer (compileContext)", () => {
  it("keeps StoryFrame and revealed Codex world_rule while excluding legacy bookRules", () => {
    const codex: CodexEntry[] = [
      entry("world_rule", "codex:world_rule:r1", {
        ruleType: "general",
        scope: "universal",
        constraints: ["X"],
      }),
      entry("character", "codex:character:spoiler", { role: "antagonist" }, 99),
    ];
    const state = {
      ...emptyRuntimeState(),
      bookBible: {
        storyFrame: "少年逆袭",
        volumeMap: "",
        roles: "",
        bookRules: "LEGACY_RULE_MUST_NOT_REACH_WRITER",
        rawPendingHooks: "",
      },
    };
    const compiled = compileContext({
      state,
      plan: planStub(5),
      atChapter: 5,
      codex,
      codexSelectIds: [],
      readModel: readModelFromState(state),
    });
    const ids = compiled.longTerm.map((i) => i.sourceId);
    expect(ids).toContain("bible/storyFrame");
    expect(ids).toContain("codex/world_rule/codex:world_rule:r1");
    expect(ids).not.toContain("bible/bookRules");
    expect(ids.some((id) => id.includes("spoiler"))).toBe(false);
    expect(JSON.stringify(compiled)).not.toContain("LEGACY_RULE_MUST_NOT_REACH_WRITER");
  });

  it("includes a selected character entry", () => {
    const codex: CodexEntry[] = [
      entry("character", "codex:character:lin", { role: "protagonist" }),
    ];
    const compiled = compileContext({
      state: emptyRuntimeState(),
      plan: planStub(5),
      atChapter: 5,
      codex,
      codexSelectIds: ["codex:character:lin"],
      readModel: emptyRm(),
    });
    expect(compiled.longTerm.some((i) => i.sourceId === "codex/character/codex:character:lin")).toBe(true);
  });

  it("emits no codex items when codex is absent (zero-regression)", () => {
    const compiled = compileContext({
      state: emptyRuntimeState(),
      plan: planStub(5),
      atChapter: 5,
      readModel: emptyRm(),
    });
    expect(compiled.longTerm.some((i) => i.sourceKind === "codex")).toBe(false);
  });
});
