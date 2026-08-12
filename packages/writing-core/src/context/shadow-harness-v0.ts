import type {
  CodexEntry,
  RoutePlan,
  RunProtocolFence,
  RuntimeState,
  Sha256,
  TypedRouteSignalsV0,
  UnboundCompileResultV0,
  WriterContextShadowAuthorityIsolationV0,
  WriterContextShadowCompileTelemetryV0,
  WriterContextShadowIsolationBoundaryV0,
  WriterContextShadowIsolationObservationV0,
  WriterContextShadowPlanTelemetryV0,
  WriterContextShadowRoutePlanDiffV0,
} from "@muses/writing-contracts";
import {
  emptyRuntimeState,
  WRITER_CONTEXT_SHADOW_ISOLATION_BOUNDARIES_V0,
  WRITER_CONTEXT_SHADOW_ISOLATION_FIELD_BOUNDARIES_V0,
} from "@muses/writing-contracts";
import {
  canonicalJsonStringify,
  sha256CanonicalJson,
  type JsonValue,
} from "./canonical-json.js";
import { finalizeEmergencyPrompt } from "./emergency-prompt-receipt.js";
import { compileContext } from "../memory/compile.js";
import {
  filterNarrativeReadModelForCodexChapter,
  type NarrativeReadModel,
} from "../memory/read-model.js";
import {
  CHARACTER_LEGACY_PREFIX,
  HOOK_LEGACY_PREFIX,
  SECRET_LEGACY_PREFIX,
  runtimeIdForEntry,
} from "../codex/project.js";
import {
  PHASE1_REQUIRED_PROJECTION_RENDERER_VERSION,
  compileRequiredCodexContext,
} from "../codex/required-codex-context.js";
import {
  compileWriterCodexContext,
  projectReaderSafeOptionalWriterCodex,
} from "../codex/writer-codex-context.js";
import {
  assessWriterContextMaterializationDryRunV0,
  type FrozenWriterContextMaterializationInputV0,
} from "./materialize-writer-context-v0.js";
import type { Immutable } from "./execution-context-v0.js";
import { buildWriterContextLaunchTelemetryV0 } from "../pipeline/writer-context-launch-v0.js";
import {
  assertLiveShadowIsolationProbeV0,
  assertShadowIsolationSeamCapabilityV0,
  brandShadowIsolationProbeV0,
  mintShadowIsolationSeamCapabilityV0,
  type ShadowIsolationSeamCapabilityV0,
} from "./shadow-isolation-seam-capability-v0.js";

export type { ShadowIsolationSeamCapabilityV0 };

/**
 * The five authority boundaries a SHADOW dual-run is forbidden to cross.
 * Each one is only reportable as clean if something instrumented it.
 */
export type ShadowIsolationBoundaryV0 = WriterContextShadowIsolationBoundaryV0;

export const SHADOW_ISOLATION_BOUNDARIES_V0: readonly ShadowIsolationBoundaryV0[] =
  WRITER_CONTEXT_SHADOW_ISOLATION_BOUNDARIES_V0;

export type ShadowIsolationWriteCountsV0 = Readonly<Record<ShadowIsolationBoundaryV0, number>>;

export interface ShadowIsolationObservationsV0 {
  readonly observedBoundaries: readonly string[];
  readonly chapterSpecAcceptance: WriterContextShadowIsolationObservationV0;
  readonly readyManifestWrite: WriterContextShadowIsolationObservationV0;
  readonly archiveWrite: WriterContextShadowIsolationObservationV0;
  readonly authorityMint: WriterContextShadowIsolationObservationV0;
  readonly runStateMutation: WriterContextShadowIsolationObservationV0;
}

/**
 * Records what an instrumented boundary actually did during a dual-run window.
 *
 * A boundary reports `NO_WRITE_OBSERVED` only after {@link instrument} bound it
 * to a real object or state probe; everything else stays `UNOBSERVED`, which
 * the gate rejects. This is the whole point: the harness must never be able to
 * assert its own isolation.
 */
export interface ShadowIsolationProbeV0 {
  /**
   * Bind a boundary to an instrumented object whose writes call
   * {@link noteWrite}. Requires a live seam capability, which only
   * {@link instrumentShadowWriteBoundaryV0} and {@link watch} can mint: a
   * caller cannot declare a boundary instrumented without a real seam.
   */
  instrument(
    boundary: ShadowIsolationBoundaryV0,
    evidenceId: string,
    seam: ShadowIsolationSeamCapabilityV0,
  ): void;
  /**
   * Bind a boundary to observable state. The baseline is read immediately; any
   * later change is reported as an observed write.
   */
  watch(boundary: ShadowIsolationBoundaryV0, evidenceId: string, read: () => string): void;
  noteWrite(boundary: ShadowIsolationBoundaryV0): void;
  writeCounts(): ShadowIsolationWriteCountsV0;
  observe(): ShadowIsolationObservationsV0;
}

