/**
 * MusesEvent — discriminated union of everything the EventBus emits.
 *
 * The Studio Consumer Contract (plan §7) is essentially this schema —
 * once frozen at the end of P1, both the OmO adapter and the future
 * fanfande IPC consume the same shapes.
 *
 * NoSilentFallback (plan §3.4) is the most important promise this file
 * encodes: every degradation must emit `DegradationEvent`. The lint
 * rule planned for P2 will scan core+adapter code for catch blocks
 * that don't emit one.
 */

import { z } from "zod";
import { PipelinePhaseSchema, TransitionTriggerSchema } from "./pipeline.js";
import {
  Phase1RouteAuthorityDescriptorSchema,
  ResolvedRouteSchema,
  RouteQuerySchema,
} from "./routing.js";
import { TokenUsageSchema } from "./agent.js";
import { StyleDriftSchema } from "./style.js";
import { Phase1GuardrailSnapshotSchema } from "./phase1-guardrail.js";
import { WriterContextLaunchTelemetryV0Schema } from "./writer-context-launch.js";

const BaseEventFields = {
  eventId: z.string(),
  timestamp: z.string(), // ISO 8601
  bookId: z.string(),
  chapter: z.number().int().nonnegative().optional(),
};

// ---------------------------------------------------------------------------
// LLM call (every model invocation, success or failure)
// ---------------------------------------------------------------------------

export const LlmCallStatusSchema = z.enum([
  "success",
  "retry",
  "degraded", // succeeded but via a fallback path
  "failed",
]);

export type LlmCallStatus = z.infer<typeof LlmCallStatusSchema>;

export const LlmCallEventSchema = z.object({
  type: z.literal("llm.call"),
  ...BaseEventFields,
  agent: z.string(),
  stage: PipelinePhaseSchema,
  route: ResolvedRouteSchema,
  promptHash: z.string(),
  tokens: TokenUsageSchema.optional(),
  cost: z.number().nonnegative().optional(),
  durationMs: z.number().nonnegative(),
  status: LlmCallStatusSchema,
  /** Exact number of provider request attempts represented by this envelope. */
  providerRequestCount: z.number().int().nonnegative().optional(),
  stopReason: z.string().optional(),
  errorMessage: z.string().optional(),
  /** Optional model-session id associated with this call. */
  childSessionId: z.string().optional(),
});

export type LlmCallEvent = z.infer<typeof LlmCallEventSchema>;

// ---------------------------------------------------------------------------
// LLM request health (RequestWatch live status — llm hardening spec §3.4)
// ---------------------------------------------------------------------------

export const LlmHealthStateSchema = z.enum([
  "connecting",
  "streaming",
  "settling",
  "retrying",
  "failed",
  "ok",
]);

export type LlmHealthState = z.infer<typeof LlmHealthStateSchema>;

export const LlmFailureClassSchema = z.enum([
  "transient",
  "expensive-timeout",
  "permanent",
  "auth",
  // Ship4 B1 (E16①): provider content-moderation rejection — additive, so
  // archived events written before this class still parse.
  "content-filter",
]);

export type LlmFailureClass = z.infer<typeof LlmFailureClassSchema>;

/**
 * One event per RequestWatch phase transition. Carries bookId (+ runId when
 * inside a run) so the SP-K T8 renderer book filter applies — no cross-book
 * bleed. Never emitted on user abort (abort passes through untouched).
 */
export const LlmHealthEventSchema = z.object({
  type: z.literal("llm.health"),
  ...BaseEventFields,
  runId: z.string().optional(),
  agent: z.string(),
  stage: z.string(),
  provider: z.string(),
  model: z.string(),
  state: LlmHealthStateSchema,
  attempt: z.number().int().positive(),
  maxAttempts: z.number().int().positive(),
  classification: LlmFailureClassSchema.optional(),
  reason: z.string().optional(),
  nextRetryMs: z.number().nonnegative().optional(),
});

export type LlmHealthEvent = z.infer<typeof LlmHealthEventSchema>;

// ---------------------------------------------------------------------------
// Degradation (silent-fallback killer)
// ---------------------------------------------------------------------------

export const DegradationEventSchema = z.object({
  type: z.literal("degradation"),
  ...BaseEventFields,
  source: z.string(), // module that detected the fallback
  reason: z.string(),
  attemptedAction: z.string(),
  fallbackAction: z.string(),
});

