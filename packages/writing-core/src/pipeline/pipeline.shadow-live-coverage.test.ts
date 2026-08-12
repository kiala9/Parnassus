import { describe, expect, it, vi } from "vitest";
import type {
  RuntimeState,
  WriterContextLaunchTelemetryV0,
  WriterContextShadowCompileTelemetryV0,
} from "@muses/writing-contracts";
import { sha256CanonicalJson } from "../context/canonical-json.js";
import { evaluateShadowGateV0 } from "../context/shadow-gate-v0.js";
import { compileLegacyShadowHashChainV0 } from "../context/shadow-harness-v0.js";
import { buildNarrativeReadModel } from "../memory/read-model.js";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";
import { AgentRegistry } from "./agent-registry.js";
import { Pipeline } from "./pipeline.js";

/**
 * Measures the claim Task 21 is not allowed to assert: how many live SHADOW
 * runs actually produce a comparable v2 result. The numbers asserted here are
 * the numbers quoted in task-21-report.md item 1.
 */
const CHAPTERS = [1, 2, 3] as const;
/** `requiredRefSetHash([])` — the harness hash of an empty required-ref set. */
const EMPTY_REF_SET_HASH = sha256CanonicalJson([]);

function plannerOutputFor(chapter: number) {
  return Object.freeze({
    frontmatter: { chapter, goal: `advance arc ${chapter}`, threadRefs: [`thread-${chapter}`] },
    body: `chapter ${chapter} planner body`,
    rawResponse: `raw-${chapter}`,
  });
}

interface LiveShadowRunOptions {
  readonly seedCodexCharacter?: boolean;
}

async function planOneLiveShadowChapter(
  bus: EventBus,
  chapter: number,
  options: LiveShadowRunOptions = {},
): Promise<{
  readonly state: RuntimeState;
  readonly pendingChapterSpecReceipt: unknown;
}> {
  const codex = emptyCodexStore();
  if (options.seedCodexCharacter === true) {
    codex.store.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
  }
  const registry = new AgentRegistry();
  registry.register({
    name: "planner",
    invoke: vi.fn(async () => plannerOutputFor(chapter)),
  });
  const pipeline = new Pipeline({
    bus,
    router: new Router({ defaults: { provider: "mock", model: "mock", temperature: 0 }, routes: [] }),
    snapshotStore: new InMemorySnapshotStore(),
    registry,
    runtime: new MockAgentRuntime(),
    bookId: "shadow-live-coverage-book",
    codexStore: codex.store,
    writerContextLaunchMode: "SHADOW",
  });
  try {
    pipeline.setActiveRunId(`run-shadow-live-${chapter}`, "SHADOW");
    pipeline.beginChapter(chapter);
    await pipeline.plan({ chapterNumber: chapter, objective: `objective ${chapter}` });
    return {
      state: pipeline.runtimeState(),
      pendingChapterSpecReceipt: pipeline.pendingChapterSpecReceiptView(),
    };
  } finally {
    pipeline.disposeWriterContextRuntime();
    codex.dispose();
  }
}

function telemetryFrom(bus: EventBus): {
  readonly records: readonly WriterContextLaunchTelemetryV0[];
  readonly compiles: readonly WriterContextShadowCompileTelemetryV0[];
} {
  const records = bus.historyOf("pipeline.writerContextLaunchTelemetry")
    .map((event) => event.telemetry as WriterContextLaunchTelemetryV0);
  return {
    records,
    compiles: records.filter(
      (record): record is WriterContextShadowCompileTelemetryV0 => record.stage === "SHADOW_COMPILE",
    ),
  };
}

async function collectLiveShadowTelemetry(): Promise<ReturnType<typeof telemetryFrom>> {
  const bus = new EventBus();
  // A Pipeline only accepts a new run while idle, so each chapter gets its own
  // Pipeline; the shared bus collects all three runs into one ledger.
  for (const chapter of CHAPTERS) {
    await planOneLiveShadowChapter(bus, chapter);
  }
  return telemetryFrom(bus);
}

