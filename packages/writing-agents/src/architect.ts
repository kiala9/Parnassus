/**
 * ArchitectAgent — builds book foundation (V1 five-section or V2 four-section).
 *
 * Omitted foundationVersion: legacy V1 compatibility
 *   story_frame / volume_map / roles / book_rules / pending_hooks
 *
 * Explicit foundationVersion 1 preserves the legacy five-section parser/output:
 *   story_frame / volume_map / roles / book_rules / pending_hooks
 */

import type {
  AgentName,
  ArchitectOpeningContract,
  ArchitectCodexEntries,
  FoundationDraftV2,
  SynopsisCoverage,
  SynopsisSubmission,
  StoryFrameDocumentV2,
} from "@muses/writing-contracts";
import {
  ArchitectCodexEntriesSchema,
  ArchitectOpeningContractSchema,
  FoundationDraftV2Schema,
  StoryFrameSubmissionSchema,
  STORY_FRAME_CARD_FIELDS,
  StoryFrameDocumentV2Schema,
  isCompleteStoryFrameDocument,
} from "@muses/writing-contracts";
import type {
  StoryFrameCardId,
  StoryFrameSemanticTarget,
} from "@muses/writing-contracts";
import type {
  AgentContext,
  AgentMessage,
  AgentToolLoopToolResult,
  SettledField,
} from "@muses/writing-core";
import {
  createToolFieldTracker,
  describeToolCalls,
  runToolLoop,
} from "@muses/writing-core";
import {
  ARCHITECT_SECTION_ORDER,
  SECTION_BY_TOOL_NAME,
  TOOL_NAME_BY_SECTION,
  architectTools,
  foundationAssemblyToValidationResult,
  renderToolOutcome,
  runTool,
  toPiAiTool,
  type ArchitectSectionName,
  type FoundationDraftParts,
  type ToolError,
} from "@muses/writing-tools";
import {
  ArchitectToolsUnsupportedError,
  apiSupportsTools,
} from "./architect-tool-capability.js";
import {
  parseHookDocument,
  parseStoryFrameDocumentV2,
  parseVolumeMapDocument,
  serializeHookDocument,
  serializeVolumeMapDocument,
} from "@muses/writing-formats";
import { loadPrompt, type LoadedPrompt } from "@muses/writing-prompts";
import { BaseAgent, extractSection } from "./base.js";
import {
  SectionBoundaryDetector,
  type EditableField,
  type SectionBoundaryDetectorCallbacks,
  type ResumeState,
} from "./section-boundary-detector.js";
import {
  assertArchitectPendingHooksInvariants,
  assertArchitectVolumeMapInvariants,
  tryCompleteCodexEntriesSection,
  tryCompletePendingHooksSection,
  tryCompleteStoryFrameSection,
  tryCompleteVolumeMapSection,
} from "./architect-section-complete.js";
import {
  validateArchitectFoundationV2,
  ArchitectValidationError,
  projectArchitectRolesFromCodex,
  projectArchitectBookRulesFromCodex,
} from "./architect-v2-validation.js";

export type ArchitectFoundationVersion = 1 | 2;

/**
 * Structured Foundation Brief handoff. This deliberately lives beside the
 * Architect input rather than importing desktop session types: Architect sees
 * only a transport-safe contract, not the mutable interview state.
 */
export type FoundationContractDecisionRef =
  | { readonly kind: 'anchor'; readonly key: string }
  | { readonly kind: 'supplemental'; readonly id: string };

export interface FoundationContractCard {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly consequence?: string;
  readonly slotId?: string;
}

export interface FoundationContractFusionProvenance {
  readonly generation: number;
  readonly sourceOptions: FoundationContractCard[];
  readonly strategy: string;
  readonly instruction?: string;
}

export interface FoundationContractDecision {
  readonly ref: FoundationContractDecisionRef;
  readonly label: string;
  /**
   * Skipped remains readable for persisted legacy contracts. New contract
   * creation excludes it and the prompt serializer removes it at runtime.
   */
  readonly status: 'answered' | 'custom' | 'na' | 'skipped';
  readonly option?: FoundationContractCard;
  readonly customText?: string;
  readonly fusion?: FoundationContractFusionProvenance;
}

export interface FoundationContractSupplement {
  readonly decisionRef: FoundationContractDecisionRef;
  readonly text: string;
  readonly status: 'self_contained' | 'grounded';
  readonly evidenceRefs: Array<{
    readonly artifactId: string;
    readonly revision: number;
    readonly contentHash: string;
    readonly excerptHash: string;
  }>;
}

export interface FoundationContractDerivedClaim {
  readonly text: string;
  readonly decisionRefs: FoundationContractDecisionRef[];
}

export interface FoundationContractAcceptedRisk {
  readonly id: string;
  readonly kind:
    | 'contradiction'
    | 'unsupported_bridge'
    | 'serialization_gap'
    | 'terminal_gap';
  readonly statement: string;
  readonly decisionRefs: FoundationContractDecisionRef[];
  readonly severity: 'watch' | 'blocking';
  readonly missingInformation?: string;
  readonly disposition: {
    readonly kind: 'accept_risk';
    readonly note?: string;
    readonly disposedAt: string;
  };
}

/**
 * A weak link the author deliberately delegated via `mark_non_blocking`: it
 * does not gate the Brief, but it is NOT canon either. Architect may fill the
 * gap freely within the confirmed decisions; the entry stays separate from
 * acceptedRisks so the two dispositions never blur in the handoff.
 */
export interface FoundationContractDeferredDecision {
  readonly id: string;
  readonly kind:
    | 'contradiction'
    | 'unsupported_bridge'
    | 'serialization_gap'
    | 'terminal_gap';
  readonly statement: string;
  readonly decisionRefs: FoundationContractDecisionRef[];
  readonly missingInformation?: string;
  readonly disposition: {
    readonly kind: 'mark_non_blocking';
    readonly note?: string;
    readonly disposedAt: string;
  };
}

export interface FoundationContractV1 {
  readonly version: 1;
  readonly canonicalDecisions: FoundationContractDecision[];
  readonly groundedSupplements: FoundationContractSupplement[];
  readonly derivedSynthesis: {
    readonly projectDefinition: FoundationContractDerivedClaim;
    readonly coherenceClaims: FoundationContractDerivedClaim[];
    readonly serializationLogic: {
      readonly repeatableLoop: FoundationContractDerivedClaim;
      readonly escalationPath: FoundationContractDerivedClaim;
      readonly oppositionPressure?: FoundationContractDerivedClaim;
      readonly costPropagation?: FoundationContractDerivedClaim;
    };
    readonly terminalPromise: FoundationContractDerivedClaim;
  };
  readonly acceptedRisks: FoundationContractAcceptedRisk[];
  /**
   * Optional for backward compatibility: contracts persisted before the
   * delegation handoff existed simply omit this region.
   */
  readonly deferredCreativeDecisions?: FoundationContractDeferredDecision[];
  readonly negativePreferences: string[];
  readonly unresolved: string[];
  readonly provenance: {
    readonly briefId: string;
    readonly revision: number;
    /** Exact Foundation Brief artifact hash paired with this contract. */
    readonly contentHash: string;
    readonly basisFingerprint: string;
    readonly createdAt: string;
  };
}

/**
 * Treat Foundation transport data as untrusted at the final prompt boundary.
 * In particular, older persisted contracts may still carry an
 * `excerptSnapshot` despite the current type; serialize only the canonical
 * contract shape and audit hashes, never unknown evidence fields.
 */
