import type {
  CodexEntry,
  ResolvedRoute,
  RevisionRef,
  Sha256,
  ChapterSpecArtifactV2,
  UnboundMentionReportV0,
  ValidationSupportRegistryEnvelopeV0,
} from "@muses/writing-contracts";
import { sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import { buildMinimalWriterContextInputV0 } from "./minimal-writer-context-input-v0.js";
import {
  frozenResolvedRouteTokenV0,
  resolvedRouteFromFrozenTokenV0,
  type FrozenWriterContextMaterializationInputV0,
} from "./materialize-writer-context-v0.js";

/**
 * The ChapterSpec surface the frozen-input build actually reads.
 *
 * A FORMAL_CANARY run supplies an accepted artifact loaded through the
 * ChapterSpec owner, which is where acceptance authority lives. A SHADOW run
 * supplies an unaccepted projection. The build cannot tell the two apart and
 * must not try to: it is the caller that holds (or does not hold) authority.
 */
export interface FrozenWriterContextChapterSpecSourceV0 {
  readonly artifact: ChapterSpecArtifactV2;
  readonly unboundMentionReport: UnboundMentionReportV0;
  readonly validationSupportRegistry: ValidationSupportRegistryEnvelopeV0;
}

export interface FrozenWriterContextRouteAuthorityV0 {
  readonly routingPolicyVersion: Sha256;
  readonly routes: Readonly<Record<"planner" | "writer" | "reviser" | "auditor", ResolvedRoute>>;
}

/** One pinned reader-disclosure state, shaped like the artifact-commit read seam. */
export type FrozenWriterContextReaderStateV0 =
  | { readonly state: "ABSENT" }
  | { readonly state: "PRESENT"; readonly revision: RevisionRef; readonly value: unknown };

export interface FrozenWriterContextInputSourcesV0 {
  readonly bookId: string;
  readonly chapterSpec: FrozenWriterContextChapterSpecSourceV0;
  readonly routeAuthority: FrozenWriterContextRouteAuthorityV0;
  /** Current entry for a bound CodexUse; `undefined` means it is gone. */
  readonly resolveCodexEntry: (entityId: string) => CodexEntry | undefined;
  readonly readReaderDisclosureState: (factId: string) => FrozenWriterContextReaderStateV0;
}

function initialLedgerBaseV0(
  bookId: string,
  kind: "disclosure-ledger" | "character-knowledge",
): RevisionRef {
  const payload = { schemaVersion: `${kind}-base-v0`, bookId, entries: [] };
  return Object.freeze({
    authority: `pipeline:${bookId}:writer-context`,
    artifactId: `${kind}:${bookId}`,
    revision: "0",
    contentHash: sha256CanonicalJson(payload as unknown as JsonValue),
  });
}

/**
 * Build the frozen Writer-context materialization input from already-pinned
 * sources.
 *
 * Pure by construction: it reads no store, opens no file, mints no revision or
 * acceptance authority, and mutates no run state. Everything that could do any
 * of those things — loading the ChapterSpec, snapshotting routes, resolving a
 * Codex entry, reading a pinned reader-disclosure state — is supplied by the
 * caller, which is what lets a SHADOW dual run reach this build without going
 * anywhere near the accepted-artifact path.
 */
export function buildFrozenWriterContextMaterializationInputV0(
  sources: FrozenWriterContextInputSourcesV0,
): FrozenWriterContextMaterializationInputV0 {
  const accepted = sources.chapterSpec;
  const routeAuthority = sources.routeAuthority;
  const codexUse = accepted.artifact.spec.codexUses.length === 1
    ? accepted.artifact.spec.codexUses[0]
    : undefined;
  const codexEntry = codexUse === undefined
    ? undefined
    : sources.resolveCodexEntry(codexUse.entityId) ?? undefined;
  if (codexUse !== undefined && codexEntry === undefined) {
    throw Object.assign(
      new Error("STALE_CONTEXT: accepted Writer Codex entry is no longer available"),
      { code: "STALE_CONTEXT" as const },
    );
  }
  const readerState = codexEntry === undefined
    ? undefined
    : sources.readReaderDisclosureState(`fact:${codexEntry.id}:data.maxLevel`);
  const writerRoute = resolvedRouteFromFrozenTokenV0(
    frozenResolvedRouteTokenV0(routeAuthority.routes.writer),
  );
  const built = buildMinimalWriterContextInputV0({
    ...accepted,
    bundleId: `writer-bundle:${accepted.artifact.revision.contentHash}`,
    promptTemplateVersion: "writer-template-v0",
    modelRoute: frozenResolvedRouteTokenV0(writerRoute),
    auditorBundleId: `auditor-bundle:${accepted.artifact.revision.contentHash}`,
    auditorPromptTemplateVersion: "auditor-template-v0",
    auditorModelRoute: frozenResolvedRouteTokenV0(routeAuthority.routes.auditor),
    reviserBundleId: `reviser-bundle:${accepted.artifact.revision.contentHash}`,
    reviserPromptTemplateVersion: "reviser-template-v0",
    reviserModelRoute: frozenResolvedRouteTokenV0(routeAuthority.routes.reviser),
    codexEntry,
    ...(readerState?.state === "PRESENT"
      ? { readerDisclosureState: { readerStateRevision: readerState.revision, payload: readerState.value } }
      : {}),
  });
  return {
    runProtocolFence: {
      contextContractVersion: "writer-context-v0",
      routingPolicyVersion: routeAuthority.routingPolicyVersion,
      validationPolicyVersion: accepted.validationSupportRegistry.payload.registryVersion,
      persistenceProtocolVersion: "writer-context-cas-v0",
    },
    planningRoutePlan: {
      stage: "PLANNING" as const,
      ruleSetVersion: routeAuthority.routingPolicyVersion,
      decisions: [{
        agent: "planner" as const,
        route: frozenResolvedRouteTokenV0(routeAuthority.routes.planner),
        reasons: ["runtime-owned-route"],
      }],
    },
    repeatableReadBases: {
      disclosureLedgerBaseRevision: initialLedgerBaseV0(sources.bookId, "disclosure-ledger"),
      characterKnowledgeBaseRevision: initialLedgerBaseV0(sources.bookId, "character-knowledge"),
      manuscriptSnapshotRevision: accepted.artifact.planningInputSnapshot,
    },
    compileInput: built.compileInput,
    frozenCandidateSet: built.frozenCandidateSet,
    writerBundleId: `writer-bundle:${accepted.artifact.revision.contentHash}`,
    auditorBundleId: `auditor-bundle:${accepted.artifact.revision.contentHash}`,
    reviserBundleId: `reviser-bundle:${accepted.artifact.revision.contentHash}`,
    projectionAuditSnapshot: built.projectionAuditSnapshot,
    machineTokenAuthorityHash: built.machineTokenAuthorityHash,
    promptTemplateVersion: "writer-template-v0",
    auditorPromptTemplateVersion: "auditor-template-v0",
    reviserPromptTemplateVersion: "reviser-template-v0",
    validators: built.validators,
    ...(built.codexEntryPin === undefined ? {} : { codexEntryPin: built.codexEntryPin }),
  };
}
