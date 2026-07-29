import { z } from "zod";

export const SYNOPSIS_TARGET_MIN_CHARS = 200;
export const SYNOPSIS_TARGET_MAX_CHARS = 400;

/**
 * Evidence returned by Synopsis together with reader-facing synopsis prose.
 * The evidence is validation metadata, not a second synopsis body.
 */
export const SynopsisCoverageSchema = z
  .object({
    titleExplanation: z.string().min(1),
    crisis: z.string().min(1),
    cheatMechanism: z.string().min(1),
    hook: z.string().min(1),
  })
  .strict();
export type SynopsisCoverage = z.infer<typeof SynopsisCoverageSchema>;

export const SynopsisSubmissionSchema = z
  .object({
    text: z.string().min(1),
    coverage: SynopsisCoverageSchema,
  })
  .strict();
export type SynopsisSubmission = z.infer<typeof SynopsisSubmissionSchema>;

export const SynopsisPhaseSchema = z.enum([
  "pre-bible",
  "pre-chapter-one",
  "canonical",
]);
export type SynopsisPhase = z.infer<typeof SynopsisPhaseSchema>;

export const SynopsisVersionSourceSchema = z.enum([
  "author",
  "synopsis",
  /** Legacy value kept so existing books remain readable after agent decoupling. */
  "architect",
  "legacy",
  "restore",
]);
export type SynopsisVersionSource = z.infer<typeof SynopsisVersionSourceSchema>;

export const SynopsisVersionSchema = z
  .object({
    version: z.number().int().positive(),
    /** Author versions may intentionally clear the synopsis before finalization. */
    text: z.string(),
    source: SynopsisVersionSourceSchema,
    createdAt: z.string().min(1),
    baseVersion: z.number().int().nonnegative().optional(),
    draftIndex: z.number().int().positive().optional(),
    draftRevision: z.number().int().positive().optional(),
    restoredFromVersion: z.number().int().positive().optional(),
  })
  .strict();
export type SynopsisVersion = z.infer<typeof SynopsisVersionSchema>;

/**
 * A post-Chapter-1 Synopsis candidate. It is not part of the canonical
 * version chain until explicitly accepted.
 */
export const SynopsisProposalSchema = z
  .object({
    id: z.string().min(1),
    text: z.string().min(1),
    baseVersion: z.number().int().nonnegative(),
    createdAt: z.string().min(1),
    draftIndex: z.number().int().positive(),
    draftRevision: z.number().int().positive(),
    coverageValidated: z.literal(true),
  })
  .strict();
export type SynopsisProposal = z.infer<typeof SynopsisProposalSchema>;

export const SynopsisStateSchema = z
  .object({
    schemaVersion: z.literal(1),
    phase: SynopsisPhaseSchema,
    /** 0 means that the book has no published synopsis yet. */
    activeVersion: z.number().int().nonnegative(),
    versions: z.array(SynopsisVersionSchema),
    pendingProposals: z.array(SynopsisProposalSchema),
  })
  .strict()
  .superRefine((state, ctx) => {
    const seenVersions = new Set<number>();
    for (let index = 0; index < state.versions.length; index += 1) {
      const version = state.versions[index]!;
      if (version.version !== index + 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "synopsis versions must form one contiguous append-only chain",
          path: ["versions", index, "version"],
        });
      }
      if (seenVersions.has(version.version)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate synopsis version ${version.version}`,
          path: ["versions", index, "version"],
        });
      }
      seenVersions.add(version.version);
    }
    if (state.activeVersion === 0 && state.versions.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "activeVersion 0 requires an empty version chain",
        path: ["activeVersion"],
      });
    }
    if (state.activeVersion > 0 && !seenVersions.has(state.activeVersion)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "activeVersion must reference a stored synopsis version",
        path: ["activeVersion"],
      });
    }
    const latestVersion = state.versions.at(-1)?.version ?? 0;
    if (state.activeVersion !== latestVersion) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "activeVersion must be the latest appended synopsis version",
        path: ["activeVersion"],
      });
    }
    const active = state.versions.at(-1);
    if (
      state.phase !== "pre-bible"
      && (!active || active.text.trim().length === 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "a published synopsis phase requires non-empty synopsis text",
        path: ["activeVersion"],
      });
    }
    const proposalIds = new Set<string>();
    for (let index = 0; index < state.pendingProposals.length; index += 1) {
      const proposal = state.pendingProposals[index]!;
      if (proposalIds.has(proposal.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate synopsis proposal ${proposal.id}`,
          path: ["pendingProposals", index, "id"],
        });
      }
      proposalIds.add(proposal.id);
      if (!seenVersions.has(proposal.baseVersion)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "proposal baseVersion must reference the canonical chain",
          path: ["pendingProposals", index, "baseVersion"],
        });
      }
      if (state.phase !== "canonical") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "pending proposals are only valid in canonical phase",
          path: ["pendingProposals", index],
        });
      }
    }
  });
export type SynopsisState = z.infer<typeof SynopsisStateSchema>;

export function activeSynopsisVersion(
  state: SynopsisState,
): SynopsisVersion | undefined {
  if (state.activeVersion === 0) return undefined;
  return state.versions.find((version) => version.version === state.activeVersion);
}
