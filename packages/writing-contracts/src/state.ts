/**
 * RuntimeState — Muses long-term truth files (MVP version).
 *
 * P0 ships a focused subset of InkOS's 7 truth files (current_state +
 * pending_hooks + character_matrix + chapter_summaries). particle_ledger,
 * subplot_board, emotional_arcs are reserved fields for P2+ expansion.
 *
 * Delta semantics intentionally mirror InkOS hookOps (upsert/mention/
 * resolve/defer) so the Reconciler can drive immutable state updates
 * without ever rewriting the whole truth file.
 */

import { z } from "zod";
import {
  CONTINUITY_AUDIT_SCHEDULE_BOUNDS,
  ContinuityAcceptanceSchema,
  ContinuityAuditCacheEntrySchema,
  ContinuityAuditReviewSchema,
  ContinuityIntervalSuggestionSchema,
  CpfSuppressionMaskSchema,
  PredicateKeywordProposalSchema,
  PredicateKeywordProposalStatusSchema,
  RuleWritebackPatchSchema,
  RuleWritebackPatchStatusSchema,
} from "./continuity-audit.js";

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

export const ChapterNumberSchema = z.number().int().nonnegative();

export const CharacterRoleSchema = z.enum([
  "protagonist",
  "antagonist",
  "ally",
  "minor",
  "mentioned",
]);

export const CharacterSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: CharacterRoleSchema,
  tags: z.array(z.string()).default([]),
  /** PM-2: alternate surface forms for entity resolution at retrieval time
   *  (e.g. ["她","小林","Lin Jin"]). Author/extractor-filled; empty degrades
   *  to exact-name match. */
  aliases: z.array(z.string()).default([]),
  contrastDetail: z.string().optional(),
  currentLocation: z.string().optional(),
  currentState: z.string().optional(),
  knownInfo: z.array(z.string()).default([]),
  unknownInfo: z.array(z.string()).default([]),
});

export const HookStatusSchema = z.enum([
  "planted",
  "progressing",
  "pressured",
  "near_payoff",
  "resolved",
  "deferred",
]);

export const HookSchema = z.object({
  id: z.string(),
  description: z.string(),
  status: HookStatusSchema,
  type: z.string().default("mystery"),
  startChapter: ChapterNumberSchema,
  lastAdvancedChapter: ChapterNumberSchema,
  expectedPayoff: z.string(),
  payoffTiming: z.enum([
    "immediate",
    "near-term",
    "mid-arc",
    "slow-burn",
    "endgame",
  ]),
  promoted: z.boolean().default(false),
  coreHook: z.boolean().default(false),
  dependsOn: z.array(z.string()).default([]),
  notes: z.string().optional(),
});

/**
 * `kind: "chapter"` is the default — one entry per chapter as the
 * Reconciler produces them. `kind: "consolidated"` is what the
 * Consolidator emits: a single summary that subsumes a contiguous
 * range of chapters (e.g. the whole first volume). The `coversRange`
 * field is only set on consolidated entries and indicates
 * `{ start, end }` (both inclusive). For consolidated entries the
 * `chapter` field holds `end` so the array stays sortable by chapter.
 */
export const SummaryKindSchema = z.enum(["chapter", "consolidated"]);

export type SummaryKind = z.infer<typeof SummaryKindSchema>;

export const ChapterSummarySchema = z.object({
  chapter: ChapterNumberSchema,
  title: z.string(),
  characters: z.array(z.string()).default([]),
  events: z.string(),
  stateChanges: z.string().optional(),
  hookActivity: z.string().optional(),
  mood: z.string().optional(),
  chapterType: z.string().optional(),
  kind: SummaryKindSchema.default("chapter"),
  coversRange: z
    .object({
      start: ChapterNumberSchema,
      end: ChapterNumberSchema,
    })
    .optional(),
});

// ---------------------------------------------------------------------------
// Temporal facts (PM-1) — append-only point-in-time S-P-O ledger with
// validity ranges. Complements the structured entity views above: entities
// hold "current state", temporalFacts hold "what was true when".
// ---------------------------------------------------------------------------

/** PM-2: fact lifecycle. Defaults to `canonical` so pre-PM-2 facts (and
 *  raw-cast hydrated truth.json) read as canon. Promotion/contestation is
 *  driven by future reconciler/user flows; PM-2 only honours the field. */
export const FactStatusSchema = z.enum([
  "candidate",
  "canonical",
  "contested",
  "deprecated",
  "superseded",
]);
export type FactStatus = z.infer<typeof FactStatusSchema>;