function foundationContractPromptPayload(contract: FoundationContractV1) {
  const decisionKey = (ref: FoundationContractDecisionRef) =>
    ref.kind === "anchor" ? "anchor:" + ref.key : "supplemental:" + ref.id;
  // Runtime persisted contracts can predate the narrowed type. Drop a skipped
  // supplemental prompt outright, together with any dependent transport data,
  // rather than letting its model-authored question text regain canon status.
  const persistedCanonicalDecisions = contract.canonicalDecisions
    .filter((value) =>
      value.status === "answered" || value.status === "custom" || value.status === "na");
  const knownSupplementalIds = new Set(
    contract.canonicalDecisions.flatMap((value) =>
      value.ref.kind === "supplemental" ? [value.ref.id] : []),
  );
  const supplementalAliases = new Map<string, string>();
  let supplementalOrdinal = 0;
  for (const decision of persistedCanonicalDecisions) {
    if (decision.ref.kind !== "supplemental" || supplementalAliases.has(decision.ref.id)) {
      continue;
    }
    supplementalOrdinal += 1;
    supplementalAliases.set(
      decision.ref.id,
      "supplemental-" + String(supplementalOrdinal).padStart(2, "0"),
    );
  }
  const decisionRef = (ref: FoundationContractDecisionRef) => {
    if (ref.kind === "anchor") return { kind: "anchor" as const, key: ref.key };
    const alias = supplementalAliases.get(ref.id);
    if (!alias) {
      throw new Error("Foundation Contract prompt cannot route an unknown supplemental decision");
    }
    return { kind: "supplemental" as const, id: alias };
  };
  const card = (value: FoundationContractCard) => ({
    label: value.label,
    description: value.description,
    ...(value.consequence ? { consequence: value.consequence } : {}),
  });
  const fusion = (value: FoundationContractFusionProvenance) => ({
    generation: value.generation,
    sourceOptions: value.sourceOptions.map(card),
    strategy: value.strategy,
    ...(value.instruction ? { instruction: value.instruction } : {}),
  });
  const decision = (value: FoundationContractDecision) => {
    const isAnswered = value.status === "answered";
    const isCustom = value.status === "custom";
    const ref = decisionRef(value.ref);
    return {
      ref,
      // Persisted pre-isolation contracts used model-authored supplemental
      // question wording as the decision label. The prompt needs only a stable
      // host label for that Canon decision, never the question text itself.
      label: ref.kind === "supplemental"
        ? "补充决定 " + ref.id.slice("supplemental-".length)
        : value.label,
      status: value.status,
      ...(isAnswered && value.option ? { option: card(value.option) } : {}),
      ...(isCustom && value.customText ? { customText: value.customText } : {}),
      ...(isAnswered && value.fusion ? { fusion: fusion(value.fusion) } : {}),
    };
  };
  const canonicalDecisions = persistedCanonicalDecisions.map(decision);
  const canonicalDecisionKeys = new Set(
    persistedCanonicalDecisions.map((value) => decisionKey(value.ref)),
  );
  const canonicalSupplementDecisionKeys = new Set(
    persistedCanonicalDecisions
      .filter((value) => value.status !== "na")
      .map((value) => decisionKey(value.ref)),
  );
  const hasCanonicalRefs = (refs: readonly FoundationContractDecisionRef[]) =>
    refs.every((ref) => canonicalDecisionKeys.has(decisionKey(ref)));
  const claim = (value: FoundationContractDerivedClaim) => ({
    text: value.text,
    decisionRefs: value.decisionRefs.map(decisionRef),
  });
  const safeClaim = (value: FoundationContractDerivedClaim) =>
    hasCanonicalRefs(value.decisionRefs) ? claim(value) : undefined;
  const projectDefinition = safeClaim(contract.derivedSynthesis.projectDefinition);
  const repeatableLoop = safeClaim(contract.derivedSynthesis.serializationLogic.repeatableLoop);
  const escalationPath = safeClaim(contract.derivedSynthesis.serializationLogic.escalationPath);
  const oppositionPressure = contract.derivedSynthesis.serializationLogic.oppositionPressure
    ? safeClaim(contract.derivedSynthesis.serializationLogic.oppositionPressure)
    : undefined;
  const costPropagation = contract.derivedSynthesis.serializationLogic.costPropagation
    ? safeClaim(contract.derivedSynthesis.serializationLogic.costPropagation)
    : undefined;
  const terminalPromise = safeClaim(contract.derivedSynthesis.terminalPromise);
  const anonymousSupplementalAliases = new Map<string, string>();
  const anonymousSupplementalAlias = (rawId: string): string => {
    const existing = anonymousSupplementalAliases.get(rawId);
    if (existing) return existing;
    const alias = "supplemental-unresolved-"
      + String(anonymousSupplementalAliases.size + 1).padStart(2, "0");
    anonymousSupplementalAliases.set(rawId, alias);
    return alias;
  };
  const unresolved = contract.unresolved.map((value) => {
    const isSupplementalComment = value.startsWith("supplemental:");
    const rawId = isSupplementalComment
      ? value.slice("supplemental:".length)
      : value;
    const alias = supplementalAliases.get(rawId);
    if (alias) return isSupplementalComment ? "supplemental:" + alias : alias;
    // Legacy contracts can retain a skipped supplemental identifier in
    // unresolved. It is not canonical, so give it a deterministic host alias
    // rather than relaying its model-authored ID to Architect.
    if (isSupplementalComment || knownSupplementalIds.has(rawId)) {
      return anonymousSupplementalAlias(rawId);
    }
    return value;
  });
  return {
    version: contract.version,
    canonicalDecisions,
    groundedSupplements: contract.groundedSupplements
      .filter((supplement) =>
        canonicalSupplementDecisionKeys.has(decisionKey(supplement.decisionRef)))
      .map((supplement) => ({
      decisionRef: decisionRef(supplement.decisionRef),
      text: supplement.text,
      status: supplement.status,
      evidenceRefs: supplement.evidenceRefs.map((evidence) => ({
        artifactId: evidence.artifactId,
        revision: evidence.revision,
        contentHash: evidence.contentHash,
        excerptHash: evidence.excerptHash,
      })),
      })),
    derivedSynthesis: {
      ...(projectDefinition ? { projectDefinition } : {}),
      coherenceClaims: contract.derivedSynthesis.coherenceClaims
        .flatMap((value) => {
          const safe = safeClaim(value);
          return safe ? [safe] : [];
        }),
      serializationLogic: {
        ...(repeatableLoop ? { repeatableLoop } : {}),
        ...(escalationPath ? { escalationPath } : {}),
        ...(oppositionPressure
          ? { oppositionPressure }
          : {}),
        ...(costPropagation
          ? { costPropagation }
          : {}),
      },
      ...(terminalPromise ? { terminalPromise } : {}),
    },
    acceptedRisks: contract.acceptedRisks
      .filter((risk) => hasCanonicalRefs(risk.decisionRefs))
      .map((risk) => ({
      id: risk.id,
      kind: risk.kind,
      statement: risk.statement,
      decisionRefs: risk.decisionRefs.map(decisionRef),
      severity: risk.severity,
      ...(risk.missingInformation ? { missingInformation: risk.missingInformation } : {}),
      disposition: {
        kind: risk.disposition.kind,
        ...(risk.disposition.note ? { note: risk.disposition.note } : {}),
        disposedAt: risk.disposition.disposedAt,
      },
      })),
    ...(contract.deferredCreativeDecisions?.length
      ? {
          deferredCreativeDecisions: contract.deferredCreativeDecisions
            .filter((decision) => hasCanonicalRefs(decision.decisionRefs))
            .map((decision) => ({
            id: decision.id,
            kind: decision.kind,
            statement: decision.statement,
            decisionRefs: decision.decisionRefs.map(decisionRef),
            ...(decision.missingInformation
              ? { missingInformation: decision.missingInformation }
              : {}),
            disposition: {
              kind: decision.disposition.kind,
              ...(decision.disposition.note ? { note: decision.disposition.note } : {}),
              disposedAt: decision.disposition.disposedAt,
            },
            })),
        }
      : {}),
    negativePreferences: [...contract.negativePreferences],
    unresolved,
    provenance: {
      briefId: contract.provenance.briefId,
      revision: contract.provenance.revision,
      contentHash: contract.provenance.contentHash,
      basisFingerprint: contract.provenance.basisFingerprint,
      createdAt: contract.provenance.createdAt,
    },
  };
}

