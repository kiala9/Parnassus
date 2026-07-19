/**
 * StatePatchProposal — never apply state changes directly.
 *
 * The Reconciler outputs proposals, not new state. A proposal carries:
 *   - jsonDelta:  the immutable patch (typed by RuntimeStateDelta)
 *   - diffView:   pre-rendered diffs (line / table / yaml-patch) so the
 *                 review UI doesn't have to compute them
 *   - rationale:  the LLM's explanation of why this change
 *   - generatedBy: which agent + version + model produced it (for the
 *                 prompt-version drift check and audit trail)
 *
 * Only after `approve(proposalId)` does the core's StoreApply path run.
 * `reject` and `edit` are first-class outcomes.
 */

import { z } from "zod";
import {
  CheckpointCodexOpSchema,
  ReconcilerCodexEmissionSchema,
} from "./codex-mutation.js";
import { RuntimeStateDeltaSchema } from "./state.js";

export const ProposalGeneratedBySchema = z.object({
  agent: z.string(),
  agentVersion: z.string(),
  promptVersion: z.string(),
  model: z.string(),
  provider: z.string(),
});

export const DiffViewSchema = z.object({
  line: z.string(), // unified line-diff for terminals
  table: z.string(), // markdown table diff for richer UIs
  yamlPatch: z.string(), // RFC 6902 JSON-Patch rendered as YAML
});

export const ProposalDecisionSchema = z.enum([
  "pending",
  "approved",
  "rejected",
  "edited",
  "superseded",
]);

/**
 * Cross-version drift warning per slice. Computed at reconcile-time
 * (plan §8) when the new proposal touches a slice whose existing
 * provenance has a different major.minor prompt version.
 */
export const CrossVersionWarningSchema = z.object({
  sliceKey: z.string(), // e.g. "hooks/H001"
  existingPromptVersion: z.string(),
  existingAgent: z.string(),
  newPromptVersion: z.string(),
  newAgent: z.string(),
});

export type CrossVersionWarning = z.infer<typeof CrossVersionWarningSchema>;

export const StoryConflictWarningSchema = z.object({
  id: z.string(),
  kind: z.enum(["exclusive_state_overlap", "missing_transition"]),
  severity: z.enum(["block", "warn", "info"]),
  subject: z.string(),
  predicateFamily: z.string(),
  oldFactIds: z.array(z.string()),
  newFactIds: z.array(z.string()),
  chapters: z
    .array(z.number().int().nonnegative())
    .refine(
      (chapters) =>
        chapters.every((chapter, index) =>
          index === 0 || chapter > (chapters[index - 1] as number),
        ),
      { message: "chapters must be sorted and unique" },
    ),
  oldObject: z.string().optional(),
  newObject: z.string().optional(),
  evidence: z
    .object({
      old: z.string().optional(),
      new: z.string().optional(),
    })
    .optional(),
  explanation: z.string(),
  suggestedAction: z.string(),
});

export type StoryConflictWarning = z.infer<typeof StoryConflictWarningSchema>;

/**
 * P7-2 Ship 3a: a one-glance risk rollup the reconciler derives from
 * `storyConflictWarnings`. The review UI uses `riskLevel` to colour the
 * proposal header and `reasons` to spell out why. Decoupled from the raw
 * warnings so consumers can show a verdict without re-deriving severity.
 *   - high   : at least one `block` conflict
 *   - medium : at least one `warn` conflict (no blocks)
 *   - low    : no conflicts (or only `info`)
 */
export const RiskBriefSchema = z.object({
  riskLevel: z.enum(["low", "medium", "high"]),
  reasons: z.array(z.string()),
});

export type RiskBrief = z.infer<typeof RiskBriefSchema>;

/** Collision-proof joiner for the rollup dedup key (NUL via fromCharCode —
 *  kept out of string-literal escape form deliberately; tooling kept
 *  mangling the escape sequence into a real control byte). */
const RISK_KEY_SEP = String.fromCharCode(0);

/**
 * Roll a list of StoryConflictWarnings up into a single RiskBrief verdict.
 * `block` dominates → high; otherwise any `warn` → medium; otherwise (none,
 * or only `info`) → low. `reasons` lists every conflict so the review UI
 * can show the "why" without re-walking the raw warnings.
 *
 * Lives in contracts (moved from writing-agents, Component 5 v4) because
 * both the reconciler (initial proposal build) and the pipeline's 小CA
 * re-check (after watchdog increments) must produce the identical rollup.
 */