export const TemporalFactSchema = z.object({
  id: z.string(),
  subject: z.string(),
  predicate: z.string(), // free-form in v1; controlled vocab deferred to PM-2
  object: z.string(),
  /** Chapter the fact became true. */
  validFrom: ChapterNumberSchema,
  /** Chapter the fact stopped holding; null = still valid (open interval). */
  validUntil: ChapterNumberSchema.nullable().default(null),
  /** Chapter whose prose asserted it. */
  sourceChapter: ChapterNumberSchema,
  /** authored = author canon; extracted = inferred by the Extractor. */
  provenance: z.enum(["authored", "extracted"]).default("extracted"),
  confidence: z.number().min(0).max(1).default(0.8),
  /** PM-2: lifecycle status; see FactStatusSchema. */
  status: FactStatusSchema.default("canonical"),
  /** PM-2: most recent chapter whose prose re-evidenced this fact. Optional;
   *  recency falls back to `sourceChapter` when absent. */
  lastEvidenceChapter: ChapterNumberSchema.optional(),
  evidenceQuote: z.string().optional(),
});

export type TemporalFact = z.infer<typeof TemporalFactSchema>;

// ---------------------------------------------------------------------------
// Fact usage stats (PM-2) — reinforcement projection. NOT canonical truth:
// retrieval-policy/attention metadata. Loose record-typed (signal/purpose as
// string keys) so writing-contracts stays decoupled from PM-2's enums; the
// strong enums live in writing-core. Shares truth.json snapshot/rewind
// lifecycle (written via applyDelta) but is a separate namespace from the
// append-only fact ledger.
// ---------------------------------------------------------------------------

export const FactUsageStatsSchema = z.object({
  positive: z.number().default(0),
  negative: z.number().default(0),
  bySignal: z.record(z.string(), z.number()).default({}),
  byPurpose: z.record(z.string(), z.number()).default({}),
  lastUsedChapter: ChapterNumberSchema.optional(),
  lastConfirmedChapter: ChapterNumberSchema.optional(),
  lastContradictedChapter: ChapterNumberSchema.optional(),
});

export type FactUsageStats = z.infer<typeof FactUsageStatsSchema>;

// ---------------------------------------------------------------------------
// Decisions (PM-5a) — chat-layer decision memory. Captures decisions the user
// settles in the orchestrator chat so they survive across sessions (the
// orchestrator stops re-asking). Narrative decisions also project an authored
// TemporalFact (see writing-core/memory/decisions.ts) so PM-2/3/4 generation
// honours them; process decisions live only here. Persisted in RuntimeState ->
// truth.json snapshot like every other bucket.
// ---------------------------------------------------------------------------

export const DecisionKindSchema = z.enum(["narrative", "process"]);
export type DecisionKind = z.infer<typeof DecisionKindSchema>;

export const DecisionStatusSchema = z.enum(["active", "superseded", "retracted"]);
export type DecisionStatus = z.infer<typeof DecisionStatusSchema>;

export const DecisionSchema = z.object({
  id: z.string(),
  text: z.string(),
  kind: DecisionKindSchema,
  rationale: z.string().optional(),
  /** prior decision id this one replaces. */
  supersedes: z.string().optional(),
  status: DecisionStatusSchema.default("active"),
  /** worldClock.currentChapter when decided. */
  decidedAtChapter: ChapterNumberSchema,
  /** provenance: which chat session settled it. */
  sessionId: z.string(),
  turnIndex: z.number().int().nonnegative().optional(),
  /** narrative only: links to the authored TemporalFact this decision projected. */
  projectedFactId: z.string().optional(),
  createdAt: z.string(), // ISO 8601
});
export type Decision = z.infer<typeof DecisionSchema>;

// ---------------------------------------------------------------------------
// Taste ledger (PM-5b) — prose taste rules (去AI味). Always-active (no temporal
// scope, no projection). Injected into writer styleSpec + auditor prose-surface.
// Seeded from the user's 消色 corpus; extended via the recordTaste consent tool.
// ---------------------------------------------------------------------------

export const TasteCategorySchema = z.enum([
  "ai-tell",
  "diction",
  "rhythm",
  "dialogue",
  "structure",
  "show-tell",
]);
export type TasteCategory = z.infer<typeof TasteCategorySchema>;