export interface ArchitectInput {
  readonly bookTitle: string;
  readonly genre: string;
  readonly platform: string;
  readonly targetChapters: number;
  readonly chapterWordCount: number;
  readonly brief?: string;
  /**
   * V3 Foundation Brief handoff. When provided, it supersedes the legacy
   * rendered `brief` string as Architect's canonical upstream contract.
   */
  readonly foundationContract?: FoundationContractV1;
  /** Author-written public synopsis seed; a high-priority creative reference. */
  readonly synopsis?: string;
  readonly reviewFeedback?: string;
  /**
   * Foundation contract version.
   * - 2: four sections + codex_entries JSON + Story Frame sentinel-v2
   * - 1: legacy five prose sections (roles + book_rules)
   * - omitted: V1 until the caller has hydrated explicit book metadata
   */
  readonly foundationVersion?: ArchitectFoundationVersion;
}

export interface ArchitectOutputBase {
  readonly storyFrame: string;
  readonly volumeMap: string;
  readonly pendingHooks: string;
  readonly rawResponse: string;
}

/** V1 five-section foundation (legacy). */
export interface ArchitectOutputV1 extends ArchitectOutputBase {
  /** Omitted on emitted V1 results for byte/object-shape compatibility. */
  readonly foundationVersion?: 1;
  readonly roles: string;
  readonly bookRules: string;
}

/**
 * V2 four-section foundation.
 * No empty roles/bookRules fields — use projection helpers for reviewer copy.
 */
export interface ArchitectOutputV2 extends ArchitectOutputBase {
  readonly foundationVersion: 2;
  /** Legacy combined-protocol compatibility; new Architect runs omit both. */
  readonly synopsis?: string;
  readonly synopsisCoverage?: SynopsisCoverage;
  readonly codexEntries: ArchitectCodexEntries;
  readonly storyFrameDocument: StoryFrameDocumentV2;
  /** Architect-owned execution contract for chapters 1-N. */
  readonly openingContract: ArchitectOpeningContract;
  readonly draft: FoundationDraftV2;
}

export type ArchitectOutput = ArchitectOutputV1 | ArchitectOutputV2;

export function isArchitectOutputV2(o: ArchitectOutput): o is ArchitectOutputV2 {
  return o.foundationVersion === 2;
}

export function isArchitectOutputV1(o: ArchitectOutput): o is ArchitectOutputV1 {
  return o.foundationVersion !== 2;
}

/** Reviewer-facing roles text: V1 raw section or V2 projection from codex. */
export function architectRolesText(out: ArchitectOutput): string {
  if (isArchitectOutputV2(out)) {
    return projectArchitectRolesFromCodex(out.codexEntries);
  }
  return out.roles;
}

/** Reviewer-facing book rules text: V1 raw section or V2 projection from codex. */
export function architectBookRulesText(out: ArchitectOutput): string {
  if (isArchitectOutputV2(out)) {
    return projectArchitectBookRulesFromCodex(out.codexEntries);
  }
  return out.bookRules;
}

export interface ArchitectResumeInput {
  readonly prefill: string;
  readonly resumeState: ResumeState;
}

/**
 * V2 resume input. Keys are the camelCase `EditableField`s used by
 * `draft-N.progress.json`, so desktop can hand over the completed slice of
 * `progress.sections` with no renaming; the snake_case section names stay
 * inside this module.
 *
 * Only `status === 'complete'` sections belong here — a half-streamed section
 * is dropped and regenerated whole, which is why there is no partial buffer.
 */
export interface ArchitectResumeInputV2 {
  readonly completedSections: Readonly<Partial<Record<EditableField, string>>>;
  /** Metadata completed after the four canonical Workshop sections. */
  readonly openingContract?: ArchitectOpeningContract;
  /** Legacy combined-protocol compatibility; structural replay no longer needs it. */
  readonly synopsisSubmission?: SynopsisSubmission;
}

export function isArchitectResumeInputV2(
  resume: ArchitectResumeInput | ArchitectResumeInputV2,
): resume is ArchitectResumeInputV2 {
  return "completedSections" in resume;
}

export { ArchitectValidationError };

const V1_SECTION_ORDER = [
  "story_frame",
  "volume_map",
  "roles",
  "book_rules",
  "pending_hooks",
] as const;

const V2_SECTION_ORDER = [
  "story_frame",
  "volume_map",
  "codex_entries",
  "pending_hooks",
  "opening_contract",
] as const;

export function resolveFoundationVersion(
  input: ArchitectInput,
): ArchitectFoundationVersion {
  return input.foundationVersion === 2 ? 2 : 1;
}

/**
 * Standalone SECTION marker line (aligned with SectionBoundaryDetector MARKER_RE).
 * Only whole-line markers count — inline `=== SECTION: … ===` inside JSON / narrative
 * is ignored. Names may include Unicode / hyphens (not limited to `\w+`).
 */
const STANDALONE_SECTION_MARKER_RE =
  /(?:^|\r?\n)([ \t]{0,16}===[ \t]{0,8}SECTION:[ \t]{0,16}([^=\r\n]{1,64}?)[ \t]{0,16}===[ \t]{0,16})(?=\r?\n|$)/gi;

function leadingMarkerBreakLength(fullMatch: string): number {
  if (fullMatch.startsWith("\r\n")) return 2;
  if (fullMatch.startsWith("\n")) return 1;
  return 0;
}

export type StandaloneSectionHit = {
  readonly name: string;
  /** Index of the first character of the marker line (not the leading `\n`). */
  readonly lineStart: number;
  /** Exclusive end index of the full match (after optional leading `\n` + marker). */
  readonly matchEnd: number;
};

/** Collect standalone SECTION marker hits in document order. */
export function collectStandaloneSectionHits(raw: string): StandaloneSectionHit[] {
  const re = new RegExp(
    STANDALONE_SECTION_MARKER_RE.source,
    STANDALONE_SECTION_MARKER_RE.flags,
  );
  const hits: StandaloneSectionHit[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const lineStart = m.index + leadingMarkerBreakLength(m[0]!);
    hits.push({
      name: m[2]!.trim().toLowerCase(),
      lineStart,
      matchEnd: m.index + m[0]!.length,
    });
  }
  return hits;
}

/** Collect standalone SECTION marker names in document order (lowercase, trimmed). */
export function collectSectionMarkers(raw: string): string[] {
  return collectStandaloneSectionHits(raw).map((h) => h.name);
}

/**
 * Merge a V2 resume prefill with the provider's new stream without duplicating
 * replayed sections. Providers may either continue after the prefill or replay
 * some/all completed sections despite the continuation message.
 */
function sectionBodyRange(
  raw: string,
  hits: readonly StandaloneSectionHit[],
  index: number,
): { readonly start: number; readonly end: number; readonly content: string } {
  let start = hits[index]!.matchEnd;
  if (raw.startsWith("\r\n", start)) start += 2;
  else if (raw[start] === "\n") start += 1;
  const end = hits[index + 1]?.lineStart ?? raw.length;
  return { start, end, content: raw.slice(start, end).trim() };
}


/**
 * V1-compatible SECTION marker discovery (aligned with SectionBoundaryDetector
 * MARKER_RE_V1 / extractSection): non-anchored `=== SECTION: (\w+) ===`.
 * Do not reuse V2 standalone whole-line hits — legacy V1 may glue content to
 * the marker or place markers mid-line.
 */
const V1_SECTION_MARKER_RE = /===\s*SECTION:\s*(\w+)\s*===/gi;