export function createShadowIsolationProbeV0(): ShadowIsolationProbeV0 {
  const counts: Record<ShadowIsolationBoundaryV0, number> = {
    CHAPTER_SPEC_ACCEPTANCE: 0,
    READY_MANIFEST: 0,
    ARCHIVE: 0,
    AUTHORITY_MINT: 0,
    RUN_STATE: 0,
  };
  const evidence = new Map<ShadowIsolationBoundaryV0, Set<string>>();
  const watches: {
    readonly boundary: ShadowIsolationBoundaryV0;
    readonly baseline: string;
    readonly read: () => string;
  }[] = [];
  const requireEvidenceId = (evidenceId: string): string => {
    const trimmed = evidenceId.trim();
    if (trimmed.length === 0) {
      throw new Error("createShadowIsolationProbeV0: instrumented boundary requires an evidence id");
    }
    return trimmed;
  };
  const register = (
    boundary: ShadowIsolationBoundaryV0,
    evidenceId: string,
    seam: ShadowIsolationSeamCapabilityV0,
  ): void => {
    assertShadowIsolationSeamCapabilityV0(seam);
    if (!(WRITER_CONTEXT_SHADOW_ISOLATION_BOUNDARIES_V0 as readonly string[]).includes(boundary)) {
      throw Object.assign(
        new Error(`CONTRACT_EDGE_MISMATCH: ${String(boundary)} is not a SHADOW isolation boundary`),
        { code: "CONTRACT_EDGE_MISMATCH" as const },
      );
    }
    const trimmed = requireEvidenceId(evidenceId);
    const existing = evidence.get(boundary);
    if (existing === undefined) evidence.set(boundary, new Set([trimmed]));
    else existing.add(trimmed);
  };
  const observationFor = (
    boundary: ShadowIsolationBoundaryV0,
    changedWatches: ReadonlySet<ShadowIsolationBoundaryV0>,
  ): WriterContextShadowIsolationObservationV0 => {
    if (counts[boundary] > 0 || changedWatches.has(boundary)) return "WRITE_OBSERVED";
    return evidence.has(boundary) ? "NO_WRITE_OBSERVED" : "UNOBSERVED";
  };
  return brandShadowIsolationProbeV0({
    instrument: register,
    watch(boundary, evidenceId, read) {
      if (typeof read !== "function") {
        throw Object.assign(
          new Error("CONTRACT_EDGE_MISMATCH: a watched boundary requires a real state read"),
          { code: "CONTRACT_EDGE_MISMATCH" as const },
        );
      }
      register(boundary, evidenceId, mintShadowIsolationSeamCapabilityV0("STATE_WATCH"));
      watches.push({ boundary, baseline: read(), read });
    },
    noteWrite(boundary) {
      counts[boundary] += 1;
    },
    writeCounts: () => Object.freeze({ ...counts }),
    observe() {
      const changed = new Set<ShadowIsolationBoundaryV0>();
      for (const entry of watches) {
        if (entry.read() !== entry.baseline) changed.add(entry.boundary);
      }
      return Object.freeze({
        observedBoundaries: Object.freeze(
          [...evidence.entries()]
            .flatMap(([boundary, ids]) => [...ids].map((id) => `${boundary}:${id}`))
            .sort((left, right) => left.localeCompare(right)),
        ),
        chapterSpecAcceptance: observationFor("CHAPTER_SPEC_ACCEPTANCE", changed),
        readyManifestWrite: observationFor("READY_MANIFEST", changed),
        archiveWrite: observationFor("ARCHIVE", changed),
        authorityMint: observationFor("AUTHORITY_MINT", changed),
        runStateMutation: observationFor("RUN_STATE", changed),
      });
    },
  });
}

/**
 * Wrap an object so the named write methods report to the probe before
 * delegating. The wrapper is the only handle callers get, so any write through
 * it is counted; nothing here can decide it "did not really write".
 *
 * This is one of the two seams allowed to mint boundary evidence, so it first
 * proves there is something to wrap: at least one named write method, each of
 * them callable on the target. Wrapping nothing would register evidence for a
 * boundary no write can reach.
 */