export const TasteSeveritySchema = z.enum(["hard", "soft"]);
export type TasteSeverity = z.infer<typeof TasteSeveritySchema>;

export const TasteSourceSchema = z.enum(["user_declared", "seeded"]);
export const TasteStatusSchema = z.enum(["active", "retracted"]);
export type TasteStatus = z.infer<typeof TasteStatusSchema>;

export const TasteRuleSchema = z.object({
  id: z.string(),
  text: z.string(), // human rule -> writer styleSpec + auditor prompt
  category: TasteCategorySchema,
  severity: TasteSeveritySchema, // hard -> writer must/auditor flag; soft -> tendency/diagnostic
  bannedTokens: z.array(z.string()).default([]),
  group: z.string().optional(),
  source: TasteSourceSchema.default("seeded"),
  status: TasteStatusSchema.default("active"),
  createdAt: z.string(), // ISO 8601
});
export type TasteRule = z.infer<typeof TasteRuleSchema>;

// ---------------------------------------------------------------------------
// Knowledge state (PM-6) — secret & clue ledger for 本格/fair-play mystery.
// The "reality" half complementing character.knownInfo (the "knowledge" half):
// concealed truths + reveal schedule + fairly-planted clues. Injected into
// writer ruleStack.hard (don't-leak directive) + auditor fair-play module.
// Authored via recordSecret / recordClue consent tools. Persisted in
// RuntimeState -> truth.json snapshot like every other bucket.
// ---------------------------------------------------------------------------

export const SecretKindSchema = z.enum(["culprit", "trick", "motive", "identity", "other"]);
export type SecretKind = z.infer<typeof SecretKindSchema>;

export const SecretStatusSchema = z.enum(["hidden", "revealed", "retracted"]);
export type SecretStatus = z.infer<typeof SecretStatusSchema>;

export const ClueSchema = z.object({
  id: z.string(),
  text: z.string(),
  /** chapter the clue is/should be planted. */
  plantedChapter: ChapterNumberSchema,
  /** red herring — excluded from the fair-play "was it clued?" check. */
  misleading: z.boolean().optional(),
});
export type Clue = z.infer<typeof ClueSchema>;

export const SecretSchema = z.object({
  id: z.string(),
  text: z.string(), // the concealed truth, e.g. "凶手是管家老周"
  kind: SecretKindSchema.optional(),
  /** chapter the secret is revealed to the reader. */
  revealChapter: ChapterNumberSchema,
  status: SecretStatusSchema.default("hidden"),
  clues: z.array(ClueSchema).default([]),
  createdAt: z.string(), // ISO 8601
});
export type Secret = z.infer<typeof SecretSchema>;

// ---------------------------------------------------------------------------
// Staged outlines — planner memos authored out-of-band by the orchestrator
// `plan` tool and consumed later by the normal chapter run.
// ---------------------------------------------------------------------------

export const StagedOutlineStatusSchema = z.enum(["staged", "consumed"]);
export type StagedOutlineStatus = z.infer<typeof StagedOutlineStatusSchema>;

export const StagedOutlineSchema = z.object({
  chapter: ChapterNumberSchema,
  memo: z.string(),
  // Planner frontmatter flattened so writing-contracts stays decoupled from
  // writing-agents' PlannerOutput type.
  goal: z.string(),
  isGoldenOpening: z.boolean().default(false),
  chapterTag: z.string().optional(),
  threadRefs: z.array(z.string()).default([]),
  brief: z.string().optional(),
  wordBudget: z.number().int().positive().default(3000),
  status: StagedOutlineStatusSchema.default("staged"),
  stagedAtChapter: ChapterNumberSchema,
  stagedAt: z.string(),
});
export type StagedOutline = z.infer<typeof StagedOutlineSchema>;

// ---------------------------------------------------------------------------
// Full state
// ---------------------------------------------------------------------------

export const WorldClockSchema = z.object({
  currentChapter: ChapterNumberSchema,
  storyTime: z.string().optional(),
});

/**
 * BookBible — the once-per-book setup the Architect produces.
 *
 * Stored as opaque prose strings rather than structured schemas: the
 * 5-section format (story_frame / volume_map / roles / book_rules /
 * pending_hooks) is meant to be human-edited markdown that Planner and
 * Writer dip into as context. Structured Hook entries that come out of
 * the pending_hooks table land in `RuntimeState.hooks` separately — this
 * field only holds the raw markdown so the user can re-read what the
 * Architect wrote.
 *
 * Empty strings indicate "not yet built". `Pipeline.createBook()`
 * refuses to run if `storyFrame !== ""`.
 */
