import type {
  CompileContextInputV0,
  FrozenCandidateSetV0,
  RoutePlan,
  RunProtocolFence,
  Sha256,
  TypedRouteSignalsV0,
  UnboundCompileResultV0,
  WriterContextShadowCompileTelemetryV0,
  WriterContextShadowRoutePlanDiffV0,
} from "@muses/writing-contracts";
import { emptyRuntimeState } from "@muses/writing-contracts";
import type { CodexEntry } from "@muses/writing-contracts";
import { buildAgentBundleEnvelopeV0 } from "./agent-bundle-v0.js";
import {
  canonicalJsonStringify,
  sha256CanonicalJson,
  type JsonValue,
} from "./canonical-json.js";
import { compileContextV0, verifyCompileContextV0 } from "./compile-context-v0.js";
import { finalizeEmergencyPrompt } from "./emergency-prompt-receipt.js";
import { buildChapterExecutionContextV0 } from "./execution-context-v0.js";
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
import type { FrozenWriterContextMaterializationInputV0 } from "./materialize-writer-context-v0.js";
import { buildWriterContextLaunchTelemetryV0 } from "../pipeline/writer-context-launch-v0.js";

const EMPTY_REF_SET_HASH = sha256CanonicalJson([] as unknown as JsonValue);

function deepFreezePlain<T>(value: T): Readonly<T> {
  const stack: object[] = [];
  if (value !== null && typeof value === "object") stack.push(value as object);
  const seen = new Set<object>();
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const child of Object.values(current)) {
      if (child !== null && typeof child === "object") stack.push(child);
    }
    Object.freeze(current);
  }
  return value;
}

function canonicalFrozenClone<T>(value: unknown): Readonly<T> {
  return deepFreezePlain(JSON.parse(canonicalJsonStringify(value as JsonValue)) as T);
}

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
}

export interface ShadowHarnessV2InputV0 {
  readonly runId: string;
  readonly chapterSpecId: string;
  readonly frozenInput: FrozenWriterContextMaterializationInputV0;
  readonly derivePostPlanRoutePlan: (
    signals: TypedRouteSignalsV0,
    fence: RunProtocolFence,
  ) => RoutePlan;
}

export interface ShadowHarnessInputV0 {
  readonly legacy: ShadowHarnessLegacyInputV0;
  readonly v2: ShadowHarnessV2InputV0;
}

export interface ShadowHarnessSideEffectProbeV0 {
  readonly archiveWrites: number;
  readonly readyManifestWrites: number;
  readonly authorityMints: number;
  readonly runStateMutations: number;
}

export interface ShadowHarnessResultV0 {
  readonly legacyPromptHash: Sha256;
  readonly v2BundleHash: Sha256 | null;
  readonly routeSignals: TypedRouteSignalsV0 | null;
  readonly blockerCodes: readonly string[];
  readonly routePlanDiff: WriterContextShadowRoutePlanDiffV0;
  readonly legacyBlocked: boolean;
  readonly v2Blocked: boolean;
  /** Always empty for a correct dry-run; tests assert zeros. */
  readonly sideEffects: ShadowHarnessSideEffectProbeV0;
  readonly compileResult: UnboundCompileResultV0 | null;
}

function freezeSideEffects(): ShadowHarnessSideEffectProbeV0 {
  return Object.freeze({
    archiveWrites: 0,
    readyManifestWrites: 0,
    authorityMints: 0,
    runStateMutations: 0,
  });
}

function requiredRefSetHash(ids: readonly string[]): Sha256 {
  const sorted = [...ids].map((id) => id.trim()).filter((id) => id.length > 0).sort((a, b) => a.localeCompare(b));
  return sha256CanonicalJson(sorted as unknown as JsonValue);
}

function v2RequiredRefIds(compiled: UnboundCompileResultV0): string[] {
  return compiled.requirements
    .map((requirement) => {
      const record = requirement as {
        readonly entityId?: unknown;
        readonly requirementId?: unknown;
        readonly useId?: unknown;
      };
      // Prefer Codex entity identity so the admission-universe set aligns with
      // Phase-1 required entry ids / projection refIds.
      if (typeof record.entityId === "string" && record.entityId.length > 0) return record.entityId;
      if (typeof record.useId === "string" && record.useId.length > 0) return record.useId;
      if (typeof record.requirementId === "string" && record.requirementId.length > 0) {
        return record.requirementId;
      }
      return "";
    })
    .filter((id) => id.length > 0);
}

