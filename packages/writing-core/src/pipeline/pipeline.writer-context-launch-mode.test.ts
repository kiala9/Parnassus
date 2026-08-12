import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
  type PlanningCatalogSnapshotV0,
  type RevisionRef,
} from "@muses/writing-contracts";
import { buildValidationSupportRegistryEnvelopeV0 } from "../context/validation-v0.js";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { emptyCodexStore } from "../../test-support/empty-codex-store.js";
import { AgentRegistry } from "./agent-registry.js";
import {
  Pipeline,
  type PipelineChapterSpecRuntimeDependenciesV0,
} from "./pipeline.js";

const HASH = `sha256:${"a".repeat(64)}` as const;
const disposals: Array<() => void> = [];

afterEach(() => {
  while (disposals.length > 0) disposals.pop()!();
});

function revision(artifactId: string): RevisionRef {
  return { authority: "test", artifactId, revision: "r1", contentHash: HASH };
}

function emptyDependencies(): PipelineChapterSpecRuntimeDependenciesV0 {
  const catalog: PlanningCatalogSnapshotV0 = {
    planningCatalogSnapshotId: "catalog-empty-v0",
    normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
    revision: revision("catalog-empty-v0"),
    entities: [],
    openingContracts: [],
  };
  const registry = buildValidationSupportRegistryEnvelopeV0({
    registryVersion: "surface-registry-v0",
    claimSchemas: [],
    claimMatchers: [],
    expectedStateDeltaSchemas: [],
  });
  return {
    detectorId: "empty-detector-v0",
    detectorVersion: "v0",
    normalizationPolicyVersion: PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0,
    pinPlanningCatalog: () => catalog,
    pinPlanningInputSnapshot: () => revision("planning-input-empty-v0"),
    pinValidationSupportRegistry: () => registry,
    detectUnboundMentions: () => [],
    prepareRevision: () => ({
      commitToken: "unused",
      runtimeArtifactId: "unused",
      runtimeStampedAt: "2026-08-11T00:00:00.000Z",
      authority: "unused",
      revision: "r1",
    }),
    commitRevision: () => undefined,
  };
}

function canaryRuntimeOptions(runtimeDependencies: PipelineChapterSpecRuntimeDependenciesV0) {
  return {
    chapterSpecCanaryPreflight: {
      pinPlanningCatalog: runtimeDependencies.pinPlanningCatalog,
      pinValidationSupportRegistry: runtimeDependencies.pinValidationSupportRegistry,
    },
    chapterSpecRuntimeDependenciesFactory: () => runtimeDependencies,
  };
}

function snapshotDirectoryBytes(root: string): Readonly<Record<string, string>> {
  const files: Record<string, string> = {};
  const visit = (relative: string): void => {
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      const child = relative.length === 0 ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile()) files[child] = readFileSync(join(root, child)).toString("base64");
    }
  };
  visit("");
  return Object.freeze({ ...files });
}

function pipeline(input: Partial<ConstructorParameters<typeof Pipeline>[0]> = {}): {
  readonly value: Pipeline;
  readonly bus: EventBus;
  readonly codex: ReturnType<typeof emptyCodexStore>;
} {
  const bus = new EventBus();
  const codex = emptyCodexStore();
  const value = new Pipeline({
    bus,
    router: new Router({ defaults: { provider: "mock", model: "mock", temperature: 0 }, routes: [] }),
    snapshotStore: new InMemorySnapshotStore(),
    registry: new AgentRegistry(),
    runtime: new MockAgentRuntime(),
    bookId: "launch-mode-book",
    codexStore: codex.store,
    ...input,
  });
  disposals.push(() => value.disposeWriterContextRuntime(), codex.dispose);
  return { value, bus, codex };
}