export const BookBibleSchema = z.object({
  storyFrame: z.string().default(""),
  volumeMap: z.string().default(""),
  roles: z.string().default(""),
  /** book_rules YAML chunk verbatim. */
  bookRules: z.string().default(""),
  /** Raw pending_hooks markdown table, kept for round-trip / re-read. */
  rawPendingHooks: z.string().default(""),
  /** ISO 8601 timestamp set when the bible was first approved. */
  createdAt: z.string().optional(),
});

export type BookBible = z.infer<typeof BookBibleSchema>;

/**
 * Per-slice provenance: who/what last produced each piece of truth.
 *
 * Keyed by `<sliceKind>/<id>` — e.g. `hooks/H001`, `characters/lin-qiu`,
 * `summaries/047`. Used by the cross-version drift check (plan §8): if a
 * new proposal touches a slice that was generated by an older prompt
 * version, the proposal carries a warning before the user approves.
 */
export const SliceProvenanceSchema = z.object({
  agent: z.string(), // AgentName, kept as string so the union doesn't have to import
  promptVersion: z.string(), // semver of the producing prompt
  model: z.string(),
  /** Chapter that produced this provenance (matches the delta.chapter). */
  chapter: ChapterNumberSchema,
});

export type SliceProvenance = z.infer<typeof SliceProvenanceSchema>;

/**
 * P8-2 (decision ③): cheat *progress* stays in RuntimeState; the cheat
 * *definition* (maxLevel/abilities/...) lives in Codex. Keyed by the
 * CheatCodexEntry.id it tracks.
 */
export const CheatProgressSchema = z.object({
  cheatId: z.string(),
  currentLevel: z.number().int().nonnegative(),
  lastUsedChapter: ChapterNumberSchema.optional(),
});

export type CheatProgress = z.infer<typeof CheatProgressSchema>;

