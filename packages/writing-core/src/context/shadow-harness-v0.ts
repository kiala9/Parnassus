import type {
  RoutePlan,
  RunProtocolFence,
  Sha256,
  TypedRouteSignalsV0,
  UnboundCompileResultV0,
  WriterContextShadowAuthorityIsolationV0,
  WriterContextShadowCompileTelemetryV0,
  WriterContextShadowRoutePlanDiffV0,
} from "@muses/writing-contracts";
import { emptyRuntimeState } from "@muses/writing-contracts";
import type { CodexEntry } from "@muses/writing-contracts";
import {
  canonicalJsonStringify,
  sha256CanonicalJson,
  type JsonValue,
} from "./canonical-json.js";
import { finalizeEmergencyPrompt } from "./emergency-prompt-receipt.js";
import type { CompileContextInput } from "../memory/compile.js";
import { compileContext } from "../memory/compile.js";
import type { NarrativeReadModel } from "../memory/read-model.js";
import {
  PHASE1_REQUIRED_PROJECTION_RENDERER_VERSION,
  compileRequiredCodexContext,
} from "../codex/required-codex-context.js";
import {
  compileWriterCodexContext,
  projectReaderSafeOptionalWriterCodex,
  type CompileWriterCodexContextArgs,
} from "../codex/writer-codex-context.js";
import {
  assessWriterContextMaterializationDryRunV0,
  type FrozenWriterContextMaterializationInputV0,
} from "./materialize-writer-context-v0.js";
import type { Immutable } from "./execution-context-v0.js";
import { buildWriterContextLaunchTelemetryV0 } from "../pipeline/writer-context-launch-v0.js";

const EMPTY_REF_SET_HASH = sha256CanonicalJson([] as unknown as JsonValue);

function emptyReadModelFromState(state: CompileContextInput["state"]): NarrativeReadModel {
  return {
    characters: state.characters ?? [],
    hooks: state.hooks ?? [],
    secrets: state.secrets ?? [],
    summaries: state.summaries ?? [],
  };
}

export interface ShadowHarnessLegacyInputV0 {
  readonly compileInput: CompileContextInput;
  readonly writerCodex: Omit<CompileWriterCodexContextArgs, "entries" | "atChapter" | "planText"> & {
    readonly entries?: readonly CodexEntry[];
    readonly planText?: string;
    readonly atChapter?: number;
  };
  readonly requiredEntryIds?: readonly string[];
  readonly codexEntries?: readonly CodexEntry[];
  /** Chapter used for legacy router-config route fingerprint. */
  readonly chapter?: number;
}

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

export interface ShadowPublicationSinksV0 {
  noteArchiveWrite(): void;
  noteReadyManifestWrite(): void;
  noteAuthorityMint(): void;
  noteRunStateMutation(): void;
  noteAcceptedChapterSpec(): void;
  counts(): ShadowHarnessSideEffectProbeV0;
}

export interface ShadowHarnessInputV0 {
  readonly legacy: ShadowHarnessLegacyInputV0;
  readonly v2: ShadowHarnessV2InputV0;
  readonly bookId: string;
  readonly chapter: number;
  readonly frozenInputHash: Sha256;
  readonly candidateHash: Sha256 | null;
  readonly publicationSinks?: ShadowPublicationSinksV0;
}

export interface ShadowHarnessSideEffectProbeV0 {
  readonly archiveWrites: number;
  readonly readyManifestWrites: number;
  readonly authorityMints: number;
  readonly runStateMutations: number;
  readonly acceptedChapterSpecs: number;
}

export interface ShadowHarnessResultV0 {
  readonly legacyPromptHash: Sha256;
  readonly v2BundleHash: Sha256 | null;
  readonly routeSignals: TypedRouteSignalsV0 | null;
  readonly blockerCodes: readonly string[];
  readonly routePlanDiff: WriterContextShadowRoutePlanDiffV0;
  readonly legacyBlocked: boolean;
  readonly v2Blocked: boolean;
  readonly sideEffects: ShadowHarnessSideEffectProbeV0;
  readonly authorityIsolation: WriterContextShadowAuthorityIsolationV0;
  readonly compileResult: UnboundCompileResultV0 | null;
}

export function createShadowPublicationSinksV0(): ShadowPublicationSinksV0 {
  const counts = {
    archiveWrites: 0,
    readyManifestWrites: 0,
    authorityMints: 0,
    runStateMutations: 0,
    acceptedChapterSpecs: 0,
  };
  return {
    noteArchiveWrite: () => { counts.archiveWrites += 1; },
    noteReadyManifestWrite: () => { counts.readyManifestWrites += 1; },
    noteAuthorityMint: () => { counts.authorityMints += 1; },
    noteRunStateMutation: () => { counts.runStateMutations += 1; },
    noteAcceptedChapterSpec: () => { counts.acceptedChapterSpecs += 1; },
    counts: () => Object.freeze({ ...counts }),
  };
}