export function instrumentShadowWriteBoundaryV0<T extends object>(
  probe: ShadowIsolationProbeV0,
  boundary: ShadowIsolationBoundaryV0,
  evidenceId: string,
  target: T,
  writeMethods: readonly string[],
): T {
  if (typeof target !== "object" || target === null) {
    throw Object.assign(
      new Error("CONTRACT_EDGE_MISMATCH: an instrumented write boundary requires a real target object"),
      { code: "CONTRACT_EDGE_MISMATCH" as const },
    );
  }
  if (writeMethods.length === 0) {
    throw Object.assign(
      new Error(`CONTRACT_EDGE_MISMATCH: ${boundary} instrumentation names no write method to intercept`),
      { code: "CONTRACT_EDGE_MISMATCH" as const },
    );
  }
  for (const method of writeMethods) {
    if (typeof (target as Record<string, unknown>)[method] !== "function") {
      throw Object.assign(
        new Error(`CONTRACT_EDGE_MISMATCH: ${boundary} write method ${method} does not exist on the target`),
        { code: "CONTRACT_EDGE_MISMATCH" as const },
      );
    }
  }
  probe.instrument(boundary, evidenceId, mintShadowIsolationSeamCapabilityV0("WRITE_WRAPPER"));
  const counted = new Set(writeMethods);
  return new Proxy(target, {
    get(object, property, _receiver) {
      const value = Reflect.get(object, property, object) as unknown;
      if (typeof value !== "function") return value;
      const method = value as (...args: unknown[]) => unknown;
      if (typeof property === "string" && counted.has(property)) {
        return (...args: unknown[]): unknown => {
          probe.noteWrite(boundary);
          return method.apply(object, args);
        };
      }
      return method.bind(object);
    },
  });
}

/**
 * Composer-shaped legacy compile inputs. Field-for-field the slice of
 * `ComposerInput` that drives the deterministic hash chain, so a live SHADOW
 * run can hand over the same values `Pipeline.compose` would.
 */
export interface ShadowLegacyComposerInputV0 {
  readonly state: RuntimeState;
  readonly plan: {
    readonly frontmatter: {
      readonly chapter: number;
      readonly goal?: string;
      readonly threadRefs: readonly string[];
    };
    readonly body: string;
  };
  readonly atChapter: number;
  readonly codex: readonly CodexEntry[];
  readonly readModel: NarrativeReadModel;
  readonly outlineCodexEntryIds?: readonly string[];
  readonly codexSelectIds?: readonly string[];
  readonly recentChapterCount?: number;
  readonly totalContextBudgetTokens?: number;
}

export type ShadowHarnessLegacyInputV0 =
  | ({ readonly kind?: "COMPILE" } & ShadowLegacyComposerInputV0)
  | {
      /** No reconstructible Composer compile input for this run. */
      readonly kind: "UNAVAILABLE";
      readonly reasonCodes?: readonly string[];
    };

export type ShadowHarnessV2InputV0 =
  | {
      readonly kind?: "FROZEN";
      readonly runId: string;
      readonly chapterSpecId: string;
      readonly frozenInput: FrozenWriterContextMaterializationInputV0;
      readonly derivePostPlanRoutePlan: (
        signals: TypedRouteSignalsV0,
        fence: RunProtocolFence,
      ) => RoutePlan;
    }
  | {
      /** Live SHADOW with no reconstructible Writer-context frozen input. */
      readonly kind: "UNAVAILABLE";
      readonly runId: string;
      readonly blockerCodes?: readonly string[];
    };

export interface ShadowHarnessInputV0 {
  readonly legacy: ShadowHarnessLegacyInputV0;
  readonly v2: ShadowHarnessV2InputV0;
  readonly bookId: string;
  readonly chapter: number;
  readonly frozenInputHash: Sha256;
  readonly candidateHash: Sha256 | null;
  /** Real legacy routing decision for this chapter, when the caller owns a router. */
  readonly legacyRoutePlan?: RoutePlan;
  readonly isolationProbe?: ShadowIsolationProbeV0;
}

/** Component hashes of the legacy chain, for measured parity against ComposerAgent. */
export interface ShadowLegacyComponentHashesV0 {
  readonly compiledHash: Sha256;
  readonly writerCodexContextHash: Sha256;
  readonly phase1RequiredProjectionSetHash: Sha256;
}

export interface ShadowHarnessResultV0 {
  readonly legacyPromptHash: Sha256 | null;
  readonly legacyComponentHashes: ShadowLegacyComponentHashesV0 | null;
  readonly v2BundleHash: Sha256 | null;
  readonly routeSignals: TypedRouteSignalsV0 | null;
  readonly blockerCodes: readonly string[];
  readonly routePlanDiff: WriterContextShadowRoutePlanDiffV0;
  readonly legacyBlocked: boolean;
  readonly v2Blocked: boolean;
  readonly isolationWriteCounts: ShadowIsolationWriteCountsV0;
  readonly authorityIsolation: WriterContextShadowAuthorityIsolationV0;
  readonly compileResult: UnboundCompileResultV0 | null;
}