export const RuntimeStateSchema = z.object({
  worldClock: WorldClockSchema,
  bookBible: BookBibleSchema.default({
    storyFrame: "",
    volumeMap: "",
    roles: "",
    bookRules: "",
    rawPendingHooks: "",
  }),
  /** @deprecated P8-5: migrated to Codex. Kept for serialization + applyDelta compat; not read by agent paths when codexSeeded=true. */
  characters: z.array(CharacterSchema),
  /** @deprecated P8-5: migrated to Codex. Kept for serialization + applyDelta compat; not read by agent paths when codexSeeded=true. */
  hooks: z.array(HookSchema),
  /** @deprecated P8-5: migrated to OutlineDocument. Kept for serialization + applyDelta compat; not read by agent paths when codexSeeded=true. */
  summaries: z.array(ChapterSummarySchema),

  // Reserved for P2+ expansion. Kept as opaque records so they can be
  // serialised round-trip without losing data even before their schemas
  // are tightened.
  particleLedger: z.record(z.string(), z.unknown()).default({}),
  subplotBoard: z.record(z.string(), z.unknown()).default({}),
  emotionalArcs: z.record(z.string(), z.unknown()).default({}),

  /**
   * Slice-level provenance map. Optional in older snapshots so loading
   * pre-P2 truth files doesn't fail; treat missing keys as "unknown
   * provenance" and never trigger drift warnings on those.
   */
  provenance: z.record(z.string(), SliceProvenanceSchema).default({}),

  /**
   * PM-1: append-only temporal-fact ledger. Optional/default-[] so pre-PM-1
   * truth.json snapshots load unchanged.
   */
  temporalFacts: z.array(TemporalFactSchema).default([]),

  /**
   * PM-2: reinforcement projection, keyed by factId. Optional/default-{} so
   * pre-PM-2 truth.json (incl. raw-cast hydrate) loads unchanged.
   */
  factUsageStats: z.record(z.string(), FactUsageStatsSchema).default({}),

  /**
   * PM-5a: chat-layer decision memory. Optional/default-[] so pre-PM-5a
   * truth.json (incl. raw-cast hydrate) loads unchanged.
   */
  decisions: z.array(DecisionSchema).default([]),

  /**
   * PM-5b: prose taste rules (去AI味). Optional/default-[] so pre-PM-5b
   * truth.json (incl. raw-cast hydrate) loads unchanged.
   */
  tasteRules: z.array(TasteRuleSchema).default([]),

  /**
   * PM-6: knowledge_state — secret & clue ledger (本格 fair-play). Optional/
   * default-[] so pre-PM-6 truth.json (incl. raw-cast hydrate) loads unchanged.
   * @deprecated P8-5: migrated to Codex. Kept for serialization + applyDelta compat; not read by agent paths when codexSeeded=true.
   */
  secrets: z.array(SecretSchema).default([]),

  /**
   * Staged chapter outlines authored by the orchestrator `plan` tool. Optional/
   * default-[] so pre-feature truth.json (incl. raw-cast hydrate) loads unchanged.
   */
  stagedOutlines: z.array(StagedOutlineSchema).default([]),

  /**
   * p7-2-ad: valid continuity audit reviews (carry user acceptances). Optional/
   * default-[] so pre-p7-2-ad truth.json (incl. raw-cast hydrate) loads unchanged.
   */
  continuityAuditReviews: z.array(ContinuityAuditReviewSchema).default([]),

  /**
   * p7-2-ad: continuity audit trail — valid/failed/skipped gate runs + curator
   * parse status. Optional/default-[] for backward compat.
   */
  continuityAuditCache: z.array(ContinuityAuditCacheEntrySchema).default([]),

  /**
   * p7-2-ad Ship 5: reviewable keyword-table proposals emitted by the Curator.
   * Optional/default-[] so older truth.json snapshots load unchanged.
   */
  predicateKeywordProposals: z.array(PredicateKeywordProposalSchema).default([]),

  /**
   * p7-2-ad: chapter through which a valid continuity audit last passed. Drives
   * the schedule due-check; clamped on rewind. Absent until the first audit.
   */
  lastValidContinuityAuditChapter: z.number().int().nonnegative().optional(),

  /**
   * p7-2-ad: consecutive valid, non-blocking continuity gate passes for the
   * current book. Used to suggest a larger per-book audit interval.
   */
  consecutiveContinuityPasses: z.number().int().nonnegative().default(0),

  /**
   * p7-2-ad: per-book override. Effective interval is
   * `continuityIntervalOverride ?? global/default interval`.
   */
  continuityIntervalOverride: z
    .number()
    .int()
    .min(1)
    .max(CONTINUITY_AUDIT_SCHEDULE_BOUNDS.maxIntervalChapters)
    .optional(),

  /**
   * p7-2-ad: durable interval suggestion notifications, pending until the
   * author accepts/dismisses them.
   */
  continuityIntervalSuggestions: z
    .array(ContinuityIntervalSuggestionSchema)
    .default([]),

  /**
   * p7-3: force the next chapter to run continuity audit after a CA
   * unavailable override. This is durable because in-memory sidecar state is
   * cleared after approve and lost across restarts.
   */
  forceContinuityAuditNextChapter: z.boolean().default(false),

  /**
   * p7-3: short-lived suppression masks preventing ConflictPreflight from
   * re-flagging CA-settled issues. Optional/default-[] so pre-p7-3 truth.json
   * snapshots load unchanged.
   */
  cpfSuppressionMasks: z.array(CpfSuppressionMaskSchema).default([]),

  /**
   * p7-3: reviewable book-level rule writeback patches triggered by CPF
   * suppression mask establishment (spec §6). Optional/default-[] so pre-p7-3
   * truth.json snapshots load unchanged.
   */
  ruleWritebackPatches: z.array(RuleWritebackPatchSchema).default([]),

  /**
   * P8-2 (decision ③): cheat progression (level/lastUsed per cheat). The cheat
   * *definition* lives in Codex; progress is engine-tracked here. Optional/
   * default-[] so pre-P8-2 truth.json (incl. raw-cast hydrate) loads unchanged.
   */
  cheatProgress: z.array(CheatProgressSchema).default([]),

  /**
   * P8-2 (HR5): set true the first time the user opens the Codex panel and the
   * book is seeded from RuntimeState. While false, the Writer/Planner role
   * source stays the legacy bookBible.roles prose (zero behaviour change for
   * un-migrated books). Optional/default-false so pre-P8-2 truth.json (incl.
   * raw-cast hydrate) loads unchanged.
   */
  codexSeeded: z.boolean().default(false),
});

export type RuntimeState = z.infer<typeof RuntimeStateSchema>;
export type Character = z.infer<typeof CharacterSchema>;
export type Hook = z.infer<typeof HookSchema>;
export type ChapterSummary = z.infer<typeof ChapterSummarySchema>;

// ---------------------------------------------------------------------------
// Delta
// ---------------------------------------------------------------------------