type V1SectionHit = {
  readonly name: string;
  /** Index of the first `=` of the marker. */
  readonly index: number;
  readonly matchEnd: number;
};

function collectV1SectionHits(raw: string): V1SectionHit[] {
  const re = new RegExp(V1_SECTION_MARKER_RE.source, V1_SECTION_MARKER_RE.flags);
  const hits: V1SectionHit[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    hits.push({
      name: match[1]!.toLowerCase(),
      index: match.index,
      matchEnd: match.index + match[0].length,
    });
  }
  return hits;
}

/**
 * Merge a V1 resume prefill with the provider stream.
 *
 * Providers may continue after the prefill or replay from a known V1 SECTION
 * marker. When streamed starts (after optional whitespace) with a known V1
 * marker, rebuild as: prefill bytes before that marker + newline + streamed
 * from the marker — avoiding duplicate/glued SECTION lines. A full replay
 * that opens on `story_frame` returns the stream alone. No marker, or prose
 * before the first marker, keeps append semantics (`prefill + streamed`).
 */
export function mergeV1ResumeText(prefill: string, streamed: string): string {
  if (!prefill) return streamed;
  if (!streamed) return prefill;

  const streamedHits = collectV1SectionHits(streamed);
  const first = streamedHits[0];
  if (!first) {
    return prefill + streamed;
  }

  const known = (V1_SECTION_ORDER as readonly string[]).includes(first.name);
  if (!known) {
    return prefill + streamed;
  }

  // Non-empty text before the first marker is a body continuation, not replay.
  if (streamed.slice(0, first.index).trim().length > 0) {
    return prefill + streamed;
  }

  // Full five-section replay — drop the stale prefill (incl. partials).
  if (first.name === "story_frame") {
    return streamed;
  }

  const prefillHits = collectV1SectionHits(prefill);
  const prefillHit = prefillHits.find((hit) => hit.name === first.name);
  const prefix = (
    prefillHit ? prefill.slice(0, prefillHit.index) : prefill
  ).trimEnd();
  const suffix = streamed.slice(first.index);
  if (!prefix) return suffix;
  return `${prefix}\n${suffix}`;
}


/**
 * V2-only section body extract: range between consecutive **standalone** markers.
 * Unlike base `extractSection`, mid-line lookalikes (e.g. narrative
 * `=== SECTION: volume_map ===`) cannot hijack a real section.
 * `sectionName` is bare (`story_frame`) or `SECTION: story_frame`.
 */
export function extractV2Section(raw: string, sectionName: string): string {
  const want = sectionName
    .trim()
    .replace(/^SECTION:\s*/i, "")
    .toLowerCase();
  const hits = collectStandaloneSectionHits(raw);
  const idx = hits.findIndex((h) => h.name === want);
  if (idx < 0) return "";
  let contentStart = hits[idx]!.matchEnd;
  if (raw.startsWith("\r\n", contentStart)) contentStart += 2;
  else if (raw[contentStart] === "\n") contentStart += 1;
  const end = hits[idx + 1]?.lineStart ?? raw.length;
  return raw.slice(contentStart, end).trim();
}

/** Sentinel reason smuggled through runToolLoop's generic Error message. */
export const ARCHITECT_TOOLS_UNSUPPORTED_REASON = "architect-tools-unsupported";

/**
 * Wall clock for the whole four-section tool loop. High-reasoning models spend
 * minutes of thinking per round; runToolLoop's 10-minute default (sized for
 * foundation-reviewer) aborts the codex round mid-thought. Per-round hang
 * protection is pi-runner's watch — keep this a generous last-resort ceiling.
 */
export const ARCHITECT_TOOL_LOOP_WALL_CLOCK_MS = 60 * 60_000;

/** A section the model has successfully submitted. `text` is what goes to disk
 *  and to the UI; codex additionally keeps the array the downstream contract wants. */
interface AcceptedSection {
  readonly text: string;
  readonly entries?: ArchitectCodexEntries;
  readonly storyFrameDocument?: StoryFrameDocumentV2;
  readonly openingContract?: ArchitectOpeningContract;
}

function acceptedSectionOf(
  section: ArchitectSectionName,
  value: unknown,
  rawArgs: Record<string, unknown>,
): AcceptedSection {
  if (section === "codex_entries") {
    const entries = value as ArchitectCodexEntries;
    // SectionCheckpoint.content is a string and the draft stores bare JSON —
    // handing the array through untouched breaks both the UI and the file.
    return { text: JSON.stringify(entries, null, 2), entries };
  }
  if (section === "story_frame") {
    const submission = StoryFrameSubmissionSchema.parse(rawArgs);
    const toolValue = value as {
      readonly synopsis?: string;
      readonly storyFrame: string;
    };
    return {
      text: toolValue.storyFrame,
      storyFrameDocument: submission.storyFrameDocument,
    };
  }
  if (section === "opening_contract") {
    const openingContract = ArchitectOpeningContractSchema.parse(rawArgs);
    return {
      text: JSON.stringify(openingContract, null, 2),
      openingContract,
    };
  }
  return { text: value as string };
}

function toolFailure(
  toolName: string,
  errors: readonly ToolError[],
): AgentToolLoopToolResult {
  void toolName;
  return {
    ok: false,
    content: renderToolOutcome({ ok: false, errors, totalErrors: errors.length }),
  };
}

const STORY_FRAME_CARD_ORDER: readonly StoryFrameCardId[] = [
  "theme_tone",
  "conflict_stakes",
  "stage_layers",
  "ending_objective",
];

/**
 * `cards[1].opponentEntryIds[0]` → `{cardId: 'conflict_stakes', field: 'opponentEntryIds'}`.
 * Returns undefined for paths that are not semantic card fields (`schemaVersion`,
 * the `id` discriminator, anything unrecognized).
 */
function storyFrameTargetForPath(path: string): StoryFrameSemanticTarget | undefined {
  const match = /^(?:storyFrameDocument\.)?cards\[(\d+)\]\.([A-Za-z][A-Za-z0-9_]*)/.exec(path);
  if (!match) return undefined;
  const cardId = STORY_FRAME_CARD_ORDER[Number(match[1])];
  const field = match[2]!;
  if (!cardId) return undefined;
  if (!STORY_FRAME_CARD_FIELDS[cardId].includes(field)) return undefined;
  return { section: "story_frame", cardId, field } as StoryFrameSemanticTarget;
}

/**
 * Rebuild the tool params a completed section was originally submitted with,
 * by parsing its stored canonical text. Returns undefined when the stored text
 * no longer parses (old or corrupted draft) — the caller then drops the section
 * and lets the model regenerate it, which beats bricking the whole resume.
 */
function replayArgsForSection(
  section: ArchitectSectionName,
  text: string,
): Record<string, unknown> | undefined {
  try {
    switch (section) {
      case "story_frame": {
        const document = parseStoryFrameDocumentV2(text).document;
        if (!isCompleteStoryFrameDocument(document)) return undefined;
        return {
          storyFrameDocument: document,
        };
      }
      case "volume_map":
        return parseVolumeMapDocument(text).document as unknown as Record<string, unknown>;
      case "pending_hooks":
        return { hooks: parseHookDocument(text).document };
      case "codex_entries": {
        const entries = ArchitectCodexEntriesSchema.parse(JSON.parse(text));
        return { entries };
      }
      case "opening_contract":
        return ArchitectOpeningContractSchema.parse(
          JSON.parse(text),
        ) as unknown as Record<string, unknown>;
    }
  } catch {
    // allow-silent-fallback: an unparseable stored section is a regeneration
    // request, not a crash — the model is about to rewrite it anyway.
    return undefined;
  }
}

/**
 * Turn already-accepted sections into the conversation runToolLoop would have
 * produced had they been submitted this run: one assistant tool call plus its
 * tool result, per section, in contract order.
 *
 * Format comes from `describeToolCalls` and runToolLoop's own result template —
 * `AgentMessage` has no tool role, so the loop fakes tool turns in text and the
 * replay must be byte-identical or the model sees two conventions at once.
 */