function requiredRefSetHash(ids: readonly string[]): Sha256 {
  const sorted = [...ids]
    .map((id) => id.trim())
    .filter((id) => id.length > 0)
    .sort((a, b) => a.localeCompare(b));
  return sha256CanonicalJson(sorted as unknown as JsonValue);
}

const EMPTY_REF_SET_HASH = requiredRefSetHash([]);

/**
 * Canonical v2 post-plan derivation from typed signals. Fixtures and live
 * SHADOW must use this (or an equivalent that re-derives identically) for
 * `postPlanConsistentWithSignals` to pass.
 */
export function deriveShadowPostPlanRoutePlanV0(
  signals: TypedRouteSignalsV0,
  fence: RunProtocolFence,
): RoutePlan {
  const signalFingerprint = sha256CanonicalJson({
    chapterNumber: signals.chapterNumber,
    narrativeFunctions: signals.narrativeFunctions,
    riskFlags: signals.riskFlags,
    codexUseProfiles: signals.codexUseProfiles,
    requiredBeatCount: signals.requiredBeatCount,
    disclosureOperationCount: signals.disclosureOperationCount,
    expectedStateDeltaCount: signals.expectedStateDeltaCount,
  } as unknown as JsonValue);
  const suffix = signalFingerprint.slice(-16);
  return {
    stage: "POST_PLAN",
    ruleSetVersion: fence.routingPolicyVersion,
    decisions: [
      {
        agent: "writer",
        route: `writer-route-v0:ch${signals.chapterNumber}:${suffix}`,
        reasons: [`typed-signal:${signalFingerprint}`],
      },
      {
        agent: "reviser",
        route: `reviser-route-v0:ch${signals.chapterNumber}:${suffix}`,
        reasons: [`typed-signal:${signalFingerprint}`],
      },
      {
        agent: "auditor",
        route: `auditor-route-v0:ch${signals.chapterNumber}:${suffix}`,
        reasons: [`typed-signal:${signalFingerprint}`],
      },
    ],
  };
}

function routeFingerprint(plan: Immutable<RoutePlan> | RoutePlan | null): Sha256 | null {
  if (plan === null) return null;
  return sha256CanonicalJson(plan as unknown as JsonValue);
}

/** Per-agent route decisions, so legacy-vs-v2 diffs name the agent that moved. */
function routeDecisionsByAgent(plan: RoutePlan | Immutable<RoutePlan>): Map<string, string> {
  return new Map(plan.decisions.map((decision) => [decision.agent, decision.route]));
}

function postPlanConsistentWithTypedSignals(
  postPlan: Immutable<RoutePlan>,
  fence: RunProtocolFence,
  signals: TypedRouteSignalsV0,
): { readonly consistent: boolean; readonly divergences: readonly string[] } {
  const expected = deriveShadowPostPlanRoutePlanV0(signals, fence);
  const divergences: string[] = [];
  if (postPlan.stage !== "POST_PLAN") divergences.push("POST_PLAN_STAGE");
  if (postPlan.ruleSetVersion !== fence.routingPolicyVersion) divergences.push("ROUTE_RULESET_MISMATCH");
  if (canonicalJsonStringify(postPlan as unknown as JsonValue)
    !== canonicalJsonStringify(expected as unknown as JsonValue)) {
    divergences.push("POST_PLAN_IGNORES_TYPED_SIGNALS");
  }
  return {
    consistent: divergences.length === 0,
    divergences,
  };
}

type LegacyChainResultV0 =
  | {
      readonly status: "COMPILED";
      readonly legacyPromptHash: Sha256;
      readonly componentHashes: ShadowLegacyComponentHashesV0;
      readonly requiredRefSetHash: Sha256;
      readonly blocked: boolean;
      readonly blockerCodes: readonly string[];
      readonly chapter: number;
    }
  | {
      readonly status: "UNAVAILABLE";
      readonly blockerCodes: readonly string[];
      readonly chapter: number;
    };

/**
 * Legacy Composer hash chain, mirroring `ComposerAgent.invoke` step for step
 * (chapter-filtered read model → compileContext → Phase-1 required lane →
 * optional writer Codex → emergency receipt). Pure: no IO.
 *
 * `composer.shadow-parity.test.ts` in @muses/writing-agents asserts the
 * component hashes equal the ones a real ComposerAgent produces; that test is
 * the parity evidence, not this comment.
 */