export const HookOpsSchema = z.object({
  upsert: z.array(HookSchema).default([]),
  mention: z.array(z.string()).default([]),
  resolve: z.array(z.string()).default([]),
  defer: z.array(z.string()).default([]),
});

export const CharacterOpsSchema = z.object({
  upsert: z.array(CharacterSchema).default([]),
  remove: z.array(z.string()).default([]),
});

export const TemporalFactOpsSchema = z.object({
  upsert: z.array(TemporalFactSchema).default([]),
  /** Fact ids to close at the delta's chapter (validUntil = delta.chapter). */
  retract: z.array(z.string()).default([]),
  /** Explicitly set validUntil for a fact. */
  expire: z
    .array(z.object({ id: z.string(), until: ChapterNumberSchema }))
    .default([]),
});

export type TemporalFactOps = z.infer<typeof TemporalFactOpsSchema>;

/**
 * PM-2 usage-stats op. Dumb upsert: each entry is the FULL recomputed
 * FactUsageStats for a factId (the signal-weighting math lives in
 * writing-core/reinforcement.ts; applyDelta just sets the value). Keyed by
 * factId.
 */
export const FactUsageStatsOpsSchema = z.object({
  upsert: z.record(z.string(), FactUsageStatsSchema).default({}),
});

export type FactUsageStatsOps = z.infer<typeof FactUsageStatsOpsSchema>;

export const DecisionOpsSchema = z.object({
  upsert: z.array(DecisionSchema).default([]),
  setStatus: z
    .array(z.object({ id: z.string(), status: DecisionStatusSchema }))
    .default([]),
});
export type DecisionOps = z.infer<typeof DecisionOpsSchema>;

export const TasteRuleOpsSchema = z.object({
  upsert: z.array(TasteRuleSchema).default([]),
  setStatus: z
    .array(z.object({ id: z.string(), status: TasteStatusSchema }))
    .default([]),
});
export type TasteRuleOps = z.infer<typeof TasteRuleOpsSchema>;

export const SecretOpsSchema = z.object({
  upsert: z.array(SecretSchema).default([]),
  setStatus: z
    .array(z.object({ id: z.string(), status: SecretStatusSchema }))
    .default([]),
});
export type SecretOps = z.infer<typeof SecretOpsSchema>;

export const StagedOutlineOpsSchema = z.object({
  upsert: z.array(StagedOutlineSchema).default([]),
  setStatus: z
    .array(z.object({ chapter: ChapterNumberSchema, status: StagedOutlineStatusSchema }))
    .default([]),
});
export type StagedOutlineOps = z.infer<typeof StagedOutlineOpsSchema>;

export const ContinuityAuditReviewOpsSchema = z.object({
  upsert: z.array(ContinuityAuditReviewSchema).default([]),
  /** Append a user acceptance to an existing review. */
  addAcceptance: z
    .array(
      z.object({
        reviewId: z.string(),
        acceptance: ContinuityAcceptanceSchema,
      }),
    )
    .default([]),
});
export type ContinuityAuditReviewOps = z.infer<typeof ContinuityAuditReviewOpsSchema>;

export const ContinuityAuditCacheOpsSchema = z.object({
  upsert: z.array(ContinuityAuditCacheEntrySchema).default([]),
  setCuratorStatus: z
    .array(
      z.object({
        cacheId: z.string(),
        status: z.enum(["unparsed", "parsed", "skipped"]),
        proposalIds: z.array(z.string()).optional(),
      }),
    )
    .default([]),
});
export type ContinuityAuditCacheOps = z.infer<typeof ContinuityAuditCacheOpsSchema>;

export const PredicateKeywordProposalOpsSchema = z.object({
  upsert: z.array(PredicateKeywordProposalSchema).default([]),
  setStatus: z
    .array(z.object({ id: z.string(), status: PredicateKeywordProposalStatusSchema }))
    .default([]),
});
export type PredicateKeywordProposalOps = z.infer<
  typeof PredicateKeywordProposalOpsSchema
>;

export const CpfSuppressionMaskStatusSchema = z.enum(["active", "expired", "superseded"]);
export const CpfSuppressionMaskOpsSchema = z.object({
  upsert: z.array(CpfSuppressionMaskSchema).default([]),
  setStatus: z
    .array(z.object({ maskId: z.string(), status: CpfSuppressionMaskStatusSchema }))
    .default([]),
});
export type CpfSuppressionMaskOps = z.infer<typeof CpfSuppressionMaskOpsSchema>;