function replayCompletedSections(
  resume: ArchitectResumeInputV2,
  accepted: Map<ArchitectSectionName, AcceptedSection>,
): AgentMessage[] {
  const messages: AgentMessage[] = [];
  for (const section of ARCHITECT_SECTION_ORDER) {
    const text = section === "opening_contract"
      ? (
          resume.openingContract
            ? JSON.stringify(resume.openingContract, null, 2)
            : undefined
        )
      : resume.completedSections[V2_FIELD_BY_SECTION[section]];
    if (text === undefined || text.trim().length === 0) continue;
    const args = replayArgsForSection(section, text);
    if (!args) continue;

    const toolName = TOOL_NAME_BY_SECTION[section];
    const value = section === "codex_entries"
      ? args["entries"]
      : section === "story_frame"
        ? {
            storyFrame: text,
          }
        : section === "opening_contract"
          ? args
          : text;
    accepted.set(section, acceptedSectionOf(section, value, args));
    messages.push({
      role: "assistant",
      content: describeToolCalls([
        {
          type: "toolCall",
          id: `resume_${section}`,
          name: toolName,
          arguments: args,
        },
      ]),
    });
    messages.push({
      role: "user",
      content: `[tool ${toolName} result]\n${renderToolOutcome({
        ok: true,
        value: null,
        accepted: section,
      })}`,
    });
  }
  return messages;
}

/** Build the V2 output from accepted tool submissions — no text re-parse. */
function assembleV2Output(
  accepted: ReadonlyMap<ArchitectSectionName, AcceptedSection>,
): ArchitectOutputV2 {
  const storyFrame = accepted.get("story_frame");
  const volumeMap = accepted.get("volume_map");
  const codex = accepted.get("codex_entries");
  const pendingHooks = accepted.get("pending_hooks");
  const openingContract = accepted.get("opening_contract");
  if (
    !storyFrame?.storyFrameDocument
    || !volumeMap
    || !codex?.entries
    || !pendingHooks
    || !openingContract?.openingContract
  ) {
    throw new Error(
      "ArchitectAgent: tool loop finished without all foundation sections and opening contract",
    );
  }

  const storyFrameDocument = storyFrame.storyFrameDocument;
  const codexEntries = codex.entries;
  // Cross-section truth check (not a format check) — still owed downstream.
  validateArchitectFoundationV2({ storyFrameDocument, codexEntries });

  const draft = FoundationDraftV2Schema.parse({
    schemaVersion: 2,
    opening_contract: openingContract.openingContract,
    story_frame: storyFrame.text,
    volume_map: volumeMap.text,
    codex_entries: codexEntries,
    pending_hooks: pendingHooks.text,
  });

  return {
    foundationVersion: 2,
    storyFrame: storyFrame.text,
    volumeMap: volumeMap.text,
    pendingHooks: pendingHooks.text,
    codexEntries,
    storyFrameDocument,
    openingContract: openingContract.openingContract,
    draft,
    rawResponse: renderV2SectionDocument(accepted),
  };
}

/** Reconstruct the canonical four-section document downstream still expects
 *  as `rawResponse` (reviewer input, format gate). Built from canonical parts,
 *  so it parses by construction. */
function renderV2SectionDocument(
  accepted: ReadonlyMap<ArchitectSectionName, AcceptedSection>,
): string {
  return ARCHITECT_SECTION_ORDER.flatMap((section) => {
    const part = accepted.get(section);
    if (!part) return [];
    return [`=== SECTION: ${section} ===`, part.text];
  }).join("\n");
}

const V2_FIELD_BY_SECTION: Readonly<
  Record<Exclude<ArchitectSectionName, "opening_contract">, EditableField>
> = {
  story_frame: "storyFrame",
  volume_map: "volumeMap",
  codex_entries: "codexEntries",
  pending_hooks: "pendingHooks",
};




/**
 * V2 only: reject non-empty text before the first **standalone** SECTION marker.
 * extractSection would otherwise silently ignore opening explanations.
 * Inline SECTION lookalikes do not count as the first marker.
 */
export function assertNoNonEmptyPreamble(raw: string, label: string): void {
  const re = new RegExp(
    STANDALONE_SECTION_MARKER_RE.source,
    STANDALONE_SECTION_MARKER_RE.flags.replace("g", ""),
  );
  const m = re.exec(raw);
  if (!m) {
    // Missing markers handled by assertExactSectionLayout / missing-section checks.
    return;
  }
  // Match is `(?:^|\n)(markerLine)`; line content starts after optional leading \n.
  const lineStart = m.index + leadingMarkerBreakLength(m[0]!);
  const before = raw.slice(0, lineStart);
  if (before.trim().length > 0) {
    throw new Error(
      `ArchitectAgent: ${label} non-empty preamble before first SECTION is rejected`,
    );
  }
}

/**
 * Reject unexpected, duplicate, or out-of-order SECTION markers.
 * Exact set + order must match `expected`.
 */
export function assertExactSectionLayout(
  raw: string,
  expected: readonly string[],
  label: string,
): void {
  const found = collectSectionMarkers(raw);
  const allowed = new Set(expected);
  for (const name of found) {
    if (!allowed.has(name)) {
      throw new Error(
        `ArchitectAgent: ${label} unexpected SECTION: ${name} (allowed: ${expected.join(", ")})`,
      );
    }
  }
  const seen = new Set<string>();
  for (const name of found) {
    if (seen.has(name)) {
      throw new Error(`ArchitectAgent: ${label} duplicate SECTION: ${name}`);
    }
    seen.add(name);
  }
  if (found.length !== expected.length) {
    throw new Error(
      `ArchitectAgent: ${label} expected sections [${expected.join(" → ")}], got [${found.join(" → ")}]`,
    );
  }
  for (let i = 0; i < expected.length; i++) {
    if (found[i] !== expected[i]) {
      throw new Error(
        `ArchitectAgent: ${label} SECTION order must be ${expected.join(" → ")}; got ${found.join(" → ")}`,
      );
    }
  }
}

/**
 * codex_entries body: **bare JSON array only** (must start with `[`).
 * Any markdown fence is rejected — aligned with tryCompleteCodexEntriesSection.
 */
export function extractCodexEntriesJson(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith("```") || trimmed.includes("```")) {
    throw new Error(
      "codex_entries must be a bare JSON array; markdown code fences are rejected",
    );
  }
  if (!trimmed.startsWith("[")) {
    throw new Error("codex_entries must be a bare JSON array starting with '['");
  }
  return trimmed;
}

export class ArchitectAgent extends BaseAgent<ArchitectInput, ArchitectOutput> {
  override readonly name: AgentName = "architect";

  /** Pure prompt load by foundation version (no mutable agent state). */
  protected loadPromptForVersion(version: ArchitectFoundationVersion): LoadedPrompt {
    return loadPrompt(
      {
        agent: this.name,
        version: this.promptVersion,
        language: this.language,
        domain: this.domain,
      },
      { fileName: version === 1 ? "architect-v1" : "architect" },
    );
  }

  /** Default loadOwnPrompt unused for versioned architect — prefer loadPromptForVersion. */
  protected override loadOwnPrompt(): LoadedPrompt {
    return this.loadPromptForVersion(1);
  }