export type DegradationEvent = z.infer<typeof DegradationEventSchema>;

// ---------------------------------------------------------------------------
// Pipeline transitions
// ---------------------------------------------------------------------------

export const PipelineTransitionEventSchema = z.object({
  type: z.literal("pipeline.transition"),
  ...BaseEventFields,
  from: PipelinePhaseSchema,
  to: PipelinePhaseSchema,
  trigger: TransitionTriggerSchema,
});

export type PipelineTransitionEvent = z.infer<
  typeof PipelineTransitionEventSchema
>;

// ---------------------------------------------------------------------------
// Composer context (sources assembled for the writer context package)
// ---------------------------------------------------------------------------

export const SourceKindSchema = z.enum(["chapter", "note", "archive", "style"]);

export type SourceKind = z.infer<typeof SourceKindSchema>;

export const ComposerSourceSchema = z.object({
  kind: SourceKindSchema,
  label: z.string(),
  reason: z.string().optional(),
  excerpt: z.string().optional(),
  layer: z.enum(["long_term", "recent", "query"]).optional(),
});

export type ComposerSource = z.infer<typeof ComposerSourceSchema>;

export const PipelineComposerContextEventSchema = z.object({
  type: z.literal("pipeline.composerContext"),
  ...BaseEventFields,
  runId: z.string(),
  sources: z.array(ComposerSourceSchema),
});

export type PipelineComposerContextEvent = z.infer<
  typeof PipelineComposerContextEventSchema
>;

export const PipelinePhase1GuardrailEventSchema = z.object({
  type: z.literal("pipeline.phase1Guardrail"),
  ...BaseEventFields,
  snapshot: Phase1GuardrailSnapshotSchema,
});

export type PipelinePhase1GuardrailEvent = z.infer<
  typeof PipelinePhase1GuardrailEventSchema
>;

export const PipelineWriterContextLaunchTelemetryEventSchema = z.object({
  type: z.literal("pipeline.writerContextLaunchTelemetry"),
  ...BaseEventFields,
  telemetry: WriterContextLaunchTelemetryV0Schema,
});

export type PipelineWriterContextLaunchTelemetryEvent = z.infer<
  typeof PipelineWriterContextLaunchTelemetryEventSchema
>;

// ---------------------------------------------------------------------------
// Proposal lifecycle (created / approved / rejected / edited)
// ---------------------------------------------------------------------------

export const ProposalLifecycleEventSchema = z.object({
  type: z.literal("proposal.lifecycle"),
  ...BaseEventFields,
  proposalId: z.string(),
  action: z.enum(["created", "approved", "rejected", "edited", "applied"]),
  actor: z.string(), // "user" | "system"
  note: z.string().optional(),
  archivePath: z.string().optional(), // present on rejected
});

export type ProposalLifecycleEvent = z.infer<typeof ProposalLifecycleEventSchema>;

// ---------------------------------------------------------------------------
// Audit lifecycle
// ---------------------------------------------------------------------------

export const AuditLifecycleEventSchema = z.object({
  type: z.literal("audit.lifecycle"),
  ...BaseEventFields,
  reportId: z.string(),
  action: z.enum([
    "generated",
    "issue-selected",
    "issue-dismissed",
    "report-archived",
  ]),
  issueId: z.string().optional(),
  actor: z.string(),
});

export type AuditLifecycleEvent = z.infer<typeof AuditLifecycleEventSchema>;

// ---------------------------------------------------------------------------
// Decision lifecycle (PM-5a) — chat-layer decisions sunk into project memory.
// ---------------------------------------------------------------------------

export const DecisionLifecycleEventSchema = z.object({
  type: z.literal("decision.lifecycle"),
  ...BaseEventFields,
  decisionId: z.string(),
  text: z.string(),
  kind: z.enum(["narrative", "process"]),
  action: z.enum(["recorded", "superseded", "retracted"]),
  actor: z.string(), // "orchestrator" | "user"
});

export type DecisionLifecycleEvent = z.infer<typeof DecisionLifecycleEventSchema>;

// ---------------------------------------------------------------------------
// Taste lifecycle (PM-5b) — prose taste rules sunk into project memory.
// ---------------------------------------------------------------------------