describe("live SHADOW dual-run coverage", () => {
  it("measures how many live SHADOW runs produce a comparable v2 result", async () => {
    const { compiles } = await collectLiveShadowTelemetry();
    expect(compiles).toHaveLength(CHAPTERS.length);

    const comparableV2 = compiles.filter(
      (record) => record.routePlanDiff.v2Comparability === "COMPARED",
    );
    const comparableLegacy = compiles.filter(
      (record) => record.routePlanDiff.legacyComparability === "COMPARED",
    );

    // The measured result, asserted so it cannot drift unnoticed:
    // legacy 3/3 real Composer hash chains, v2 3/3 comparable results built
    // from an unaccepted ChapterSpec projection.
    expect(comparableLegacy).toHaveLength(CHAPTERS.length);
    expect(comparableV2).toHaveLength(CHAPTERS.length);
    for (const record of compiles) {
      expect(record.blockerCodes)
        .not.toContain("SHADOW_V2_FROZEN_INPUT_REQUIRES_ACCEPTED_CHAPTER_SPEC");
      expect(record.v2BundleHash).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(record.legacyPromptHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
  });

  it("records that required-ref parity here is two empty sets, not evidence", async () => {
    const { compiles } = await collectLiveShadowTelemetry();
    for (const record of compiles) {
      // Both sides are empty, so their equality proves nothing, and this test
      // pins that fact rather than letting the equality read as parity.
      //
      // v2 is empty by construction: the unaccepted projection carries no
      // CodexUse, so the compile has no requirements at all. Legacy is empty
      // because its required set comes from the outline document
      // (`outlineCodexEntryIdsForChapter`), and these fixtures have no
      // outline — seeding a Codex character moves the *optional* context (and
      // therefore `legacyPromptHash`) without adding a required ref.
      expect(record.routePlanDiff.legacyRequiredRefSetHash).toBe(EMPTY_REF_SET_HASH);
      expect(record.routePlanDiff.v2RequiredRefSetHash).toBe(EMPTY_REF_SET_HASH);
    }
  });

  it("the v2 bundle hash tracks the projected chapter, so it is not a constant", async () => {
    const { compiles } = await collectLiveShadowTelemetry();
    const hashes = compiles.map((record) => record.v2BundleHash);
    expect(new Set(hashes).size).toBe(CHAPTERS.length);
  });

  it("the projected v2 side mints no ChapterSpec acceptance", async () => {
    const bus = new EventBus();
    const { pendingChapterSpecReceipt } = await planOneLiveShadowChapter(bus, 1);
    // A comparable v2 result must not have come from an accepted artifact:
    // SHADOW has no ChapterSpec owner and never records an acceptance receipt.
    expect(pendingChapterSpecReceipt).toBeUndefined();
    const [record] = telemetryFrom(bus).compiles;
    expect(record?.v2BundleHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(record?.authorityIsolation?.chapterSpecAcceptance).toBe("NO_WRITE_OBSERVED");
    expect(record?.authorityIsolation?.authorityMint).toBe("NO_WRITE_OBSERVED");
  });

  it("hashes the real legacy Composer chain, reproducible from the same inputs", async () => {
    const bus = new EventBus();
    const { state } = await planOneLiveShadowChapter(bus, 1);
    const [record] = telemetryFrom(bus).compiles;
    if (record === undefined) throw new Error("expected a SHADOW_COMPILE record");

    // Independently recompute the chain from the Pipeline's own runtime state
    // and planner output. Equality is what proves the live legacy side is fed
    // real Composer inputs, not a stand-in that merely looks like a hash.
    const expected = compileLegacyShadowHashChainV0({
      state,
      plan: {
        frontmatter: { chapter: 1, goal: "advance arc 1", threadRefs: ["thread-1"] },
        body: "chapter 1 planner body",
      },
      atChapter: 1,
      codex: [],
      readModel: buildNarrativeReadModel({ state, codexEntries: [] }),
      outlineCodexEntryIds: [],
    });
    if (expected.status !== "COMPILED") throw new Error("expected a compiled legacy chain");
    expect(record.legacyPromptHash).toBe(expected.legacyPromptHash);
  });

  it("the legacy hash tracks real book content, so it is not a constant", async () => {
    const emptyBus = new EventBus();
    await planOneLiveShadowChapter(emptyBus, 1);
    const seededBus = new EventBus();
    await planOneLiveShadowChapter(seededBus, 1, { seedCodexCharacter: true });

    const [empty] = telemetryFrom(emptyBus).compiles;
    const [seeded] = telemetryFrom(seededBus).compiles;
    expect(empty?.legacyPromptHash).toMatch(/^sha256:/);
    expect(seeded?.legacyPromptHash).not.toBe(empty?.legacyPromptHash);
  });

  it("the gate refuses a live SHADOW ledger instead of printing ok", async () => {
    const { records } = await collectLiveShadowTelemetry();
    const gate = evaluateShadowGateV0(records);
    expect(gate.ok).toBe(false);
    expect(gate.coverage).toEqual({
      comparableDualRuns: CHAPTERS.length,
      v2UnavailableRuns: 0,
      legacyUnavailableRuns: 0,
      routeFingerprintComparedRuns: CHAPTERS.length,
      totalDualRuns: CHAPTERS.length,
    });
    expect(gate.failures.some((failure) => /produced no comparable result/.test(failure)))
      .toBe(false);
    // The remaining reason the gate is red is the one live SHADOW newly
    // exposes: the harness expects the v2 post-plan route plan to be a pure
    // function of typed signals, while the real Pipeline derives it from the
    // live Router. Reconciling that belongs to the shadow-gate route work.
    expect(gate.failures.some((failure) =>
      /postPlanRoutePlan inconsistent with typed signals/.test(failure))).toBe(true);
  });

  it("live SHADOW isolation evidence is instrumented, so it is not vacuous", async () => {
    const { compiles } = await collectLiveShadowTelemetry();
    for (const record of compiles) {
      expect(record.authorityIsolation?.observedBoundaries).toHaveLength(5);
      expect(record.authorityIsolation?.chapterSpecAcceptance).toBe("NO_WRITE_OBSERVED");
      expect(record.authorityIsolation?.authorityMint).toBe("NO_WRITE_OBSERVED");
      expect(record.authorityIsolation?.runStateMutation).toBe("NO_WRITE_OBSERVED");
    }
  });
});