export function compileLegacyShadowHashChainV0(
  input: ShadowLegacyComposerInputV0,
): LegacyChainResultV0 {
  const atChapter = input.atChapter;
  const codex = input.codex;
  const outlineCodexEntryIds = input.outlineCodexEntryIds ?? [];
  const readModel = filterNarrativeReadModelForCodexChapter(input.readModel, codex, atChapter);
  const declaredRequiredIds = new Set(outlineCodexEntryIds.map((id) => id.trim()));
  const legacyRuntimeIds = (kind: CodexEntry["kind"], prefix: string): Set<string> =>
    new Set(
      codex
        .filter((entry) => declaredRequiredIds.has(entry.id) && entry.kind === kind)
        .map((entry) => runtimeIdForEntry(entry, prefix)),
    );
  const requiredCharacterIds = legacyRuntimeIds("character", CHARACTER_LEGACY_PREFIX);
  const requiredHookIds = legacyRuntimeIds("hook", HOOK_LEGACY_PREFIX);
  const requiredSecretIds = legacyRuntimeIds("secret", SECRET_LEGACY_PREFIX);
  const optionalReadModel: NarrativeReadModel = {
    ...readModel,
    characters: readModel.characters.filter((entry) => !requiredCharacterIds.has(entry.id)),
    hooks: readModel.hooks.filter((entry) => !requiredHookIds.has(entry.id)),
    secrets: readModel.secrets.filter((entry) => !requiredSecretIds.has(entry.id)),
  };

  const compiled = compileContext({
    state: input.state,
    plan: {
      frontmatter: {
        chapter: input.plan.frontmatter.chapter,
        threadRefs: [...input.plan.frontmatter.threadRefs],
      },
      body: input.plan.body,
    },
    atChapter,
    ...(input.recentChapterCount !== undefined
      ? { recentSummaryCount: input.recentChapterCount }
      : {}),
    ...(input.totalContextBudgetTokens !== undefined
      ? { budgetTokens: input.totalContextBudgetTokens }
      : {}),
    readModel: optionalReadModel,
  });

  const required = compileRequiredCodexContext({
    entries: codex,
    requiredEntryIds: outlineCodexEntryIds,
    atChapter,
    requiredCoreTokenCap: input.totalContextBudgetTokens ?? compiled.trace.budgetTokens,
    projectionRendererVersion: PHASE1_REQUIRED_PROJECTION_RENDERER_VERSION,
  });

  if (required.status === "BLOCKED") {
    const resolved = required.blockers[0]?.resolvedRefIds ?? [];
    return Object.freeze({
      status: "COMPILED" as const,
      legacyPromptHash: sha256CanonicalJson({
        compiled,
        phase1: required,
      } as unknown as JsonValue),
      componentHashes: Object.freeze({
        compiledHash: sha256CanonicalJson(compiled as unknown as JsonValue),
        writerCodexContextHash: sha256CanonicalJson(null as unknown as JsonValue),
        phase1RequiredProjectionSetHash: sha256CanonicalJson(null as unknown as JsonValue),
      }),
      requiredRefSetHash: requiredRefSetHash(resolved),
      blocked: true,
      blockerCodes: Object.freeze(required.blockers.map((blocker) => blocker.code)),
      chapter: atChapter,
    });
  }

  const phase1 = required.phase1RequiredContext;
  const requiredIds = new Set(phase1.requiredProjections.map((projection) => projection.refId));
  const optionalCodex = projectReaderSafeOptionalWriterCodex(
    codex.filter((entry) => !requiredIds.has(entry.id)),
  );
  const optionalBudget = Math.max(0, compiled.trace.budgetTokens - phase1.tokenStats.requiredTokens);
  const planText = [input.plan.frontmatter.goal, input.plan.body]
    .filter((part): part is string => typeof part === "string" && part.length > 0)
    .join("\n");
  const writerCodexContext = compileWriterCodexContext({
    entries: optionalCodex,
    planText,
    atChapter,
    totalBudgetTokens: optionalBudget,
    ...(input.codexSelectIds !== undefined
      ? { selectedEntryIds: input.codexSelectIds.filter((id) => !requiredIds.has(id)) }
      : {}),
  });

  const rendererRegistry = Object.fromEntries(
    [...new Set(phase1.requiredProjections.map((projection) => projection.projectionRendererVersion))]
      .map((version) => [
        version,
        (payload: JsonValue) => `【Codex 必需上下文】${canonicalJsonStringify(payload)}`,
      ]),
  );
  const emergency = finalizeEmergencyPrompt({
    promptPrefix: "shadow-legacy-prefix",
    promptSuffix: "shadow-legacy-suffix",
    requiredProjections: [...phase1.requiredProjections],
    promptSerializationVersion: "shadow-harness-v0",
    rendererRegistry,
  });

  return Object.freeze({
    status: "COMPILED" as const,
    legacyPromptHash: sha256CanonicalJson({
      compiled,
      writerCodexContext,
      phase1RequiredProjectionSetHash: phase1.requiredProjectionSetHash,
      emergencyReceipt: emergency.receipt,
    } as unknown as JsonValue),
    componentHashes: Object.freeze({
      compiledHash: sha256CanonicalJson(compiled as unknown as JsonValue),
      writerCodexContextHash: sha256CanonicalJson(writerCodexContext as unknown as JsonValue),
      phase1RequiredProjectionSetHash: phase1.requiredProjectionSetHash,
    }),
    requiredRefSetHash: requiredRefSetHash([...requiredIds]),
    blocked: false,
    blockerCodes: Object.freeze([]),
    chapter: atChapter,
  });
}