  protected override buildUserMessage(
    input: ArchitectInput,
    _ctx: AgentContext,
  ): string {
    const version = resolveFoundationVersion(input);
    const lines = [
      `请为标题为"${input.bookTitle}"的${input.genre}小说生成完整基础设定。`,
      ``,
      `## 书籍元信息`,
      `- 平台：${input.platform}`,
      `- 题材：${input.genre}`,
      `- 目标章数：${input.targetChapters}章`,
      `- 每章字数：${input.chapterWordCount}字`,
    ];
    if (version === 2) {
      lines.push(`- foundationVersion：2`);
    }
    if (input.foundationContract) {
      lines.push(
        ``,
        `## Foundation Contract（作者确认的结构化上游约束）`,
        `canonicalDecisions 和 groundedSupplements 是唯一可直接当作 canon 的 Foundation 输入。derivedSynthesis 只能作为有 decisionRefs 的推导方向，不能创造 canon、补全来源事实或覆盖任何决定/补充。evidenceRefs 与 provenance 只用于可追溯性，绝不是可路由的来源文本。acceptedRisks 是作者明确接受的边界，不是待补全的设定。`,
        ...(input.foundationContract.deferredCreativeDecisions?.length
          ? [
              `deferredCreativeDecisions 是作者明确委托你自由处理的缺口：允许在不违反 canonicalDecisions 和 groundedSupplements 的前提下自行补足；补足属于你的后续推导，不是 canon，也不得改写或覆盖任何已确认决定、作者补充与 acceptedRisks。`,
            ]
          : []),
        `<foundation_contract>${JSON.stringify(foundationContractPromptPayload(input.foundationContract))}</foundation_contract>`,
      );
    } else if (input.brief) {
      lines.push(``, `## 创作 brief`, input.brief);
    }
    if (input.synopsis) {
      lines.push(
        ``,
        `## 作者简介种子（高优先级创作意图）`,
        `以下文字是作者亲自确认的创作意图参考。用其中的书名解释、核心危机、能力机制与钩子约束内部结构，但不要改写、续写或返回作品简介；公开文案由独立 Synopsis Agent 负责。`,
        input.synopsis,
      );
    }
    if (input.reviewFeedback) {
      lines.push(``, `## 上一轮审核反馈`, input.reviewFeedback);
    }
    if (version === 2) {
      lines.push(
        ``,
        `## 输出模式`,
        `请严格按 system 中的 Foundation V2 四 SECTION 契约输出（story_frame / volume_map / codex_entries / pending_hooks）。`,
        `角色、世界规则、秘籍、术语、秘密只能出现在 codex_entries 的 JSON 中；伏笔只能在 pending_hooks。`,
        `禁止输出 roles / book_rules SECTION，禁止乱序、重复或额外 SECTION。`,
      );
    }
    return lines.join("\n");
  }

  override async invoke(
    input: ArchitectInput,
    ctx: AgentContext,
  ): Promise<ArchitectOutput> {
    const version = resolveFoundationVersion(input);
    const prompt = this.loadPromptForVersion(version);
    const userMessage = this.buildUserMessage(input, ctx);
    const continuationFrom = (
      ctx as AgentContext & { readonly continuationFrom?: string }
    ).continuationFrom;
    const baseMessages: AgentMessage[] = [
      { role: "system", content: prompt.systemPrompt },
      { role: "user", content: userMessage },
    ];
    const messages: AgentMessage[] =
      continuationFrom !== undefined
        ? [
            ...baseMessages,
            { role: "assistant", content: continuationFrom },
            {
              role: "user",
              content: this.buildContinuationMessage(input),
            },
          ]
        : baseMessages;
    return this.executeAndParseMessages(input, ctx, messages);
  }

  async invokeStreaming(
    input: ArchitectInput,
    ctx: AgentContext,
    callbacks: SectionBoundaryDetectorCallbacks,
    resume?: ArchitectResumeInput | ArchitectResumeInputV2,
  ): Promise<ArchitectOutput> {
    const version = resolveFoundationVersion(input);
    if (version === 2) {
      return this.invokeStreamingV2Tools(input, ctx, callbacks, resume);
    }
    const prompt = this.loadPromptForVersion(version);
    const userMessage = this.buildUserMessage(input, ctx);
    const messages: AgentMessage[] = [
      { role: "system", content: prompt.systemPrompt },
      { role: "user", content: userMessage },
    ];
    if (resume) {
      if (isArchitectResumeInputV2(resume)) {
        throw new Error(
          "ArchitectAgent: completedSections resume is V2 only",
        );
      }
      messages.push(
        { role: "assistant", content: resume.prefill },
        { role: "user", content: this.buildContinuationMessage(input) },
      );
    }

    // V1 only from here: the V2 branch returned above, so the former
    // `version === 2` arms of this method are unreachable and have been dropped.
    const detectorResume = resume ? resume.resumeState : undefined;
    const trackedCallbacks: SectionBoundaryDetectorCallbacks = {
      onSectionComplete: (checkpoint) => callbacks.onSectionComplete(checkpoint),
      onPartialUpdate: (field, buffer, options) => {
        callbacks.onPartialUpdate(field, buffer, options);
      },
      ...(callbacks.onSemanticCheckpoint
        ? {
            onSemanticCheckpoint: (checkpoint) =>
              callbacks.onSemanticCheckpoint?.(checkpoint),
          }
        : {}),
    };
    const detector = new SectionBoundaryDetector(trackedCallbacks, detectorResume, {
      mode: "v1",
    });
    let streamedText = "";
    const onAgentDelta = ctx.onAgentDelta;

    try {
      await ctx.runtime.stream(
        {
          agent: this.name,
          stage: ctx.stage,
          bookId: ctx.bookId,
          ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
          messages,
          route: ctx.route,
          ...(ctx.signal ? { signal: ctx.signal } : {}),
        },
        {
          onTextDelta: (delta) => {
            onAgentDelta?.({
              agent: this.name,
              stage: ctx.stage,
              kind: "text",
              delta,
            });
            streamedText += delta;
            detector.feed(delta);
          },
          onThinkingDelta: (delta) => {
            onAgentDelta?.({
              agent: this.name,
              stage: ctx.stage,
              kind: "thinking",
              delta,
            });
          },
        },
      );
    } catch (error) {
      detector.flushPartial();
      throw error;
    }

    detector.flush();
    const fullText = resume
      ? mergeV1ResumeText(resume.prefill, streamedText)
      : streamedText;
    return this.parseResponse(fullText, input, ctx);
  }