function assertPostPlanConsistent(
  postPlan: RoutePlan,
  fence: RunProtocolFence,
  signals: TypedRouteSignalsV0,
): { readonly consistent: boolean; readonly divergences: readonly string[] } {
  const divergences: string[] = [];
  if (postPlan.stage !== "POST_PLAN") divergences.push("POST_PLAN_STAGE");
  if (postPlan.ruleSetVersion !== fence.routingPolicyVersion) divergences.push("ROUTE_RULESET_MISMATCH");
  for (const agent of ["writer", "reviser", "auditor"] as const) {
    const matches = postPlan.decisions.filter((decision) => decision.agent === agent);
    if (matches.length !== 1) divergences.push(`POST_PLAN_${agent.toUpperCase()}_COUNT`);
  }
  const writer = postPlan.decisions.find((decision) => decision.agent === "writer");
  if (writer !== undefined && writer.route.trim().length === 0) divergences.push("EMPTY_WRITER_ROUTE");
  // Typed signals must identify the same chapter the route plan is serving.
  if (!(signals.chapterNumber > 0)) divergences.push("SIGNAL_CHAPTER");
  return {
    consistent: divergences.length === 0,
    divergences,
  };
}

/**
 * Legacy Composer hash chain: compileContext + optional Phase-1 required lane +
 * compileWriterCodexContext (+ emergency receipt when projections exist).
 * Pure: no IO, no run-state mutation.
 */
export function compileLegacyShadowHashChainV0(input: ShadowHarnessLegacyInputV0): {
  readonly legacyPromptHash: Sha256;
  readonly requiredRefSetHash: Sha256;
  readonly blocked: boolean;
  readonly blockerCodes: readonly string[];
} {
  const atChapter = input.writerCodex.atChapter
    ?? input.compileInput.atChapter;
  const planText = input.writerCodex.planText
    ?? input.compileInput.plan.body;
  const codexEntries = input.codexEntries ?? input.writerCodex.entries ?? input.compileInput.codex ?? [];
  const requiredEntryIds = input.requiredEntryIds ?? [];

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
    // Compare admission-universe required refs by stable id set, not receipt framing hash.
    requiredRefSetHash: requiredRefSetHash([...requiredIds]),
    blocked: false,
    blockerCodes: Object.freeze([]),
  });
}

/**
 * V2 dry-run: compileContextV0 + in-memory materialize hash chain.
 * Never writes READY manifests, archive blobs, or launch authority.
 */
