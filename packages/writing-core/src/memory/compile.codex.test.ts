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
  it("includes revealed world_rule globally and reveal-gates future entries", () => {
    const codex: CodexEntry[] = [
      entry("world_rule", "codex:world_rule:r1", {
        ruleType: "general",
        scope: "universal",
        constraints: ["X"],
      }),
      entry("character", "codex:character:spoiler", { role: "antagonist" }, 99),
    ];
    const compiled = compileContext({
      state: emptyRuntimeState(),
      plan: planStub(5),
      atChapter: 5,
      codex,
      codexSelectIds: [],
      readModel: emptyRm(),
    });
    const codexItems = compiled.longTerm.filter((i) => i.sourceKind === "codex");
    expect(codexItems.map((i) => i.sourceId)).toContain("codex/world_rule/codex:world_rule:r1");
    expect(codexItems.some((i) => i.sourceId.includes("spoiler"))).toBe(false);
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
