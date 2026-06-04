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
  kind: z.enum(["exclusive_state_overlap"]),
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
  decision: ProposalDecisionSchema.default("pending"),
  decidedAt: z.string().optional(),
  decidedBy: z.string().optional(),
  editedDelta: RuntimeStateDeltaSchema.optional(),
});

export type StatePatchProposal = z.infer<typeof StatePatchProposalSchema>;
export type ProposalDecision = z.infer<typeof ProposalDecisionSchema>;
export type DiffView = z.infer<typeof DiffViewSchema>;
export type ProposalGeneratedBy = z.infer<typeof ProposalGeneratedBySchema>;