export const RuleWritebackPatchOpsSchema = z.object({
  upsert: z.array(RuleWritebackPatchSchema).default([]),
  setStatus: z
    .array(z.object({ id: z.string(), status: RuleWritebackPatchStatusSchema }))
    .default([]),
});
export type RuleWritebackPatchOps = z.infer<typeof RuleWritebackPatchOpsSchema>;

/**
 * One consolidation op: remove every summary whose `chapter` is in
 * `removeChapters`, then append `appendSummary` (which should normally
 * have `kind: "consolidated"` and `coversRange` set). The Consolidator
 * agent emits these inside a regular StatePatchProposal — the user
 * approves the proposal exactly like a per-chapter one before the
 * collapse actually lands.
 */
export const SummaryConsolidationSchema = z.object({
  removeChapters: z.array(ChapterNumberSchema),
  appendSummary: ChapterSummarySchema,
});

export type SummaryConsolidation = z.infer<typeof SummaryConsolidationSchema>;

export const RuntimeStateDeltaSchema = z.object({
  chapter: ChapterNumberSchema,
  worldClockPatch: WorldClockSchema.partial().optional(),
  characterOps: CharacterOpsSchema.optional(),
  hookOps: HookOpsSchema.optional(),
  summaryAppends: z.array(ChapterSummarySchema).default([]),
  summaryConsolidations: z.array(SummaryConsolidationSchema).default([]),
  /** Partial overwrite of BookBible. Architect produces a full patch on
   *  createBook; later edits (re-architect, manual fixups) can patch a
   *  single section. Only present fields update; absent fields stay. */
  bookBiblePatch: BookBibleSchema.partial().optional(),
  temporalFactOps: TemporalFactOpsSchema.optional(),
  factUsageStatsOps: FactUsageStatsOpsSchema.optional(),
  decisionOps: DecisionOpsSchema.optional(),
  tasteRuleOps: TasteRuleOpsSchema.optional(),
  secretOps: SecretOpsSchema.optional(),
  stagedOutlineOps: StagedOutlineOpsSchema.optional(),
  continuityAuditReviewOps: ContinuityAuditReviewOpsSchema.optional(),
  continuityAuditCacheOps: ContinuityAuditCacheOpsSchema.optional(),
  predicateKeywordProposalOps: PredicateKeywordProposalOpsSchema.optional(),
  cpfSuppressionMaskOps: CpfSuppressionMaskOpsSchema.optional(),
  ruleWritebackPatchOps: RuleWritebackPatchOpsSchema.optional(),
  notes: z.array(z.string()).default([]),
});

export type RuntimeStateDelta = z.infer<typeof RuntimeStateDeltaSchema>;
export type HookOps = z.infer<typeof HookOpsSchema>;
export type CharacterOps = z.infer<typeof CharacterOpsSchema>;

// ---------------------------------------------------------------------------
// Empty state helper (typed initial value)
// ---------------------------------------------------------------------------

export function emptyRuntimeState(): RuntimeState {
  return {
    worldClock: { currentChapter: 0 },
    bookBible: {
      storyFrame: "",
      volumeMap: "",
      roles: "",
      bookRules: "",
      rawPendingHooks: "",
    },
    characters: [],
    hooks: [],
    summaries: [],
    particleLedger: {},
    subplotBoard: {},
    emotionalArcs: {},
    provenance: {},
    temporalFacts: [],
    factUsageStats: {},
    decisions: [],
    tasteRules: [],
    secrets: [],
    stagedOutlines: [],
    continuityAuditReviews: [],
    continuityAuditCache: [],
    predicateKeywordProposals: [],
    // lastValidContinuityAuditChapter intentionally omitted (optional/undefined).
    consecutiveContinuityPasses: 0,
    continuityIntervalSuggestions: [],
    forceContinuityAuditNextChapter: false,
    cpfSuppressionMasks: [],
    ruleWritebackPatches: [],
    cheatProgress: [],
    codexSeeded: false,
  };
}

/** True iff this state has never had a book built (Architect not yet run). */
export function isBlankBook(state: RuntimeState): boolean {
  return state.bookBible.storyFrame === "" && state.bookBible.roles === "";
}

/**
 * Build the set of slice keys that `delta` will touch. Used by the
 * cross-version drift check: any key in the returned list whose
 * existing provenance has a different major or minor prompt version
 * than the new generator's is a drift candidate.
 */
