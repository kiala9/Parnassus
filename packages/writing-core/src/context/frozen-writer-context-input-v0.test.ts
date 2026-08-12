import { describe, expect, it, vi } from "vitest";
import type { ResolvedRoute } from "@muses/writing-contracts";
import { canonicalJsonStringify, sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import {
  buildFrozenWriterContextMaterializationInputV0,
  type FrozenWriterContextInputSourcesV0,
  type FrozenWriterContextRouteAuthorityV0,
} from "./frozen-writer-context-input-v0.js";
import { buildShadowUnacceptedChapterSpecProjectionV0 } from "./shadow-unaccepted-chapter-spec-v0.js";
import { shadowHarnessScalarAcceptedFixtureV0 } from "./shadow-harness-fixtures-v0.js";

const route = (model: string): ResolvedRoute => ({
  matched: false,
  provider: "mock",
  model,
  temperature: 0,
});

function routeAuthority(): FrozenWriterContextRouteAuthorityV0 {
  const routes = {
    planner: route("planner-model"),
    writer: route("writer-model"),
    reviser: route("reviser-model"),
    auditor: route("auditor-model"),
  };
  return {
    routingPolicyVersion: sha256CanonicalJson(routes as unknown as JsonValue),
    routes,
  };
}

function emptyProjectionSources(
  overrides: Partial<FrozenWriterContextInputSourcesV0> = {},
): FrozenWriterContextInputSourcesV0 {
  return {
    bookId: "frozen-builder-book",
    chapterSpec: buildShadowUnacceptedChapterSpecProjectionV0({
      bookId: "frozen-builder-book",
      chapterNumber: 7,
      objective: "Open on the debt collectors at the gate",
      plannerFingerprint: sha256CanonicalJson({ planner: "turn-1" } as unknown as JsonValue),
    }),
    routeAuthority: routeAuthority(),
    resolveCodexEntry: () => undefined,
    readReaderDisclosureState: () => ({ state: "ABSENT" }),
    ...overrides,
  };
}

describe("buildFrozenWriterContextMaterializationInputV0", () => {
  it("builds a frozen input with no persistence and no acceptance authority", () => {
    const resolveCodexEntry = vi.fn(() => undefined);
    const readReaderDisclosureState = vi.fn(() => ({ state: "ABSENT" as const }));
    const frozen = buildFrozenWriterContextMaterializationInputV0(
      emptyProjectionSources({ resolveCodexEntry, readReaderDisclosureState }),
    );

    // An empty-universe ChapterSpec binds no Codex and pins no reader state,
    // so neither injected seam is even consulted.
    expect(resolveCodexEntry).not.toHaveBeenCalled();
    expect(readReaderDisclosureState).not.toHaveBeenCalled();
    expect(frozen.compileInput.chapterSpec.revision.authority)
      .toBe("shadow-unaccepted-projection-v0");
    expect(frozen.runProtocolFence.contextContractVersion).toBe("writer-context-v0");
    expect(frozen.validators.length).toBeGreaterThan(0);
  });

  it("is deterministic for identical sources", () => {
    const first = buildFrozenWriterContextMaterializationInputV0(emptyProjectionSources());
    const second = buildFrozenWriterContextMaterializationInputV0(emptyProjectionSources());
    expect(canonicalJsonStringify(first as unknown as JsonValue))
      .toBe(canonicalJsonStringify(second as unknown as JsonValue));
  });

  it("reads exactly one pinned reader state for a bound scalar CodexUse", () => {
    const scalar = shadowHarnessScalarAcceptedFixtureV0();
    const readReaderDisclosureState = vi.fn(() => ({ state: "ABSENT" as const }));
    buildFrozenWriterContextMaterializationInputV0({
      bookId: "frozen-builder-book",
      chapterSpec: {
        artifact: scalar.artifact,
        unboundMentionReport: scalar.unboundMentionReport,
        validationSupportRegistry: scalar.support,
      },
      routeAuthority: routeAuthority(),
      resolveCodexEntry: () => scalar.codexEntry,
      readReaderDisclosureState,
    });
    expect(readReaderDisclosureState.mock.calls)
      .toEqual([[`fact:${scalar.codexEntry.id}:data.maxLevel`]]);
  });

  it("fails closed when a bound CodexUse no longer resolves", () => {
    const scalar = shadowHarnessScalarAcceptedFixtureV0();
    expect(() => buildFrozenWriterContextMaterializationInputV0({
      bookId: "frozen-builder-book",
      chapterSpec: {
        artifact: scalar.artifact,
        unboundMentionReport: scalar.unboundMentionReport,
        validationSupportRegistry: scalar.support,
      },
      routeAuthority: routeAuthority(),
      resolveCodexEntry: () => undefined,
      readReaderDisclosureState: () => ({ state: "ABSENT" }),
    })).toThrow(/STALE_CONTEXT/);
  });
});