export const TasteLifecycleEventSchema = z.object({
  type: z.literal("taste.lifecycle"),
  ...BaseEventFields,
  tasteRuleId: z.string(),
  text: z.string(),
  category: z.enum(["ai-tell", "diction", "rhythm", "dialogue", "structure", "show-tell"]),
  action: z.enum(["recorded", "retracted", "seeded"]),
  actor: z.string(),
});

export type TasteLifecycleEvent = z.infer<typeof TasteLifecycleEventSchema>;

// ---------------------------------------------------------------------------
// Snapshot (per-chapter commit)
// ---------------------------------------------------------------------------

export const SnapshotEventSchema = z.object({
  type: z.literal("snapshot"),
  ...BaseEventFields,
  action: z.enum(["committed", "rewound"]),
  artifacts: z.array(z.string()), // relative paths or ids
  targetChapter: z.number().int().nonnegative().optional(), // rewound only
  archivePath: z.string().optional(), // rewound only
});

export type SnapshotEvent = z.infer<typeof SnapshotEventSchema>;

// ---------------------------------------------------------------------------
// Style drift (read-only — Comparator never modifies prose)
// ---------------------------------------------------------------------------

export const StyleDriftEventSchema = z.object({
  type: z.literal("style.drift"),
  ...BaseEventFields,
  action: z.enum(["baseline-frozen", "drift-detected", "compared"]),
  /** Present on `compared` / `drift-detected` events; omitted on `baseline-frozen`. */
  drift: StyleDriftSchema.optional(),
  /** Source chapter for the new fingerprint being compared. */
  comparedChapter: z.number().int().nonnegative().optional(),
});

export type StyleDriftEvent = z.infer<typeof StyleDriftEventSchema>;

// ---------------------------------------------------------------------------
// Router decision (every Router.resolve outcome, matched or fallback)
// ---------------------------------------------------------------------------

export const RouterDecisionReasonSchema = z.enum([
  "matched-route",
  "defaults-fallback",
]);

export const RouterDecisionEventSchema = z.object({
  type: z.literal("router.decision"),
  ...BaseEventFields,
  query: RouteQuerySchema,
  resolved: ResolvedRouteSchema,
  reason: RouterDecisionReasonSchema,
  /** Present on Phase -1 runtime traces; optional for persisted legacy events. */
  routeAuthority: Phase1RouteAuthorityDescriptorSchema.optional(),
});

export type RouterDecisionReason = z.infer<typeof RouterDecisionReasonSchema>;
export type RouterDecisionEvent = z.infer<typeof RouterDecisionEventSchema>;

// ---------------------------------------------------------------------------
// Continuity interval suggestion (durable notification mirror)
// ---------------------------------------------------------------------------

export const ContinuityIntervalSuggestionEventSchema = z.object({
  type: z.literal("continuity.intervalSuggestion"),
  ...BaseEventFields,
  suggestionId: z.string(),
  consecutivePasses: z.number().int().positive(),
  currentIntervalChapters: z.number().int().positive(),
  suggestedIntervalChapters: z.number().int().positive(),
});

export type ContinuityIntervalSuggestionEvent = z.infer<
  typeof ContinuityIntervalSuggestionEventSchema
>;

// ---------------------------------------------------------------------------
// Discriminated union
// ---------------------------------------------------------------------------

export const MusesEventSchema = z.discriminatedUnion("type", [
  LlmCallEventSchema,
  LlmHealthEventSchema,
  DegradationEventSchema,
  PipelineTransitionEventSchema,
  PipelineComposerContextEventSchema,
  PipelinePhase1GuardrailEventSchema,
  PipelineWriterContextLaunchTelemetryEventSchema,
  ProposalLifecycleEventSchema,
  AuditLifecycleEventSchema,
  DecisionLifecycleEventSchema,
  TasteLifecycleEventSchema,
  SnapshotEventSchema,
  StyleDriftEventSchema,
  RouterDecisionEventSchema,
  ContinuityIntervalSuggestionEventSchema,
]);

export type MusesEvent = z.infer<typeof MusesEventSchema>;

/** Event type tags, kept as a string union for narrowing convenience. */
export type MusesEventType = MusesEvent["type"];