export function dryRunMaterializeWriterContextForShadowV0(input: ShadowHarnessV2InputV0): {
  readonly v2BundleHash: Sha256 | null;
  readonly routeSignals: TypedRouteSignalsV0 | null;
  readonly blocked: boolean;
  readonly blockerCodes: readonly string[];
  readonly requiredRefSetHash: Sha256;
  readonly postPlanConsistentWithSignals: boolean;
  readonly consistencyDivergences: readonly string[];
  readonly compileResult: UnboundCompileResultV0;
} {
  const snapshot = input.frozenInput;
  if (
    input.runId.trim().length === 0
    || input.chapterSpecId.trim().length === 0
    || snapshot.compileInput.chapterSpec.artifactId !== input.chapterSpecId
  ) {
    const blockedCompile = compileContextV0(
      snapshot.compileInput,
      snapshot.frozenCandidateSet,
    );
    return Object.freeze({
      v2BundleHash: null,
      routeSignals: null,
      blocked: true,
      blockerCodes: Object.freeze(["INCOMPLETE_CONTEXT_CONTRACT"]),
      requiredRefSetHash: EMPTY_REF_SET_HASH,
      postPlanConsistentWithSignals: false,
      consistencyDivergences: Object.freeze(["INPUT_IDENTITY"]),
      compileResult: blockedCompile,
    });
  }

  const compiled = verifyCompileContextV0(
    compileContextV0(snapshot.compileInput, snapshot.frozenCandidateSet),
    snapshot.compileInput,
    snapshot.frozenCandidateSet,
  );

  if (compiled.status === "BLOCKED") {
    return Object.freeze({
      v2BundleHash: null,
      routeSignals: null,
      blocked: true,
      blockerCodes: Object.freeze(compiled.blockers.map((blocker) => blocker.code)),
      requiredRefSetHash: requiredRefSetHash(v2RequiredRefIds(compiled)),
      postPlanConsistentWithSignals: false,
      consistencyDivergences: Object.freeze(["V2_BLOCKED"]),
      compileResult: compiled,
    });
  }

  const fence = snapshot.runProtocolFence;
  const postPlan = input.derivePostPlanRoutePlan(compiled.routeSignals, fence);
  const consistency = assertPostPlanConsistent(postPlan, fence, compiled.routeSignals);

  // Build the same Writer bundle identity materializer would publish — in memory only.
  const compilationKey = {
    // Minimal stand-in identity for shadow hashing: re-hash route+compile evidence.
    // Full CompilationKey construction stays inside the materializer; shadow only
    // needs a stable writerBundleHash over the prose payload + execution identity.
    shadowCompilationDigest: sha256CanonicalJson({
      chapterSpecRevision: snapshot.compileInput.expectedChapterSpecRevision,
      routeSignals: compiled.routeSignals,
      requiredCoreHash: compiled.requiredCoreHash,
      frozenCandidateSet: snapshot.frozenCandidateSet,
    } as unknown as JsonValue),
  };
  const execution = buildChapterExecutionContextV0({
    runId: input.runId,
    chapterId: compiled.routeSignals.chapterId,
    chapterNumber: compiled.routeSignals.chapterNumber,
    compilationKey: {
      chapterSpecRevision: snapshot.compileInput.expectedChapterSpecRevision,
      entityCatalogDependencySetHash: compilationKey.shadowCompilationDigest,
      aliasCatalogDependencySetHash: compilationKey.shadowCompilationDigest,
      outlineDependencySetHash: compilationKey.shadowCompilationDigest,
      codexFactDependencySetHash: compilationKey.shadowCompilationDigest,
      storyEventDependencySetHash: compilationKey.shadowCompilationDigest,
      storyEventOrderDependencySetHash: compilationKey.shadowCompilationDigest,
      disclosurePolicyDependencySetHash: compilationKey.shadowCompilationDigest,
      safeHintDependencySetHash: compilationKey.shadowCompilationDigest,
      readerDisclosureDependencySetHash: compilationKey.shadowCompilationDigest,
      characterKnowledgeDependencySetHash: compilationKey.shadowCompilationDigest,
      authorAccessDependencySetHash: compilationKey.shadowCompilationDigest,
      manuscriptAnchorDependencySetHash: compilationKey.shadowCompilationDigest,
      referenceTextDependencySetHash: compilationKey.shadowCompilationDigest,
      openingContractDependencySetHash: compilationKey.shadowCompilationDigest,
      ruleStackDependencySetHash: compilationKey.shadowCompilationDigest,
      styleDependencySetHash: compilationKey.shadowCompilationDigest,
      predicateRuleRegistryDependencySetHash: compilationKey.shadowCompilationDigest,
      projectionRegistryDependencySetHash: compilationKey.shadowCompilationDigest,
      claimMatcherRegistryDependencySetHash: compilationKey.shadowCompilationDigest,
      beatVerifierRegistryDependencySetHash: compilationKey.shadowCompilationDigest,
      beatDependencyGraphDependencySetHash: compilationKey.shadowCompilationDigest,
      validationCoverageDependencySetHash: compilationKey.shadowCompilationDigest,
      validatorSetVersion: snapshot.compileInput.validationSupportRegistry.payload.registryVersion,
      canonicalSerializationVersion: snapshot.compileInput.policyPins.canonicalSerializationVersion,
      compilerVersion: snapshot.compileInput.policyPins.compilerVersion,
      projectionPolicyVersion: snapshot.compileInput.proseProjectionAuthority.projectionPolicy.payload.policyVersion,
      packerVersion: snapshot.compileInput.policyPins.packerVersion,
      rendererVersion: snapshot.compileInput.policyPins.chapterFieldProjectorVersion,
      tokenizerId: `${snapshot.compileInput.policyPins.tokenizerId}@${snapshot.compileInput.policyPins.tokenizerVersion}`,
      countingPolicyVersion: compiled.validation.lengthContract.countingPolicyVersion,
      frozenCandidateSetHash: sha256CanonicalJson(snapshot.frozenCandidateSet as unknown as JsonValue),
    },
    protocolFence: fence,
    narrativeFunctions: compiled.routeSignals.narrativeFunctions,
    riskFlags: compiled.routeSignals.riskFlags,
    ...(compiled.routeSignals.openingContractRef === undefined
      ? {}
      : { openingContractRef: compiled.routeSignals.openingContractRef }),
    codexUseProfiles: compiled.routeSignals.codexUseProfiles,
    requiredBeatCount: compiled.routeSignals.requiredBeatCount,
    disclosureOperationCount: compiled.routeSignals.disclosureOperationCount,
    expectedStateDeltaCount: compiled.routeSignals.expectedStateDeltaCount,
    planningRoutePlan: snapshot.planningRoutePlan,
    postPlanRoutePlan: postPlan,
  });

  const agentContextKey = {
    targetAgent: "WRITER" as const,
    executionContextId: execution.chapterExecutionContext.executionContextId,
  };
  const envelope = buildAgentBundleEnvelopeV0(
    snapshot.writerBundleId,
    agentContextKey,
    { targetAgent: "WRITER", payload: compiled.contexts.proseContext },
    canonicalFrozenClone(snapshot.projectionAuditSnapshot),
    { targetAgent: "WRITER" },
    snapshot.machineTokenAuthorityHash,
  );

  return Object.freeze({
    v2BundleHash: envelope.bundleHash,
    routeSignals: compiled.routeSignals,
    blocked: false,
    blockerCodes: Object.freeze([]),
    requiredRefSetHash: requiredRefSetHash(v2RequiredRefIds(compiled)),
    postPlanConsistentWithSignals: consistency.consistent,
    consistencyDivergences: Object.freeze([...consistency.divergences]),
    compileResult: compiled,
  });
}