  /**
   * V2 foundation via four `submit_*` tool calls.
   *
   * The model fills structured params; our serializers produce the canonical
   * text. Layout can no longer be wrong, so the only failures left are semantic
   * ones — and those come back as `{path, expected, got, fix}` the model can act
   * on, one section at a time, instead of failing the whole round.
   *
   * Termination is `text-when-idle`, NOT `finish-tool`: runToolLoop short-circuits
   * the finish tool without executing its handler, which would leave
   * pending_hooks permanently unsubmitted (see plan Task 2 for the trace).
   */
  private async invokeStreamingV2Tools(
    input: ArchitectInput,
    ctx: AgentContext,
    callbacks: SectionBoundaryDetectorCallbacks,
    resume?: ArchitectResumeInput | ArchitectResumeInputV2,
  ): Promise<ArchitectOutput> {
    // Borrowing the pricing probe to learn the transport: ResolvedRoute has no
    // api field, and this already resolves the model handle. If a second
    // consumer shows up, promote it to a dedicated AgentRuntime.apiFor(route).
    const api = ctx.runtime.cachePricing?.(ctx.route)?.api;
    // Unknown api (mock runtime, model without price metadata) is not a verdict:
    // fall through and let the runtime probe below catch a non-cooperating model.
    if (api !== undefined && !apiSupportsTools(api)) {
      throw new ArchitectToolsUnsupportedError(api, []);
    }

    const prompt = this.loadPromptForVersion(2);
    const messages: AgentMessage[] = [
      { role: "system", content: prompt.systemPrompt },
      { role: "user", content: this.buildUserMessage(input, ctx) },
    ];

    const accepted = new Map<ArchitectSectionName, AcceptedSection>();
    if (resume) {
      if (!isArchitectResumeInputV2(resume)) {
        throw new Error(
          "ArchitectAgent: V2 resume requires the completedSections map (prefill resume is V1 only)",
        );
      }
      messages.push(...replayCompletedSections(resume, accepted));
    }

    const parts = (): FoundationDraftParts => ({
      ...(accepted.has("story_frame")
        ? { story_frame: accepted.get("story_frame")!.text }
        : {}),
      ...(accepted.has("volume_map")
        ? { volume_map: accepted.get("volume_map")!.text }
        : {}),
      ...(accepted.has("codex_entries")
        ? { codex_entries: accepted.get("codex_entries")!.entries }
        : {}),
      ...(accepted.has("pending_hooks")
        ? { pending_hooks: accepted.get("pending_hooks")!.text }
        : {}),
      ...(accepted.get("opening_contract")?.openingContract
        ? { opening_contract: accepted.get("opening_contract")!.openingContract }
        : {}),
    });

    // ---- streaming checkpoints -------------------------------------------
    // One tracker per tool call: it dedupes by path, so a reused instance would
    // silently swallow every field of a re-submitted section.
    let tracker = createToolFieldTracker();
    let trackerTool: string | undefined;
    // Evidence that the provider can emit tool calls at all — distinguishes a
    // model drafting out loud before submitting from one that only ever talks.
    let sawToolCallDelta = false;
    let frameBuffer = "";
    const emittedFrameFields = new Set<string>();

    const emitSettled = (settled: readonly SettledField[]): void => {
      if (trackerTool !== TOOL_NAME_BY_SECTION.story_frame) return;
      for (const field of settled) {
        const target = storyFrameTargetForPath(field.path);
        if (!target) continue;
        const key = `${target.cardId}.${target.field}`;
        if (emittedFrameFields.has(key)) continue;
        emittedFrameFields.add(key);
        const value = String(field.value);
        // Readable accumulation — NOT canonical. Canonical encode of a half-built
        // document always throws, which would leave the Draft Viewer blank for the
        // whole story_frame stream.
        frameBuffer += `${target.field}: ${value}\n`;
        callbacks.onSemanticCheckpoint?.({
          field: "storyFrame",
          target,
          value,
          sectionBuffer: frameBuffer,
        });
        callbacks.onPartialUpdate("storyFrame", frameBuffer);
      }
    };

    const startNewToolCall = (toolName: string | undefined): void => {
      tracker = createToolFieldTracker();
      trackerTool = toolName;
      if (toolName === TOOL_NAME_BY_SECTION.story_frame) {
        frameBuffer = "";
        emittedFrameFields.clear();
      }
    };

    // ---- tool dispatch ----------------------------------------------------
    let lastFailureDetail = "";

    const executeTool = (call: {
      readonly name: string;
      readonly arguments: Record<string, unknown>;
    }): AgentToolLoopToolResult => {
      // Stream end for this call: settle whatever the last snapshot left open.
      emitSettled(tracker.flush());

      const section = SECTION_BY_TOOL_NAME[call.name];
      const tool = architectTools.find((candidate) => candidate.name === call.name);
      const nextExpected = ARCHITECT_SECTION_ORDER.find((name) => !accepted.has(name));

      if (section === undefined || tool === undefined) {
        return toolFailure(call.name, [
          {
            path: call.name,
            expected: `五个 submit_* 工具之一`,
            got: call.name,
            fix: nextExpected
              ? `改调用 ${TOOL_NAME_BY_SECTION[nextExpected]}`
              : `不要再调用其他工具`,
          },
        ]);
      }

      // Re-submitting an already accepted section is legal (self-correction);
      // jumping ahead of the contract order is not.
      if (!accepted.has(section) && nextExpected && section !== nextExpected) {
        return toolFailure(call.name, [
          {
            path: call.name,
            expected: `先提交 ${TOOL_NAME_BY_SECTION[nextExpected]}`,
            got: `提前调用了 ${call.name}`,
            fix: `先调用 ${TOOL_NAME_BY_SECTION[nextExpected]}；四段结构与开篇契约必须按 ${ARCHITECT_SECTION_ORDER.join(" → ")} 的顺序提交`,
          },
        ]);
      }

      const outcome = runTool(tool, call.arguments);
      if (!outcome.ok) {
        lastFailureDetail = renderToolOutcome(outcome);
        return { ok: false, content: lastFailureDetail };
      }

      accepted.set(section, acceptedSectionOf(section, outcome.value, call.arguments));
      if (section === "opening_contract") {
        callbacks.onOpeningContractComplete?.(
          accepted.get(section)!.openingContract!,
        );
      } else {
        callbacks.onSectionComplete({
          field: V2_FIELD_BY_SECTION[section],
          content: accepted.get(section)!.text,
        });
      }
      return { ok: true, content: renderToolOutcome(outcome) };
    };

    // ---- validation / termination ----------------------------------------
    let validateCalls = 0;
    const validateFinal = () => {
      validateCalls += 1;
      // A model that talks twice without submitting anything AND without ever
      // streaming a tool call is not going to start now — fail fast instead of
      // burning every nudge on full prompts. Drafting rounds before the first
      // submission are legitimate (the prompt invites them), so the tool-call
      // evidence is what separates the two.
      if (validateCalls >= 3 && accepted.size === 0 && !sawToolCallDelta) {
        return { status: "fail" as const, reason: ARCHITECT_TOOLS_UNSUPPORTED_REASON };
      }
      return foundationAssemblyToValidationResult(parts());
    };

    try {
      await runToolLoop({
        runtime: ctx.runtime,
        request: {
          agent: this.name,
          stage: ctx.stage,
          bookId: ctx.bookId,
          ...(ctx.chapter > 0 ? { chapter: ctx.chapter } : {}),
          messages,
          route: ctx.route,
          tools: architectTools.map(toPiAiTool),
          ...(ctx.signal ? { signal: ctx.signal } : {}),
        },
        executeTool,
        termination: "text-when-idle",
        // maxRounds must stay >= maxToolErrors + 8, otherwise the retry budget
        // can never be spent and users only ever see `maxRounds exceeded`.
        // Change the two together.
        maxToolErrors: 12,
        maxValidationNudges: 4,
        maxRounds: 24,
        // runToolLoop's default wall clock (10 min) covers the WHOLE loop and
        // was sized for foundation-reviewer's light read-tool rounds. Four
        // submission rounds at xhigh reasoning spend minutes of thinking each
        // (draft-14: story_frame + volume_map alone took 5 min, then the
        // codex round hit the 10-min ceiling mid-thought). Hang protection
        // lives in pi-runner's per-request watch (TTFB / output-idle) — this
        // ceiling only guards a runaway loop, so it can afford to be generous.
        wallClockMs: ARCHITECT_TOOL_LOOP_WALL_CLOCK_MS,
        validateFinal,
        onThinkingDelta: (delta) => {
          ctx.onAgentDelta?.({
            agent: this.name,
            stage: ctx.stage,
            kind: "thinking",
            delta,
          });
        },
        onToolCallDelta: (event) => {
          if (event.rawDelta === "" || (event.toolName && event.toolName !== trackerTool)) {
            startNewToolCall(event.toolName);
          }
          // The tool path produces no assistant text, so without this the
          // pipeline stream sink never fires: desktop's activeRun.lastOutputAt
          // freezes at run start, the renderer's quiet countdown drains to zero
          // and never resets, and the run log stays empty for the whole stage.
          // Raw argument fragments are the honest equivalent of the sentinel
          // text the old path streamed.
          sawToolCallDelta = true;
          if (event.rawDelta.length > 0) {
            ctx.onAgentDelta?.({
              agent: this.name,
              stage: ctx.stage,
              kind: "text",
              delta: event.rawDelta,
            });
          }
          emitSettled(tracker.feed(event.partialArgs));
        },
      });
    } catch (error) {
      throw this.explainToolLoopFailure(error, api, accepted.size, lastFailureDetail);
    }

    return assembleV2Output(accepted);
  }