export function computeRiskBrief(
  warnings: ReadonlyArray<StoryConflictWarning>,
): RiskBrief {
  const reasonCounts = new Map<string, { reason: string; count: number }>();
  for (const w of warnings) {
    const chapters = w.chapters.join("/");
    const key = [w.subject, w.predicateFamily, chapters].join(RISK_KEY_SEP);
    const reason = `${w.subject} 的 ${w.predicateFamily} 有冲突（第 ${chapters} 章）`;
    const existing = reasonCounts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      reasonCounts.set(key, { reason, count: 1 });
    }
  }
  const reasons = [...reasonCounts.values()].map(({ reason, count }) =>
    count > 1 ? `${reason}（×${count}）` : reason,
  );
  const hasBlock = warnings.some((w) => w.severity === "block");
  const hasWarn = warnings.some((w) => w.severity === "warn");
  const riskLevel: RiskBrief["riskLevel"] = hasBlock
    ? "high"
    : hasWarn
      ? "medium"
      : "low";
  return { riskLevel, reasons };
}

export const StatePatchProposalSchema = z.object({
  proposalId: z.string(),
  generatedAt: z.string(), // ISO 8601
  generatedBy: ProposalGeneratedBySchema,
  chapter: z.number().int().nonnegative(),
  jsonDelta: RuntimeStateDeltaSchema,
  diffView: DiffViewSchema,
  rationale: z.string(),
  /** Empty array (default) when no slices conflict. Populated by Pipeline
   *  at reconcile-time. UI should surface these to the user before approve. */
  crossVersionWarnings: z.array(CrossVersionWarningSchema).default([]),
  storyConflictWarnings: z.array(StoryConflictWarningSchema).default([]).optional(),
  /** P7-2 Ship 3a: one-glance risk rollup derived from storyConflictWarnings.
   *  Defaulted so pre-Ship-3a proposal literals/builders stay valid; the
   *  Reconciler overwrites it at parse-time. */
  riskBrief: RiskBriefSchema.default({ riskLevel: "low", reasons: [] }).optional(),
  decision: ProposalDecisionSchema.default("pending"),
  decidedAt: z.string().optional(),
  decidedBy: z.string().optional(),
  editedDelta: RuntimeStateDeltaSchema.optional(),
  /** P9 RECON-EMIT: typed, evidence-bearing output for policy review. */
  codexEmission: ReconcilerCodexEmissionSchema.optional(),
  /** @deprecated Pre-P9 checkpoint compatibility only. New Reconciler runs
   * emit `codexEmission` and never populate this loose op array. */
  codexOps: z.array(CheckpointCodexOpSchema).optional(),
}).superRefine((proposal, ctx) => {
  if (proposal.jsonDelta.chapter !== proposal.chapter) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "jsonDelta chapter must match proposal chapter",
      path: ["jsonDelta", "chapter"],
    });
  }
  if (proposal.codexEmission !== undefined && proposal.codexOps !== undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "codexEmission and legacy codexOps are mutually exclusive",
      path: ["codexEmission"],
    });
  }
  proposal.codexEmission?.intents.forEach((intent, index) => {
    if (intent.sourceChapter !== proposal.chapter) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "codex intent sourceChapter must match proposal chapter",
        path: ["codexEmission", "intents", index, "sourceChapter"],
      });
    }
  });
  proposal.codexEmission?.draftProposals.forEach((draft, draftIndex) => {
    draft.intents.forEach((intent, intentIndex) => {
      if (intent.sourceChapter !== proposal.chapter) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "codex draft intent sourceChapter must match proposal chapter",
          path: [
            "codexEmission",
            "draftProposals",
            draftIndex,
            "intents",
            intentIndex,
            "sourceChapter",
          ],
        });
      }
    });
  });
});

export type StatePatchProposal = z.infer<typeof StatePatchProposalSchema>;
export type ProposalDecision = z.infer<typeof ProposalDecisionSchema>;
export type DiffView = z.infer<typeof DiffViewSchema>;
export type ProposalGeneratedBy = z.infer<typeof ProposalGeneratedBySchema>;