describe("Pipeline Writer-context launch modes", () => {
  it("defaults to LEGACY and never infers formal authorization from deps/root", () => {
    const { value, bus } = pipeline();
    value.setActiveRunId("run-legacy");
    value.beginChapter(1);
    expect(bus.historyOf("pipeline.writerContextLaunchTelemetry").map((event) => event.telemetry)).toMatchObject([
      { stage: "LAUNCH", mode: "LEGACY" },
    ]);

    const parent = mkdtempSync(join(tmpdir(), "muses-launch-no-infer-v0-"));
    const root = join(parent, "formal-root");
    disposals.push(() => rmSync(parent, { recursive: true, force: true }));
    expect(() => pipeline({
      ...canaryRuntimeOptions(emptyDependencies()),
      writerContextRuntimeRootDir: root,
    })).toThrow(/cannot authorize LEGACY/);
    expect(existsSync(root)).toBe(false);
  });

  it("fails closed for raw unknown host and archived launch modes", () => {
    expect(() => pipeline({
      writerContextLaunchMode: "FORMAL" as never,
    })).toThrow(/ABORTED_RESTART_REQUIRED/);

    const { value } = pipeline({ writerContextLaunchMode: "SHADOW" });
    expect(() => value.setActiveRunId("run-unknown-mode", "FORMAL" as never))
      .toThrow(/ABORTED_RESTART_REQUIRED/);
  });

  it("runs SHADOW through the byte-identical legacy Planner and writes telemetry only", async () => {
    const expected = Object.freeze({ frontmatter: { chapter: 1 }, body: "legacy body", rawResponse: "legacy bytes" });
    const onPlanner = vi.fn(async () => expected);
    const registry = new AgentRegistry();
    registry.register({ name: "planner", invoke: onPlanner });
    const { value, bus } = pipeline({ writerContextLaunchMode: "SHADOW", registry });
    value.setActiveRunId("run-shadow");
    value.beginChapter(1);
    const result = await value.plan({ chapterNumber: 1, objective: "legacy input" });
    expect(result).toBe(expected);
    expect(onPlanner).toHaveBeenCalledTimes(1);
    expect(value.pendingChapterSpecReceiptView()).toBeUndefined();
    expect(bus.historyOf("pipeline.writerContextLaunchTelemetry").map((event) => event.telemetry.stage)).toEqual([
      "LAUNCH",
      "SHADOW_PLAN",
      "SHADOW_COMPILE",
    ]);
    const plan = bus.historyOf("pipeline.writerContextLaunchTelemetry")
      .find((event) => event.telemetry.stage === "SHADOW_PLAN")?.telemetry;
    const compile = bus.historyOf("pipeline.writerContextLaunchTelemetry")
      .find((event) => event.telemetry.stage === "SHADOW_COMPILE")?.telemetry;
    expect(plan).toMatchObject({
      stage: "SHADOW_PLAN",
      mode: "SHADOW",
      blocker: null,
      // Chained to the dual run, not asserted as a literal.
      compileHash: (compile as { readonly v2BundleHash: string | null }).v2BundleHash,
    });
    expect(compile).toMatchObject({
      stage: "SHADOW_COMPILE",
      mode: "SHADOW",
      blockerCodes: [],
      routePlanDiff: {
        legacyBlocked: false,
        v2Blocked: false,
        legacyComparability: "COMPARED",
        // Live SHADOW reaches a frozen Writer-context input through an
        // unaccepted ChapterSpec projection, so both sides are comparable.
        v2Comparability: "COMPARED",
        routeFingerprintCompared: true,
      },
      authorityIsolation: {
        schemaVersion: "shadow-authority-isolation-v0",
        chapterSpecAcceptance: "NO_WRITE_OBSERVED",
        readyManifestWrite: "NO_WRITE_OBSERVED",
        archiveWrite: "NO_WRITE_OBSERVED",
        authorityMint: "NO_WRITE_OBSERVED",
        runStateMutation: "NO_WRITE_OBSERVED",
      },
    });
    // Every observation above is sourced to something that watched a boundary.
    expect(
      (compile as { readonly authorityIsolation: { readonly observedBoundaries: readonly string[] } })
        .authorityIsolation.observedBoundaries,
    ).toEqual([
      "ARCHIVE:pipeline-archive-store-index",
      "AUTHORITY_MINT:pipeline-formal-authority-handles",
      "CHAPTER_SPEC_ACCEPTANCE:pipeline-chapter-spec-receipts",
      "READY_MANIFEST:pipeline-ready-writer-context",
      "RUN_STATE:pipeline-runtime-state",
    ]);
    // The legacy side hashes the real Composer chain, not an empty stand-in.
    expect((compile as { readonly legacyPromptHash: string | null }).legacyPromptHash)
      .toMatch(/^sha256:[0-9a-f]{64}$/);
    // The v2 side reached a real frozen input without any acceptance authority.
    expect((compile as { readonly v2BundleHash: string | null }).v2BundleHash)
      .toMatch(/^sha256:[0-9a-f]{64}$/);

    // Live SHADOW emits one chain, not three rows that happen to agree: each
    // stage names the record hash of the record it descends from.
    const launchRecord = bus.historyOf("pipeline.writerContextLaunchTelemetry")
      .find((event) => event.telemetry.stage === "LAUNCH")?.telemetry;
    const chain = {
      launch: launchRecord as { readonly recordHash: string } | undefined,
      plan: plan as {
        readonly recordHash: string;
        readonly parentLaunchRecordHash: string;
        readonly legacyCompileHash: string | null;
      } | undefined,
      compile: compile as {
        readonly parentLaunchRecordHash: string;
        readonly parentPlanRecordHash: string;
        readonly legacyPromptHash: string | null;
      } | undefined,
    };
    expect(chain.plan?.parentLaunchRecordHash).toBe(chain.launch?.recordHash);
    expect(chain.compile?.parentLaunchRecordHash).toBe(chain.launch?.recordHash);
    expect(chain.compile?.parentPlanRecordHash).toBe(chain.plan?.recordHash);
    expect(chain.plan?.legacyCompileHash).toBe(chain.compile?.legacyPromptHash);
  });

  it("installs formal persistence only after an eligible canary preflight", () => {
    const parent = mkdtempSync(join(tmpdir(), "muses-launch-canary-v0-"));
    const root = join(parent, "formal-root");
    const runtimeDependencies = emptyDependencies();
    const runtimeFactory = vi.fn(() => runtimeDependencies);
    disposals.push(() => rmSync(parent, { recursive: true, force: true }));
    const { value, bus } = pipeline({
      writerContextLaunchMode: "FORMAL_CANARY",
      chapterSpecCanaryPreflight: canaryRuntimeOptions(runtimeDependencies).chapterSpecCanaryPreflight,
      chapterSpecRuntimeDependenciesFactory: runtimeFactory,
      writerContextRuntimeRootDir: root,
    });
    value.setActiveRunId("run-canary");
    expect(existsSync(root)).toBe(false);
    expect(runtimeFactory).not.toHaveBeenCalled();
    value.beginChapter(1);
    expect(existsSync(root)).toBe(true);
    expect(runtimeFactory).toHaveBeenCalledTimes(1);
    expect(bus.historyOf("pipeline.writerContextLaunchTelemetry").map((event) => event.telemetry)).toMatchObject([
      { stage: "LAUNCH", mode: "FORMAL_CANARY" },
      { stage: "CANARY_PREFLIGHT", eligible: true, universe: "EMPTY" },
    ]);
  });

  it("blocks an ineligible canary before Planner or persistence and never falls back", () => {
    const parent = mkdtempSync(join(tmpdir(), "muses-launch-ineligible-v0-"));
    const root = join(parent, "formal-root");
    disposals.push(() => rmSync(parent, { recursive: true, force: true }));
    const onPlanner = vi.fn();
    const registry = new AgentRegistry();
    registry.register({ name: "planner", invoke: onPlanner });
    const runtimeDependencies = emptyDependencies();
    const runtimeFactory = vi.fn(() => runtimeDependencies);
    const { value, codex, bus } = pipeline({
      writerContextLaunchMode: "FORMAL_CANARY",
      chapterSpecCanaryPreflight: canaryRuntimeOptions(runtimeDependencies).chapterSpecCanaryPreflight,
      chapterSpecRuntimeDependenciesFactory: runtimeFactory,
      writerContextRuntimeRootDir: root,
      registry,
    });
    codex.store.create({
      id: "character-1",
      name: "不支持的人物",
      kind: "character",
      data: { role: "minor", behavioralConstraints: [], knownInfo: [], unknownInfo: [] },
    });
    value.setActiveRunId("run-ineligible");
    expect(() => value.beginChapter(1)).toThrow(/UNSUPPORTED_CANON_CONSTRAINT/);
    expect(existsSync(root)).toBe(false);
    expect(runtimeFactory).not.toHaveBeenCalled();
    expect(onPlanner).not.toHaveBeenCalled();
    expect(bus.historyOf("pipeline.writerContextLaunchTelemetry").at(-1)?.telemetry).toMatchObject({
      stage: "CANARY_PREFLIGHT",
      eligible: false,
      universe: "INELIGIBLE",
    });
  });

  it.each(["LEGACY", "SHADOW"] as const)(
    "resumes an archived %s run under a canary-capable host without installing formal persistence",
    (archivedMode) => {
      const parent = mkdtempSync(join(tmpdir(), "muses-launch-archive-mode-v0-"));
      const root = join(parent, "formal-root");
      const runtimeDependencies = emptyDependencies();
      const runtimeFactory = vi.fn(() => runtimeDependencies);
      disposals.push(() => rmSync(parent, { recursive: true, force: true }));
      const { value, bus } = pipeline({
        writerContextLaunchMode: "FORMAL_CANARY",
        chapterSpecCanaryPreflight: canaryRuntimeOptions(runtimeDependencies).chapterSpecCanaryPreflight,
        chapterSpecRuntimeDependenciesFactory: runtimeFactory,
        writerContextRuntimeRootDir: root,
      });
      value.setActiveRunId(`run-archived-${archivedMode.toLowerCase()}`, archivedMode);
      value.beginChapter(1);
      expect(runtimeFactory).not.toHaveBeenCalled();
      expect(existsSync(root)).toBe(false);
      expect(bus.historyOf("pipeline.writerContextLaunchTelemetry").at(-1)?.telemetry).toMatchObject({
        stage: "LAUNCH",
        mode: archivedMode,
      });
    },
  );

  it("fails a FORMAL_CANARY resume before rehydrate when the host has no formal capability", () => {
    const { value } = pipeline();
    expect(() => value.setActiveRunId("run-archived-formal", "FORMAL_CANARY"))
      .toThrow(/ABORTED_RESTART_REQUIRED/);
    expect(() => value.beginChapter(1)).not.toThrow();
  });

  it("reruns canary preflight and installs the lazy runtime before formal recovery rehydrate", () => {
    const parent = mkdtempSync(join(tmpdir(), "muses-launch-formal-recovery-v0-"));
    const root = join(parent, "formal-root");
    const runtimeDependencies = emptyDependencies();
    const runtimeFactory = vi.fn(() => runtimeDependencies);
    disposals.push(() => rmSync(parent, { recursive: true, force: true }));
    const { value, bus } = pipeline({
      writerContextLaunchMode: "FORMAL_CANARY",
      chapterSpecCanaryPreflight: canaryRuntimeOptions(runtimeDependencies).chapterSpecCanaryPreflight,
      chapterSpecRuntimeDependenciesFactory: runtimeFactory,
      writerContextRuntimeRootDir: root,
    });
    value.setActiveRunId("run-recovered-formal", "FORMAL_CANARY");
    expect(runtimeFactory).not.toHaveBeenCalled();
    value.prepareWriterContextRecovery(1);
    expect(runtimeFactory).toHaveBeenCalledTimes(1);
    expect(existsSync(root)).toBe(true);
    expect(bus.historyOf("pipeline.writerContextLaunchTelemetry").map((event) => event.telemetry.stage)).toEqual([
      "LAUNCH",
      "CANARY_PREFLIGHT",
    ]);
  });

  it("revokes formal capability across LEGACY and SHADOW bindings, then restores it for an exact FORMAL rebind", async () => {
    const parent = mkdtempSync(join(tmpdir(), "muses-launch-cross-run-v0-"));
    const root = join(parent, "formal-root");
    const runtimeDependencies = emptyDependencies();
    const runtimeFactory = vi.fn(() => runtimeDependencies);
    const formalProvider = vi.fn(async () => ({ content: "must-not-run", usage: { inputTokens: 0, outputTokens: 0 } }));
    const runtime = new MockAgentRuntime().setDefault(formalProvider);
    const registry = new AgentRegistry();
    let plannerOutput: unknown = Object.freeze({ legacyMemo: "legacy" });
    const planner = vi.fn(async () => plannerOutput);
    const composer = vi.fn(async () => Object.freeze({ legacyContext: true }));
    const writer = vi.fn(async () => Object.freeze({ chapterText: "字".repeat(3000) }));
    const auditor = vi.fn(async () => Object.freeze({
      reportId: "legacy-audit",
      generatedAt: "2026-08-11T00:00:00.000Z",
      chapter: 1,
      passed: true,
      issues: [],
      summary: "ok",
      generatedBy: {
        agent: { name: "auditor", version: "1" },
        promptRef: { agent: "auditor", version: "1", language: "zh", domain: "webnovel" },
        model: "mock",
        provider: "mock",
      },
    }));
    const reviser = vi.fn(async () => Object.freeze({ revisedText: "修".repeat(3000) }));
    registry.register({ name: "planner", invoke: planner });
    registry.register({ name: "composer", invoke: composer });
    registry.register({ name: "writer", invoke: writer });
    registry.register({ name: "auditor", invoke: auditor });
    registry.register({ name: "reviser", invoke: reviser });
    disposals.push(() => rmSync(parent, { recursive: true, force: true }));
    const { value } = pipeline({
      writerContextLaunchMode: "FORMAL_CANARY",
      chapterSpecCanaryPreflight: canaryRuntimeOptions(runtimeDependencies).chapterSpecCanaryPreflight,
      chapterSpecRuntimeDependenciesFactory: runtimeFactory,
      writerContextRuntimeRootDir: root,
      registry,
      runtime,
    });

    value.setActiveRunId("run-formal-a");
    value.beginChapter(1);
    expect(runtimeFactory).toHaveBeenCalledTimes(1);
    const formalBytes = snapshotDirectoryBytes(root);

    value.resetAfterAbort();
    value.setActiveRunId("run-legacy-b", "LEGACY");
    value.beginChapter(1);
    plannerOutput = Object.freeze({ chapterSpecCandidate: {}, plannerMemoArtifact: {} });
    await expect(value.plan({ chapterNumber: 1 })).rejects.toThrow(/trusted runtime dependencies/);
    expect(value.pendingChapterSpecReceiptView()).toBeUndefined();

    value.resetAfterAbort();
    value.beginChapter(1);
    plannerOutput = Object.freeze({ legacyMemo: "legacy-authority" });
    const legacyMemo = await value.plan({ chapterNumber: 1 });
    value.approvePlanMemo();
    await value.compose(legacyMemo);
    await value.write({ targetWords: 3000 });
    value.auditOnly();
    await value.audit({});
    await value.revise({ mode: "instruct", instruction: "tighten" });

    value.resetAfterAbort();
    value.setActiveRunId("run-shadow-c", "SHADOW");
    value.beginChapter(1);
    plannerOutput = Object.freeze({ chapterSpecCandidate: {}, plannerMemoArtifact: {} });
    const shadowMemo = await value.plan({ chapterNumber: 1 });
    expect(value.pendingChapterSpecReceiptView()).toBeUndefined();
    value.approvePlanMemo();
    await value.compose(shadowMemo);
    await value.write({ targetWords: 3000 });
    value.auditOnly();
    await value.audit({});
    await value.revise({ mode: "instruct", instruction: "tighten" });

    expect(snapshotDirectoryBytes(root)).toEqual(formalBytes);
    expect(formalProvider).not.toHaveBeenCalled();
    expect(writer).toHaveBeenCalledTimes(2);
    expect(auditor).toHaveBeenCalledTimes(2);
    expect(reviser).toHaveBeenCalledTimes(2);

    value.resetAfterAbort();
    value.setActiveRunId("run-formal-d", "FORMAL_CANARY");
    value.beginChapter(1);
    // Fresh FORMAL_CANARY begin re-verifies the factory against the admitted freeze.
    expect(runtimeFactory).toHaveBeenCalledTimes(2);
    let formalRebindError: unknown;
    try {
      await value.plan({ chapterNumber: 1 });
    } catch (cause) {
      formalRebindError = cause;
    }
    expect(formalRebindError).toBeInstanceOf(Error);
    expect((formalRebindError as Error).message).not.toMatch(/trusted runtime dependencies/);
  }, 120_000);

  it("rejects rebinding one active run to a different archived launch mode", () => {
    const { value } = pipeline({ writerContextLaunchMode: "SHADOW" });
    value.setActiveRunId("run-bound-mode", "LEGACY");
    expect(() => value.setActiveRunId("run-bound-mode", "SHADOW"))
      .toThrow(/CONTRACT_EDGE_MISMATCH/);
  });

  it("rejects mid-run chapter rebinding and active-run switches before new launch telemetry", async () => {
    const registry = new AgentRegistry();
    registry.register({
      name: "planner",
      invoke: async () => Object.freeze({ frontmatter: { chapter: 1 }, body: "legacy", rawResponse: "legacy" }),
    });
    const { value, bus } = pipeline({ writerContextLaunchMode: "SHADOW", registry });
    value.setActiveRunId("run-mid");
    value.beginChapter(1);
    await value.plan({ chapterNumber: 1, objective: "mid-run" });
    expect(value.phase()).not.toBe("idle");

    const before = bus.historyOf("pipeline.writerContextLaunchTelemetry").length;
    expect(() => value.beginChapter(2)).toThrow(/only allowed at idle/);
    expect(() => value.setActiveRunId("run-other")).toThrow(/non-idle/);
    expect(() => value.setActiveRunId(null)).toThrow(/ABORTED_RESTART_REQUIRED/);
    expect((value as unknown as { activeRunId: string | null }).activeRunId).toBe("run-mid");
    expect(bus.historyOf("pipeline.writerContextLaunchTelemetry")).toHaveLength(before);
    // Fence retained: mid-run cannot silently land on LEGACY by clearing the binding.
    expect(() => value.setActiveRunId("run-mid", "LEGACY")).toThrow(/CONTRACT_EDGE_MISMATCH/);

    value.resetAfterAbort();
    expect(() => value.beginChapter(2)).toThrow(/different chapter/);
    expect(bus.historyOf("pipeline.writerContextLaunchTelemetry")).toHaveLength(before);
    expect(() => value.setActiveRunId(null)).not.toThrow();
    expect((value as unknown as { activeRunId: string | null }).activeRunId).toBeNull();
  });

  it("refuses formal install when the runtime factory diverges from admitted preflight pins", () => {
    const parent = mkdtempSync(join(tmpdir(), "muses-launch-factory-diverge-v0-"));
    const root = join(parent, "formal-root");
    const admitted = emptyDependencies();
    const divergent = emptyDependencies();
    const divergentCatalog: PlanningCatalogSnapshotV0 = {
      ...divergent.pinPlanningCatalog({ bookId: "launch-mode-book", chapterNumber: 1 }),
      planningCatalogSnapshotId: "catalog-divergent-v0",
    };
    disposals.push(() => rmSync(parent, { recursive: true, force: true }));
    const { value, bus } = pipeline({
      writerContextLaunchMode: "FORMAL_CANARY",
      chapterSpecCanaryPreflight: {
        pinPlanningCatalog: admitted.pinPlanningCatalog,
        pinValidationSupportRegistry: admitted.pinValidationSupportRegistry,
      },
      chapterSpecRuntimeDependenciesFactory: () => ({
        ...divergent,
        pinPlanningCatalog: () => divergentCatalog,
      }),
      writerContextRuntimeRootDir: root,
    });
    value.setActiveRunId("run-factory-diverge");
    expect(() => value.beginChapter(1)).toThrow(/CONTEXT_HASH_MISMATCH|diverged from the admitted/);
    expect(existsSync(root)).toBe(false);
    expect(bus.historyOf("pipeline.writerContextLaunchTelemetry").map((event) => event.telemetry.stage))
      .toEqual(["LAUNCH", "CANARY_PREFLIGHT"]);
  });

  it.each(["beginChapter", "skipPlanning"] as const)(
    "%s phase errors win before canary preflight or runtime install",
    (entrypoint) => {
      const parent = mkdtempSync(join(tmpdir(), "muses-launch-phase-first-v0-"));
      const root = join(parent, "formal-root");
      const runtimeDependencies = emptyDependencies();
      const pinPlanningCatalog = vi.fn(() => runtimeDependencies.pinPlanningCatalog({ bookId: "launch-mode-book", chapterNumber: 1 }));
      const pinValidationSupportRegistry = vi.fn(() => runtimeDependencies.pinValidationSupportRegistry({ bookId: "launch-mode-book", chapterNumber: 1 }));
      const runtimeFactory = vi.fn(() => runtimeDependencies);
      disposals.push(() => rmSync(parent, { recursive: true, force: true }));
      const { value, bus } = pipeline({
        writerContextLaunchMode: "FORMAL_CANARY",
        chapterSpecCanaryPreflight: {
          pinPlanningCatalog,
          pinValidationSupportRegistry,
        },
        chapterSpecRuntimeDependenciesFactory: runtimeFactory,
        writerContextRuntimeRootDir: root,
      });
      value.setActiveRunId("run-phase-first");
      value.beginChapter(1);
      pinPlanningCatalog.mockClear();
      pinValidationSupportRegistry.mockClear();
      runtimeFactory.mockClear();
      const before = bus.historyOf("pipeline.writerContextLaunchTelemetry").length;

      // Force a non-idle phase without clearing the launch binding.
      (value as unknown as { sm: { forceTo: (phase: string, opts: { chapter: number }) => void } })
        .sm.forceTo("awaiting_compose", { chapter: 1 });

      expect(() => value[entrypoint](1)).toThrow(/only allowed at idle/);
      expect(pinPlanningCatalog).not.toHaveBeenCalled();
      expect(pinValidationSupportRegistry).not.toHaveBeenCalled();
      expect(runtimeFactory).not.toHaveBeenCalled();
      expect(existsSync(root)).toBe(true);
      expect(bus.historyOf("pipeline.writerContextLaunchTelemetry")).toHaveLength(before);
    },
  );

  it("blocks stale FORMAL_CANARY recovery preflight before rehydrate side effects", () => {
    const parent = mkdtempSync(join(tmpdir(), "muses-launch-stale-recovery-v0-"));
    const root = join(parent, "formal-root");
    const runtimeDependencies = emptyDependencies();
    const runtimeFactory = vi.fn(() => runtimeDependencies);
    disposals.push(() => rmSync(parent, { recursive: true, force: true }));
    const { value, codex, bus } = pipeline({
      writerContextLaunchMode: "FORMAL_CANARY",
      chapterSpecCanaryPreflight: canaryRuntimeOptions(runtimeDependencies).chapterSpecCanaryPreflight,
      chapterSpecRuntimeDependenciesFactory: runtimeFactory,
      writerContextRuntimeRootDir: root,
    });
    value.setActiveRunId("run-stale-recovery", "FORMAL_CANARY");
    codex.store.create({
      id: "character-1",
      name: "不支持的人物",
      kind: "character",
      data: { role: "minor", behavioralConstraints: [], knownInfo: [], unknownInfo: [] },
    });
    expect(() => value.prepareWriterContextRecovery(1)).toThrow(/UNSUPPORTED_CANON_CONSTRAINT/);
    expect(runtimeFactory).not.toHaveBeenCalled();
    expect(existsSync(root)).toBe(false);
    expect(bus.historyOf("pipeline.writerContextLaunchTelemetry").at(-1)?.telemetry).toMatchObject({
      stage: "CANARY_PREFLIGHT",
      eligible: false,
      universe: "INELIGIBLE",
    });
  });
});