function assessLegacyShadowPathV0(
  legacy: ShadowHarnessLegacyInputV0,
  chapter: number,
): LegacyChainResultV0 {
  if (legacy.kind === "UNAVAILABLE") {
    return Object.freeze({
      status: "UNAVAILABLE" as const,
      blockerCodes: Object.freeze([...(legacy.reasonCodes ?? ["LEGACY_COMPILE_INPUT_UNAVAILABLE"])]),
      chapter,
    });
  }
  try {
    return compileLegacyShadowHashChainV0(legacy);
  } catch (error) {
    const code = error !== null && typeof error === "object"
      ? (error as { readonly code?: unknown }).code
      : undefined;
    return Object.freeze({
      status: "UNAVAILABLE" as const,
      blockerCodes: Object.freeze([
        typeof code === "string" && code.trim().length > 0 ? code : "LEGACY_COMPILE_FAILED",
      ]),
      chapter,
    });
  }
}

/**
 * V2 path reuses the production materializer dry-run assessment (same
 * blockers). Never publishes READY / archive / authority.
 */
function assessV2ShadowPathV0(v2: ShadowHarnessV2InputV0): {
  readonly status: "READY" | "BLOCKED" | "UNAVAILABLE";
  readonly blockerCodes: readonly string[];
  readonly routeSignals: TypedRouteSignalsV0 | null;
  readonly v2BundleHash: Sha256 | null;
  readonly postPlanRoutePlan: Immutable<RoutePlan> | null;
  readonly requiredRefIds: readonly string[];
  readonly compileResult: UnboundCompileResultV0 | null;
  readonly fence: RunProtocolFence | null;
} {
  if (v2.kind === "UNAVAILABLE") {
    return {
      status: "UNAVAILABLE",
      blockerCodes: Object.freeze([...(v2.blockerCodes ?? ["INCOMPLETE_CONTEXT_CONTRACT"])]),
      routeSignals: null,
      v2BundleHash: null,
      postPlanRoutePlan: null,
      requiredRefIds: Object.freeze([]),
      compileResult: null,
      fence: null,
    };
  }
  const assessed = assessWriterContextMaterializationDryRunV0({
    runId: v2.runId,
    chapterSpecId: v2.chapterSpecId,
    frozenInput: v2.frozenInput,
    derivePostPlanRoutePlan: v2.derivePostPlanRoutePlan,
  });
  if (assessed.status === "READY") {
    return {
      status: "READY",
      blockerCodes: Object.freeze([]),
      routeSignals: assessed.routeSignals,
      v2BundleHash: assessed.v2BundleHash,
      postPlanRoutePlan: assessed.postPlanRoutePlan,
      requiredRefIds: assessed.requiredRefIds,
      compileResult: assessed.compileResult,
      fence: v2.frozenInput.runProtocolFence,
    };
  }
  return {
    status: "BLOCKED",
    blockerCodes: assessed.blockerCodes,
    routeSignals: null,
    v2BundleHash: null,
    postPlanRoutePlan: null,
    requiredRefIds: assessed.requiredRefIds,
    compileResult: assessed.compileResult,
    fence: v2.frozenInput.runProtocolFence,
  };
}