function requiredRefSetHash(ids: readonly string[]): Sha256 {
  const sorted = [...ids].map((id) => id.trim()).filter((id) => id.length > 0).sort((a, b) => a.localeCompare(b));
  return sha256CanonicalJson(sorted as unknown as JsonValue);
}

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

export function legacyShadowRouteFingerprintV0(chapter: number): Sha256 {
  return sha256CanonicalJson({
    kind: "LEGACY_ROUTER_CONFIG",
    owner: "router-config",
    chapter,
  } as unknown as JsonValue);
}

function v2RouteFingerprint(postPlan: Immutable<RoutePlan> | null): Sha256 | null {
  if (postPlan === null) return null;
  return sha256CanonicalJson(postPlan as unknown as JsonValue);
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

/**
 * Legacy Composer hash chain: compileContext + Phase-1 required lane +
 * compileWriterCodexContext (+ emergency receipt). Pure: no IO.
 */
export function compileLegacyShadowHashChainV0(input: ShadowHarnessLegacyInputV0): {
  readonly legacyPromptHash: Sha256;
  readonly requiredRefSetHash: Sha256;
  readonly blocked: boolean;
  readonly blockerCodes: readonly string[];
  readonly chapter: number;
} {
  const atChapter = input.writerCodex.atChapter
    ?? input.compileInput.atChapter;
  const planText = input.writerCodex.planText
    ?? input.compileInput.plan.body;
  const codexEntries = input.codexEntries ?? input.writerCodex.entries ?? input.compileInput.codex ?? [];
  const requiredEntryIds = input.requiredEntryIds ?? [];
  const chapter = input.chapter ?? atChapter;

  const compiled = compileContext({
    ...input.compileInput,
    readModel: input.compileInput.readModel ?? emptyReadModelFromState(input.compileInput.state),
  });
  const required = compileRequiredCodexContext({
    entries: codexEntries,
    requiredEntryIds,
    atChapter,
    requiredCoreTokenCap: input.compileInput.budgetTokens ?? compiled.trace.budgetTokens,
    projectionRendererVersion: PHASE1_REQUIRED_PROJECTION_RENDERER_VERSION,
  });

  if (required.status === "BLOCKED") {
    const codes = required.blockers.map((blocker) => blocker.code);
    const resolved = required.blockers[0]?.resolvedRefIds ?? [];
    return Object.freeze({
      legacyPromptHash: sha256CanonicalJson({
        compiled,
        phase1: required,
      } as unknown as JsonValue),
      requiredRefSetHash: requiredRefSetHash(resolved),
      blocked: true,
      blockerCodes: Object.freeze([...codes]),
      chapter,
    });
  }

  const phase1 = required.phase1RequiredContext;
  const requiredIds = new Set(phase1.requiredProjections.map((projection) => projection.refId));
  const optionalCodex = projectReaderSafeOptionalWriterCodex(
    codexEntries.filter((entry) => !requiredIds.has(entry.id)),
  );
  const optionalBudget = Math.max(0, compiled.trace.budgetTokens - phase1.tokenStats.requiredTokens);
  const writerCodexContext = compileWriterCodexContext({
    entries: optionalCodex,
    planText,
    atChapter,
    totalBudgetTokens: optionalBudget,
    ...(input.writerCodex.outlineLinkedEntryIds !== undefined
      ? { outlineLinkedEntryIds: input.writerCodex.outlineLinkedEntryIds }
      : {}),
    ...(input.writerCodex.selectedEntryIds !== undefined
      ? {
          selectedEntryIds: input.writerCodex.selectedEntryIds.filter((id) => !requiredIds.has(id)),
        }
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
    legacyPromptHash: sha256CanonicalJson({
      compiled,
      writerCodexContext,
      phase1RequiredProjectionSetHash: phase1.requiredProjectionSetHash,
      emergencyReceipt: emergency.receipt,
    } as unknown as JsonValue),
    requiredRefSetHash: requiredRefSetHash([...requiredIds]),
    blocked: false,
    blockerCodes: Object.freeze([]),
    chapter,
  });
}

/**
 * Minimal dual-run shadow harness (Task 21 rework).
 * V2 path reuses production materializer dry-run assessment (same blockers).
 * Never publishes READY / archive / authority; sinks must stay at zero.
 */
function assessV2ShadowPathV0(v2: ShadowHarnessV2InputV0): {
  readonly status: "READY" | "BLOCKED";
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
      status: "BLOCKED",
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
  const sinks = input.publicationSinks ?? createShadowPublicationSinksV0();
  const legacy = compileLegacyShadowHashChainV0({
    ...input.legacy,
    chapter: input.legacy.chapter ?? input.chapter,
  });
  const v2 = assessV2ShadowPathV0(input.v2);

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
    v2RouteFp = v2RouteFingerprint(v2.postPlanRoutePlan);

    // Cross-path: both unblocked must agree on chapter identity in routing.
    if (!legacy.blocked && legacy.chapter !== v2.routeSignals.chapterNumber) {
      unexplainedDivergenceCodes.push("CHAPTER_ROUTE_MISMATCH");
    }
  }

  const v2RequiredRefSetHash = requiredRefSetHash(v2.requiredRefIds);
  // Genuine legacy-vs-v2 divergence: both admit but required-ref sets differ.
  if (!legacy.blocked && v2.status === "READY" && legacy.requiredRefSetHash !== v2RequiredRefSetHash) {
    unexplainedDivergenceCodes.push("REQUIRED_REF_SET_DIVERGENCE");
  }

  const legacyRouteFp = legacyShadowRouteFingerprintV0(legacy.chapter);
  const routePlanDiff: WriterContextShadowRoutePlanDiffV0 = {
    unexplainedDivergenceCodes: [...new Set(unexplainedDivergenceCodes)],
    postPlanConsistentWithSignals: v2.status === "BLOCKED" ? true : postPlanConsistentWithSignals,
    legacyRequiredRefSetHash: legacy.requiredRefSetHash,
    v2RequiredRefSetHash,
    legacyBlocked: legacy.blocked,
    v2Blocked: v2.status === "BLOCKED",
    legacyRouteFingerprint: legacyRouteFp,
    v2RouteFingerprint: v2RouteFp,
  };

  const sideEffects = sinks.counts();
  const authorityIsolation: WriterContextShadowAuthorityIsolationV0 = {
    schemaVersion: "shadow-authority-isolation-v0",
    bookId: input.bookId,
    runId: input.v2.runId,
    chapter: input.chapter,
    frozenInputHash: input.frozenInputHash,
    candidateHash: input.candidateHash,
    acceptedChapterSpec: false,
    readyManifestWritten: false,
    archiveWritten: false,
    authorityMinted: false,
    runStateMutated: false,
  };

  // If callers somehow exercised publication sinks during the dry-run, surface
  // that as a hard blocker rather than silently claiming isolation.
  if (
    sideEffects.archiveWrites !== 0
    || sideEffects.readyManifestWrites !== 0
    || sideEffects.authorityMints !== 0
    || sideEffects.runStateMutations !== 0
    || sideEffects.acceptedChapterSpecs !== 0
  ) {
    return Object.freeze({
      legacyPromptHash: legacy.legacyPromptHash,
      v2BundleHash: null,
      routeSignals: null,
      blockerCodes: Object.freeze(["SHADOW_SIDE_EFFECT_VIOLATION_V0"]),
      routePlanDiff: {
        unexplainedDivergenceCodes: [...routePlanDiff.unexplainedDivergenceCodes],
        postPlanConsistentWithSignals: routePlanDiff.postPlanConsistentWithSignals,
        legacyRequiredRefSetHash: routePlanDiff.legacyRequiredRefSetHash,
        v2RequiredRefSetHash: routePlanDiff.v2RequiredRefSetHash,
        legacyBlocked: legacy.blocked,
        v2Blocked: true,
        legacyRouteFingerprint: routePlanDiff.legacyRouteFingerprint,
        v2RouteFingerprint: null,
      },
      legacyBlocked: legacy.blocked,
      v2Blocked: true,
      sideEffects,
      authorityIsolation,
      compileResult: v2.compileResult,
    });
  }

  return Object.freeze({
    legacyPromptHash: legacy.legacyPromptHash,
    v2BundleHash: v2.status === "READY" ? v2.v2BundleHash : null,
    routeSignals: v2.status === "READY" ? v2.routeSignals : null,
    blockerCodes: Object.freeze([
      ...new Set([...legacy.blockerCodes, ...v2.blockerCodes]),
    ]),
    routePlanDiff,
    legacyBlocked: legacy.blocked,
    v2Blocked: v2.status === "BLOCKED",
    sideEffects,
    authorityIsolation,
    compileResult: v2.compileResult,
  });
}

export function buildShadowCompileTelemetryV0(input: {
  readonly runId: string;
  readonly bookId: string;
  readonly chapter: number;
  readonly harness: ShadowHarnessResultV0;
}): WriterContextShadowCompileTelemetryV0 {
  return buildWriterContextLaunchTelemetryV0({
    schemaVersion: "writer-context-launch-telemetry-v0",
    runId: input.runId,
    bookId: input.bookId,
    chapter: input.chapter,
    stage: "SHADOW_COMPILE",
    mode: "SHADOW",
    legacyPromptHash: input.harness.legacyPromptHash,
    v2BundleHash: input.harness.v2BundleHash,
    routePlanDiff: input.harness.routePlanDiff,
    blockerCodes: [...input.harness.blockerCodes],
    authorityIsolation: input.harness.authorityIsolation,
  }) as WriterContextShadowCompileTelemetryV0;
}

/** Convenience empty legacy plan/state for Phase-1 guardrail fixtures. */
export function emptyShadowLegacyCompileInputV0(chapter = 1): CompileContextInput {
  const state = emptyRuntimeState();
  return {
    state,
    plan: { frontmatter: { chapter, threadRefs: [] }, body: "" },
    atChapter: chapter,
    budgetTokens: 6000,
    readModel: emptyReadModelFromState(state),
  };
}

export { EMPTY_REF_SET_HASH };
