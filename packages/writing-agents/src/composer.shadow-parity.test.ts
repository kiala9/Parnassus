import { describe, expect, it } from "vitest";
import {
  buildNarrativeReadModel,
  compileLegacyShadowHashChainV0,
  sha256CanonicalJson,
  EventBus,
  type AgentContext,
  type AgentRuntime,
  type JsonValue,
} from "@muses/writing-core";
import {
  CodexEntrySchema,
  emptyRuntimeState,
  type CodexEntry,
} from "@muses/writing-contracts";
import { ComposerAgent, type ComposerInput } from "./composer.js";
import type { PlannerOutput } from "./planner.js";

/**
 * The SHADOW harness re-implements the deterministic part of ComposerAgent so
 * a dual run can hash the legacy side without invoking the agent. That claim is
 * only worth anything if it is measured, so this test compares the harness's
 * component hashes against the ones a real ComposerAgent produces.
 */
const CHAPTER = 4;

function characterEntry(id: string, name: string): CodexEntry {
  return CodexEntrySchema.parse({
    id,
    kind: "character",
    name,
    version: 1,
    aliases: [],
    tags: [],
    status: "active",
    links: [],
    source: "manual",
    legacyKeys: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    data: {
      role: "ally",
      currentState: `${name} 正在城门等待`,
      knownInfo: [],
      unknownInfo: [],
      behavioralConstraints: [],
    },
  });
}

function plan(): PlannerOutput {
  return {
    frontmatter: {
      chapter: CHAPTER,
      goal: "推进主线",
      isGoldenOpening: false,
      threadRefs: ["thread-main"],
      wordBudget: 3_000,
    },
    body: "明昭在城门口等待，阿九尾随其后。",
  };
}

function context(): AgentContext {
  return {
    runtime: ({
      async execute() { throw new Error("Composer must not call runtime"); },
      async stream() { throw new Error("Composer must not stream runtime"); },
    } as AgentRuntime),
    bus: new EventBus(),
    bookId: "shadow-parity-book",
    chapter: CHAPTER,
    stage: "composing",
    route: { matched: true, provider: "mock", model: "mock-model", temperature: 0.5 },
  };
}

function composerInput(
  codex: readonly CodexEntry[],
  overrides: Partial<ComposerInput> = {},
): ComposerInput {
  const state = emptyRuntimeState();
  return {
    plan: plan(),
    runtimeState: state,
    codex,
    readModel: buildNarrativeReadModel({ state, codexEntries: codex }),
    totalContextBudgetTokens: 6_000,
    ...overrides,
  };
}

function shadowChainFor(input: ComposerInput) {
  return compileLegacyShadowHashChainV0({
    state: input.runtimeState,
    plan: {
      frontmatter: {
        chapter: input.plan.frontmatter.chapter,
        goal: input.plan.frontmatter.goal,
        threadRefs: input.plan.frontmatter.threadRefs,
      },
      body: input.plan.body,
    },
    atChapter: CHAPTER,
    codex: input.codex ?? [],
    readModel: input.readModel!,
    ...(input.outlineCodexEntryIds === undefined
      ? {}
      : { outlineCodexEntryIds: input.outlineCodexEntryIds }),
    ...(input.codexSelectIds === undefined ? {} : { codexSelectIds: input.codexSelectIds }),
    ...(input.totalContextBudgetTokens === undefined
      ? {}
      : { totalContextBudgetTokens: input.totalContextBudgetTokens }),
  });
}

const hash = (value: unknown) => sha256CanonicalJson(value as JsonValue);

describe("shadow harness legacy chain matches ComposerAgent", () => {
  it.each([
    ["no codex", () => composerInput([])],
    ["optional codex enrichment", () => {
      const optional = characterEntry("codex:character:optional", "阿九");
      return composerInput([optional], { codexSelectIds: [optional.id] });
    }],
    ["required codex lane", () => {
      const required = characterEntry("codex:character:required", "明昭");
      return composerInput([required], { outlineCodexEntryIds: [required.id] });
    }],
    ["required plus optional", () => {
      const required = characterEntry("codex:character:required", "明昭");
      const optional = characterEntry("codex:character:optional", "阿九");
      return composerInput([required, optional], {
        outlineCodexEntryIds: [required.id],
        codexSelectIds: [optional.id],
      });
    }],
  ])("produces ComposerAgent-identical component hashes: %s", async (_label, build) => {
    const input = build();
    const composed = await new ComposerAgent().invoke(input, context());
    const chain = shadowChainFor(input);
    if (chain.status !== "COMPILED") throw new Error("expected a compiled legacy chain");

    expect(chain.componentHashes.compiledHash).toBe(hash(composed.compiled));
    expect(chain.componentHashes.writerCodexContextHash).toBe(hash(composed.writerCodexContext));
    expect(chain.componentHashes.phase1RequiredProjectionSetHash)
      .toBe(composed.phase1RequiredContext?.requiredProjectionSetHash);
    expect(chain.blocked).toBe(false);
  });

  it("blocks where ComposerAgent throws, on the same unresolved required ref", async () => {
    const input = composerInput([], { outlineCodexEntryIds: ["codex:character:missing"] });
    await expect(new ComposerAgent().invoke(input, context())).rejects.toThrow();

    const chain = shadowChainFor(input);
    if (chain.status !== "COMPILED") throw new Error("expected a compiled legacy chain");
    // The harness records the blocker instead of throwing: a SHADOW dual run
    // must survive a blocked legacy side and report it.
    expect(chain.blocked).toBe(true);
    expect(chain.blockerCodes).toContain("UNRESOLVED_REF");
  });
});