export function runShadowHarnessV0(input: ShadowHarnessInputV0): ShadowHarnessResultV0 {
  const probe = input.isolationProbe ?? createShadowIsolationProbeV0();
  assertLiveShadowIsolationProbeV0(probe);
  const legacy = assessLegacyShadowPathV0(input.legacy, input.chapter);
  const v2 = assessV2ShadowPathV0(input.v2);

  const legacyCompared = legacy.status === "COMPILED";
  const v2Compared = v2.status !== "UNAVAILABLE";
  const legacyBlocked = legacyCompared ? legacy.blocked : true;

  const unexplainedDivergenceCodes: string[] = [];
  let postPlanConsistentWithSignals = true;
  let v2RouteFp: Sha256 | null = null;

  if (v2.status === "READY" && v2.routeSignals !== null && v2.postPlanRoutePlan !== null && v2.fence !== null) {
    const consistency = postPlanConsistentWithTypedSignals(
      v2.postPlanRoutePlan,
      v2.fence,
      v2.routeSignals,
    );
    postPlanConsistentWithSignals = consistency.consistent;
    unexplainedDivergenceCodes.push(...consistency.divergences);
    v2RouteFp = routeFingerprint(v2.postPlanRoutePlan);

    // Cross-path: both unblocked must agree on chapter identity in routing.
    if (legacyCompared && !legacy.blocked && legacy.chapter !== v2.routeSignals.chapterNumber) {
      unexplainedDivergenceCodes.push("CHAPTER_ROUTE_MISMATCH");
    }
  }

  const legacyRefSetHash = legacyCompared ? legacy.requiredRefSetHash : null;
  const v2RefSetHash = v2Compared ? requiredRefSetHash(v2.requiredRefIds) : null;
  // Genuine legacy-vs-v2 divergence: both admit but required-ref sets differ.
  if (
    legacyCompared && !legacy.blocked && v2.status === "READY"
    && legacyRefSetHash !== v2RefSetHash
  ) {
    unexplainedDivergenceCodes.push("REQUIRED_REF_SET_DIVERGENCE");
  }

  const legacyRouteFp = input.legacyRoutePlan === undefined
    ? null
    : routeFingerprint(input.legacyRoutePlan);
  // Comparing only the v2 agents lets a missing legacy decision vanish, and an
  // empty legacy set compare nothing while still reporting "compared". The
  // comparison therefore walks the union of both agent sets, and only claims
  // to have compared when it examined at least one agent.
  let routeFingerprintCompared = false;
  if (
    input.legacyRoutePlan !== undefined && v2.postPlanRoutePlan !== null
    && legacyRouteFp !== null && v2RouteFp !== null
  ) {
    const legacyDecisions = routeDecisionsByAgent(input.legacyRoutePlan);
    const v2Decisions = routeDecisionsByAgent(v2.postPlanRoutePlan);
    if (legacyDecisions.size !== input.legacyRoutePlan.decisions.length) {
      unexplainedDivergenceCodes.push("LEGACY_ROUTE_DUPLICATE_AGENT");
    }
    if (v2Decisions.size !== v2.postPlanRoutePlan.decisions.length) {
      unexplainedDivergenceCodes.push("V2_ROUTE_DUPLICATE_AGENT");
    }
    const agents = [...new Set([...legacyDecisions.keys(), ...v2Decisions.keys()])]
      .sort((left, right) => left.localeCompare(right));
    for (const agent of agents) {
      const legacyRoute = legacyDecisions.get(agent);
      const v2Route = v2Decisions.get(agent);
      if (legacyRoute === undefined) {
        unexplainedDivergenceCodes.push(`LEGACY_V2_ROUTE_AGENT_MISSING_IN_LEGACY:${agent}`);
      } else if (v2Route === undefined) {
        unexplainedDivergenceCodes.push(`LEGACY_V2_ROUTE_AGENT_MISSING_IN_V2:${agent}`);
      } else if (legacyRoute !== v2Route) {
        unexplainedDivergenceCodes.push(`LEGACY_V2_ROUTE_DIVERGENCE:${agent}`);
      }
    }
    routeFingerprintCompared = agents.length > 0;
  }

  const isolationWriteCounts = probe.writeCounts();
  const observations = probe.observe();
  const authorityIsolation: WriterContextShadowAuthorityIsolationV0 = {
    schemaVersion: "shadow-authority-isolation-v0",
    bookId: input.bookId,
    runId: input.v2.runId,
    chapter: input.chapter,
    frozenInputHash: input.frozenInputHash,
    candidateHash: input.candidateHash,
    observedBoundaries: [...observations.observedBoundaries],
    chapterSpecAcceptance: observations.chapterSpecAcceptance,
    readyManifestWrite: observations.readyManifestWrite,
    archiveWrite: observations.archiveWrite,
    authorityMint: observations.authorityMint,
    runStateMutation: observations.runStateMutation,
  };

  // A watch-detected write never calls `noteWrite`, so `writeCounts()` alone
  // misses it. Both channels are consulted here, at the same point, or a
  // mutation the probe saw would reach the gate as a clean v2 result.
  const sideEffectObserved = SHADOW_ISOLATION_BOUNDARIES_V0.some(
    (boundary) => isolationWriteCounts[boundary] !== 0,
  ) || WRITER_CONTEXT_SHADOW_ISOLATION_FIELD_BOUNDARIES_V0.some(
    ([field]) => observations[field] === "WRITE_OBSERVED",
  );

  const blockerCodes = Object.freeze([
    ...new Set([
      ...legacy.blockerCodes,
      ...v2.blockerCodes,
      ...(sideEffectObserved ? ["SHADOW_SIDE_EFFECT_VIOLATION_V0"] : []),
    ]),
  ]);

  // An observed write invalidates the v2 result: the dual run left its lane.
  const v2Blocked = sideEffectObserved || v2.status !== "READY";

  const routePlanDiff: WriterContextShadowRoutePlanDiffV0 = {
    unexplainedDivergenceCodes: [...new Set(unexplainedDivergenceCodes)],
    postPlanConsistentWithSignals: v2.status === "READY" ? postPlanConsistentWithSignals : true,
    legacyRequiredRefSetHash: legacyRefSetHash,
    v2RequiredRefSetHash: v2RefSetHash,
    legacyBlocked,
    v2Blocked,
    legacyComparability: legacyCompared ? "COMPARED" : "UNAVAILABLE",
    v2Comparability: v2Compared && !sideEffectObserved ? "COMPARED" : "UNAVAILABLE",
    legacyRouteFingerprint: legacyRouteFp,
    v2RouteFingerprint: sideEffectObserved ? null : v2RouteFp,
    routeFingerprintCompared: sideEffectObserved ? false : routeFingerprintCompared,
  };

  return Object.freeze({
    legacyPromptHash: legacyCompared ? legacy.legacyPromptHash : null,
    legacyComponentHashes: legacyCompared ? legacy.componentHashes : null,
    v2BundleHash: v2Blocked ? null : v2.v2BundleHash,
    routeSignals: v2Blocked ? null : v2.routeSignals,
    blockerCodes,
    routePlanDiff,
    legacyBlocked,
    v2Blocked,
    isolationWriteCounts,
    authorityIsolation,
    compileResult: v2.compileResult,
  });
}