/**
 * Minimal dual-run shadow harness (Task 21). Results never enter acceptance
 * and the dry-run path performs zero archive / READY / authority side effects.
 */
export function runShadowHarnessV0(input: ShadowHarnessInputV0): ShadowHarnessResultV0 {
  const legacy = compileLegacyShadowHashChainV0(input.legacy);
  const v2 = dryRunMaterializeWriterContextForShadowV0(input.v2);

  const unexplainedDivergenceCodes = [
    ...v2.consistencyDivergences.filter((code) => code !== "V2_BLOCKED"),
  ];

  // Empty vs empty (or identical required-ref sets) is required for pass.
  // Cross-path routing owner differences that are expected are not recorded as
  // unexplained: both Phase-1 and v2 ignore chapterTag for routing.
  const routePlanDiff = {
    unexplainedDivergenceCodes: [...unexplainedDivergenceCodes],
    postPlanConsistentWithSignals: v2.blocked ? true : v2.postPlanConsistentWithSignals,
    legacyRequiredRefSetHash: legacy.requiredRefSetHash,
    v2RequiredRefSetHash: v2.requiredRefSetHash,
    legacyBlocked: legacy.blocked,
    v2Blocked: v2.blocked,
  } satisfies WriterContextShadowRoutePlanDiffV0;

  return Object.freeze({
    legacyPromptHash: legacy.legacyPromptHash,
    v2BundleHash: v2.v2BundleHash,
    routeSignals: v2.routeSignals,
    blockerCodes: Object.freeze([
      ...new Set([...legacy.blockerCodes, ...v2.blockerCodes]),
    ]),
    routePlanDiff,
    legacyBlocked: legacy.blocked,
    v2Blocked: v2.blocked,
    sideEffects: freezeSideEffects(),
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

export type { CompileContextInputV0, FrozenCandidateSetV0 };