  /**
   * runToolLoop throws generic Errors. Turn the two that users can act on into
   * something actionable, and keep the tool diagnostics attached to the rest.
   */
  private explainToolLoopFailure(
    error: unknown,
    api: string | undefined,
    acceptedCount: number,
    lastFailureDetail: string,
  ): unknown {
    if (!(error instanceof Error)) return error;
    const unsupported =
      error.message.includes(ARCHITECT_TOOLS_UNSUPPORTED_REASON)
      || (error.message.includes("validation nudges exceeded") && acceptedCount === 0)
      || (error.message.includes("textOnlyTolerance exceeded") && acceptedCount === 0);
    if (unsupported) {
      return new ArchitectToolsUnsupportedError(api ?? "unknown", []);
    }
    if (lastFailureDetail.length > 0) {
      return new Error(`${error.message} — 最后一次工具校验失败：\n${lastFailureDetail}`);
    }
    return error;
  }

  protected override parseResponse(
    raw: string,
    input: ArchitectInput,
    _ctx: AgentContext,
  ): ArchitectOutput {
    const version = resolveFoundationVersion(input);
    if (version === 1) {
      return this.parseV1Response(raw);
    }
    return this.parseV2Response(raw);
  }

  /**
   * Legacy five-section parser — original tolerant extractSection behavior.
   * Does **not** enforce exact SECTION layout (V1 acceptance: zero regression).
   */
  private parseV1Response(raw: string): ArchitectOutputV1 {
    void V1_SECTION_ORDER; // documented order only; not enforced for V1
    const storyFrame = extractSection(raw, "SECTION: story_frame");
    const volumeMap = extractSection(raw, "SECTION: volume_map");
    const roles = extractSection(raw, "SECTION: roles");
    const bookRules = extractSection(raw, "SECTION: book_rules");
    const pendingHooks = extractSection(raw, "SECTION: pending_hooks");

    const missing: string[] = [];
    if (!storyFrame) missing.push("story_frame");
    if (!volumeMap) missing.push("volume_map");
    if (!roles) missing.push("roles");
    if (!bookRules) missing.push("book_rules");
    if (!pendingHooks) missing.push("pending_hooks");
    if (missing.length > 0) {
      throw new Error(
        `ArchitectAgent: foundation output missing required section(s): ${missing.join(", ")}`,
      );
    }

    return {
      storyFrame,
      volumeMap,
      roles,
      bookRules,
      pendingHooks,
      rawResponse: raw,
    };
  }

  /**
   * V2 five-section parse + format codecs + final integrity validation.
   * Length budgets are prompt targets only — never treated as format errors.
   */
  private parseV2Response(raw: string): ArchitectOutputV2 {
    const normalizedRaw = raw.replace(/\r\n?/g, "\n");
    assertNoNonEmptyPreamble(normalizedRaw, "foundation V2");
    assertExactSectionLayout(normalizedRaw, V2_SECTION_ORDER, "foundation V2");

    // V2 uses whole-line range extract (not base extractSection).
    const storyFrameSection = extractV2Section(normalizedRaw, "story_frame");
    const volumeMap = extractV2Section(normalizedRaw, "volume_map");
    const codexEntriesRaw = extractV2Section(normalizedRaw, "codex_entries");
    const pendingHooks = extractV2Section(normalizedRaw, "pending_hooks");
    const openingContractRaw = extractV2Section(
      normalizedRaw,
      "opening_contract",
    );

    const missing: string[] = [];
    if (!storyFrameSection) missing.push("story_frame");
    if (!volumeMap) missing.push("volume_map");
    if (!codexEntriesRaw) missing.push("codex_entries");
    if (!pendingHooks) missing.push("pending_hooks");
    if (!openingContractRaw) missing.push("opening_contract");
    if (missing.length > 0) {
      throw new Error(
        `ArchitectAgent: foundation V2 output missing required section(s): ${missing.join(", ")}`,
      );
    }

    let storyFrameDocument: StoryFrameDocumentV2;
    let storyFrameCanonical: string;
    try {
      const parsed = parseStoryFrameDocumentV2(storyFrameSection);
      if (
        "incomplete" in parsed.document
        && (parsed.document as { incomplete?: boolean }).incomplete
      ) {
        throw new Error("story_frame is incomplete (missing cards/fields/DOC_END)");
      }
      if (!isCompleteStoryFrameDocument(parsed.document)) {
        throw new Error("story_frame failed complete-document check");
      }
      storyFrameDocument = parsed.document;
      // Store codec canonical form (not raw LLM whitespace drift).
      storyFrameCanonical =
        parsed.canonical && parsed.canonical.length > 0
          ? parsed.canonical
          : storyFrameSection;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`ArchitectAgent: story_frame parse failed: ${msg}`);
    }

    const volumeMapCanonical = canonicalizeV2VolumeMapSection(volumeMap);
    const pendingHooksCanonical = canonicalizeV2PendingHooksSection(pendingHooks);

    let codexEntries: ArchitectCodexEntries;
    try {
      const jsonText = extractCodexEntriesJson(codexEntriesRaw);
      const parsedJson: unknown = JSON.parse(jsonText);
      const result = ArchitectCodexEntriesSchema.safeParse(parsedJson);
      if (!result.success) {
        throw new Error(result.error.issues.map((i) => i.message).join("; "));
      }
      codexEntries = result.data;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(
        `ArchitectAgent: codex_entries must be a bare JSON array of character|world_rule|cheat|glossary|secret entries: ${msg}`,
      );
    }

    let openingContract: ArchitectOpeningContract;
    try {
      const trimmed = openingContractRaw.trim();
      if (!trimmed.startsWith("{") || trimmed.includes("```")) {
        throw new Error("opening_contract must be a bare JSON object");
      }
      openingContract = ArchitectOpeningContractSchema.parse(JSON.parse(trimmed));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`ArchitectAgent: opening_contract parse failed: ${msg}`);
    }

    validateArchitectFoundationV2({ storyFrameDocument, codexEntries });

    // draft via contract schema (single source of truth for FoundationDraftV2 shape)
    const draft = FoundationDraftV2Schema.parse({
      schemaVersion: 2,
      opening_contract: openingContract,
      story_frame: storyFrameCanonical,
      volume_map: volumeMapCanonical,
      codex_entries: codexEntries,
      pending_hooks: pendingHooksCanonical,
    });

    return {
      foundationVersion: 2,
      storyFrame: storyFrameCanonical,
      volumeMap: volumeMapCanonical,
      pendingHooks: pendingHooksCanonical,
      codexEntries,
      storyFrameDocument,
      openingContract,
      draft,
      rawResponse: raw,
    };
  }
}

/**
 * Align final V2 volume_map with detector checkpoints: prefer
 * `tryCompleteVolumeMapSection` canonical. Otherwise only the strict
 * parse + invariant path (same errors as before) — then re-serialize.
 * No repair / representation widening.
 */
function canonicalizeV2VolumeMapSection(raw: string): string {
  const ok = tryCompleteVolumeMapSection(raw);
  if (ok.complete) return ok.canonical;

  try {
    const parsed = parseVolumeMapDocument(raw);
    assertArchitectVolumeMapInvariants(parsed.document);
    return serializeVolumeMapDocument(parsed.document);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`ArchitectAgent: volume_map parse failed: ${msg}`);
  }
}

function canonicalizeV2PendingHooksSection(raw: string): string {
  const ok = tryCompletePendingHooksSection(raw);
  if (ok.complete) return ok.canonical;

  try {
    const parsed = parseHookDocument(raw);
    assertArchitectPendingHooksInvariants(parsed.document);
    return serializeHookDocument(parsed.document);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`ArchitectAgent: pending_hooks parse failed: ${msg}`);
  }
}