/**
 * SHADOW_PLAN bound to its LAUNCH parent and carrying the legacy compile
 * digest the dual run actually produced. Both bindings are what let the gate
 * refuse a ledger spliced together from unrelated stages.
 */
export function buildShadowPlanTelemetryV0(input: {
  readonly runId: string;
  readonly bookId: string;
  readonly chapter: number;
  readonly parentLaunchRecordHash: Sha256;
  readonly frozenInputHash: Sha256;
  readonly candidateHash: Sha256 | null;
  readonly legacyOutputHash: Sha256;
  readonly harness: ShadowHarnessResultV0;
  readonly blocker?: { readonly code: string; readonly detail: string } | null;
}): WriterContextShadowPlanTelemetryV0 {
  return buildWriterContextLaunchTelemetryV0({
    schemaVersion: "writer-context-launch-telemetry-v0",
    runId: input.runId,
    bookId: input.bookId,
    chapter: input.chapter,
    stage: "SHADOW_PLAN",
    mode: "SHADOW",
    parentLaunchRecordHash: input.parentLaunchRecordHash,
    frozenInputHash: input.frozenInputHash,
    candidateHash: input.candidateHash,
    compileHash: input.harness.v2BundleHash,
    legacyCompileHash: input.harness.legacyPromptHash,
    legacyOutputHash: input.legacyOutputHash,
    blocker: input.blocker ?? null,
  }) as WriterContextShadowPlanTelemetryV0;
}

export function buildShadowCompileTelemetryV0(input: {
  readonly runId: string;
  readonly bookId: string;
  readonly chapter: number;
  readonly parentLaunchRecordHash: Sha256;
  readonly parentPlanRecordHash: Sha256;
  readonly harness: ShadowHarnessResultV0;
}): WriterContextShadowCompileTelemetryV0 {
  return buildWriterContextLaunchTelemetryV0({
    schemaVersion: "writer-context-launch-telemetry-v0",
    runId: input.runId,
    bookId: input.bookId,
    chapter: input.chapter,
    stage: "SHADOW_COMPILE",
    mode: "SHADOW",
    parentLaunchRecordHash: input.parentLaunchRecordHash,
    parentPlanRecordHash: input.parentPlanRecordHash,
    legacyPromptHash: input.harness.legacyPromptHash,
    v2BundleHash: input.harness.v2BundleHash,
    routePlanDiff: input.harness.routePlanDiff,
    blockerCodes: [...input.harness.blockerCodes],
    authorityIsolation: input.harness.authorityIsolation,
  }) as WriterContextShadowCompileTelemetryV0;
}

/** Convenience empty legacy Composer input for Phase-1 guardrail fixtures. */
export function emptyShadowLegacyComposerInputV0(chapter = 1): ShadowLegacyComposerInputV0 {
  const state = emptyRuntimeState();
  return {
    state,
    plan: { frontmatter: { chapter, threadRefs: [] }, body: "" },
    atChapter: chapter,
    codex: [],
    readModel: {
      characters: [],
      hooks: [],
      secrets: [],
      summaries: [],
    },
    totalContextBudgetTokens: 6000,
  };
}

export { EMPTY_REF_SET_HASH };