export function deltaSliceKeys(delta: RuntimeStateDelta): readonly string[] {
  const keys: string[] = [];
  for (const c of delta.characterOps?.upsert ?? []) keys.push(`characters/${c.id}`);
  for (const id of delta.characterOps?.remove ?? []) keys.push(`characters/${id}`);
  for (const h of delta.hookOps?.upsert ?? []) keys.push(`hooks/${h.id}`);
  for (const id of delta.hookOps?.mention ?? []) keys.push(`hooks/${id}`);
  for (const id of delta.hookOps?.resolve ?? []) keys.push(`hooks/${id}`);
  for (const id of delta.hookOps?.defer ?? []) keys.push(`hooks/${id}`);
  for (const s of delta.summaryAppends ?? []) keys.push(`summaries/${s.chapter}`);
  // `summaryConsolidations` is required at the type level (Zod default fills
  // it during parse), but raw object literals built by tests / fixtures may
  // omit it. Tolerate that — never crash on a perfectly valid older delta.
  for (const c of delta.summaryConsolidations ?? []) {
    keys.push(`summaries/${c.appendSummary.chapter}`);
    for (const ch of c.removeChapters) keys.push(`summaries/${ch}`);
  }
  // BookBible sections get tracked per-field so cross-version drift can
  // tell "Architect touched roles" apart from "Architect touched bookRules".
  const bbp = delta.bookBiblePatch;
  if (bbp) {
    if (bbp.storyFrame !== undefined) keys.push("bookBible/storyFrame");
    if (bbp.volumeMap !== undefined) keys.push("bookBible/volumeMap");
    if (bbp.roles !== undefined) keys.push("bookBible/roles");
    if (bbp.bookRules !== undefined) keys.push("bookBible/bookRules");
    if (bbp.rawPendingHooks !== undefined) keys.push("bookBible/rawPendingHooks");
  }
  for (const f of delta.temporalFactOps?.upsert ?? []) keys.push(`facts/${f.id}`);
  for (const id of delta.temporalFactOps?.retract ?? []) keys.push(`facts/${id}`);
  for (const e of delta.temporalFactOps?.expire ?? []) keys.push(`facts/${e.id}`);
  for (const factId of Object.keys(delta.factUsageStatsOps?.upsert ?? {})) {
    keys.push(`usage/${factId}`);
  }
  for (const d of delta.decisionOps?.upsert ?? []) keys.push(`decisions/${d.id}`);
  for (const s of delta.decisionOps?.setStatus ?? []) keys.push(`decisions/${s.id}`);
  for (const t of delta.tasteRuleOps?.upsert ?? []) keys.push(`taste/${t.id}`);
  for (const s of delta.tasteRuleOps?.setStatus ?? []) keys.push(`taste/${s.id}`);
  for (const s of delta.secretOps?.upsert ?? []) keys.push(`secrets/${s.id}`);
  for (const s of delta.secretOps?.setStatus ?? []) keys.push(`secrets/${s.id}`);
  for (const r of delta.continuityAuditReviewOps?.upsert ?? [])
    keys.push(`continuityReviews/${r.reviewId}`);
  for (const a of delta.continuityAuditReviewOps?.addAcceptance ?? [])
    keys.push(`continuityReviews/${a.reviewId}`);
  for (const c of delta.continuityAuditCacheOps?.upsert ?? [])
    keys.push(`continuityCache/${c.cacheId}`);
  for (const s of delta.continuityAuditCacheOps?.setCuratorStatus ?? [])
    keys.push(`continuityCache/${s.cacheId}`);
  for (const p of delta.predicateKeywordProposalOps?.upsert ?? [])
    keys.push(`proposals/${p.id}`);
  for (const s of delta.predicateKeywordProposalOps?.setStatus ?? [])
    keys.push(`proposals/${s.id}`);
  for (const m of delta.cpfSuppressionMaskOps?.upsert ?? [])
    keys.push(`cpfMasks/${m.maskId}`);
  for (const s of delta.cpfSuppressionMaskOps?.setStatus ?? [])
    keys.push(`cpfMasks/${s.maskId}`);
  for (const p of delta.ruleWritebackPatchOps?.upsert ?? [])
    keys.push(`ruleWritebackPatches/${p.id}`);
  for (const s of delta.ruleWritebackPatchOps?.setStatus ?? [])
    keys.push(`ruleWritebackPatches/${s.id}`);
  return keys;
}
