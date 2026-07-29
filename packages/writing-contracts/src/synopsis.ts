import { z } from "zod";

export const SYNOPSIS_TARGET_MIN_CHARS = 160;
export const SYNOPSIS_TARGET_MAX_CHARS = 360;
export const SYNOPSIS_HARD_MIN_CHARS = 80;
export const SYNOPSIS_HARD_MAX_CHARS = 520;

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

export const SynopsisPresentationSchema = z.enum([
  "scene",
  "progression",
  "reaction",
  "interface",
  "compact",
]);
export type SynopsisPresentation = z.infer<typeof SynopsisPresentationSchema>;

export const SynopsisCandidateIdSchema = z.enum(["A", "B", "C"]);
export type SynopsisCandidateId = z.infer<typeof SynopsisCandidateIdSchema>;

export const SynopsisCandidateSchema = SynopsisSubmissionSchema.extend({
  id: SynopsisCandidateIdSchema,
  presentation: SynopsisPresentationSchema,
}).strict();
export type SynopsisCandidate = z.infer<typeof SynopsisCandidateSchema>;

/**
 * One Synopsis invocation returns three genuinely different presentations of
 * the same Architect-owned opening contract. The set is transient review
 * material; accepting one candidate stores only its reader-facing text.
 */
export const SynopsisCandidateSetSchema = z
  .object({
    schemaVersion: z.literal(2),
    candidates: z.tuple([
      SynopsisCandidateSchema,
      SynopsisCandidateSchema,
      SynopsisCandidateSchema,
    ]),
  })
  .strict()
  .superRefine((set, ctx) => {
    const expectedIds = ["A", "B", "C"] as const;
    const presentations = new Set<string>();
    const texts = new Set<string>();
    for (let index = 0; index < set.candidates.length; index += 1) {
      const candidate = set.candidates[index]!;
      if (candidate.id !== expectedIds[index]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `candidate ${index + 1} must use id ${expectedIds[index]}`,
          path: ["candidates", index, "id"],
        });
      }
      if (presentations.has(candidate.presentation)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "all three candidates must use different presentation modes",
          path: ["candidates", index, "presentation"],
        });
      }
      presentations.add(candidate.presentation);
      const normalizedText = candidate.text.replace(/\s+/g, "");
      if (texts.has(normalizedText)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "all three candidates must contain different prose",
          path: ["candidates", index, "text"],
        });
      }
      texts.add(normalizedText);
    }
  });
export type SynopsisCandidateSet = z.infer<typeof SynopsisCandidateSetSchema>;

export const OpeningPromiseKindSchema = z.enum([
  "title-explanation",
  "crisis",
  "cheat-mechanism",
  "serial-hook",
  "fanfic-anchor",
]);
export type OpeningPromiseKind = z.infer<typeof OpeningPromiseKindSchema>;

export const OpeningPromiseStatusSchema = z.enum([
  "pending",
  "introduced",
  "demonstrated",
  "established",
]);
export type OpeningPromiseStatus = z.infer<typeof OpeningPromiseStatusSchema>;

export const ArchitectOpeningPromiseSchema = z
  .object({
    id: z.string().min(1),
    kind: OpeningPromiseKindSchema,
    claim: z.string().min(1),
    architectureRefs: z.array(z.string().min(1)).min(1),
    proofCriteria: z.array(z.string().min(1)).min(1).max(4),
    dueByChapter: z.number().int().positive(),
    targetStatus: OpeningPromiseStatusSchema.exclude(["pending"]),
  })
  .strict();
export type ArchitectOpeningPromise = z.infer<
  typeof ArchitectOpeningPromiseSchema
>;

/**
 * Architect owns the opening window and its scheduled reader promises.
 * Synopsis may phrase these promises, but may neither invent nor reschedule
 * them.
 */
export const ArchitectOpeningContractSchema = z
  .object({
    schemaVersion: z.literal(1),
    startChapter: z.literal(1),
    endChapter: z.number().int().positive(),
    promises: z.array(ArchitectOpeningPromiseSchema).min(4).max(6),
  })
  .strict()
  .superRefine((contract, ctx) => {
    const seenIds = new Set<string>();
    const seenKinds = new Set<OpeningPromiseKind>();
    for (let index = 0; index < contract.promises.length; index += 1) {
      const promise = contract.promises[index]!;
      if (seenIds.has(promise.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate opening promise id ${promise.id}`,
          path: ["promises", index, "id"],
        });
      }
      seenIds.add(promise.id);
      if (seenKinds.has(promise.kind)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate opening promise kind ${promise.kind}`,
          path: ["promises", index, "kind"],
        });
      }
      seenKinds.add(promise.kind);
      if (promise.dueByChapter > contract.endChapter) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "promise deadline must fall inside the opening contract",
          path: ["promises", index, "dueByChapter"],
        });
      }
    }
    for (const required of [
      "title-explanation",
      "crisis",
      "cheat-mechanism",
      "serial-hook",
    ] as const) {
      if (!seenKinds.has(required)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `opening contract requires ${required}`,
          path: ["promises"],
        });
      }
    }
  });
export type ArchitectOpeningContract = z.infer<
  typeof ArchitectOpeningContractSchema
>;

export const OpeningPromiseProgressSchema = z
  .object({
    promiseId: z.string().min(1),
    status: OpeningPromiseStatusSchema,
    lastUpdatedChapter: z.number().int().positive().optional(),
    evidence: z.string().min(1).optional(),
  })
  .strict();
export type OpeningPromiseProgress = z.infer<
  typeof OpeningPromiseProgressSchema
>;

export const OpeningContractDeviationSchema = z
  .object({
    chapter: z.number().int().positive(),
    promiseIds: z.array(z.string().min(1)).min(1),
    reason: z.literal("forced-accept"),
    createdAt: z.string().min(1),
  })
  .strict();
export type OpeningContractDeviation = z.infer<
  typeof OpeningContractDeviationSchema
>;

export const SynopsisOpeningContractStateSchema = z
  .object({
    schemaVersion: z.literal(1),
    architectDraftIndex: z.number().int().positive(),
    architectRevision: z.number().int().positive(),
    publishedWithSynopsisVersion: z.number().int().positive(),
    definition: ArchitectOpeningContractSchema,
    progress: z.array(OpeningPromiseProgressSchema),
    deviations: z.array(OpeningContractDeviationSchema),
  })
  .strict()
  .superRefine((state, ctx) => {
    const promiseIds = new Set(state.definition.promises.map((promise) => promise.id));
    const progressIds = new Set<string>();
    for (let index = 0; index < state.progress.length; index += 1) {
      const progress = state.progress[index]!;
      if (!promiseIds.has(progress.promiseId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "opening progress must reference a contract promise",
          path: ["progress", index, "promiseId"],
        });
      }
      if (progressIds.has(progress.promiseId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate opening progress for ${progress.promiseId}`,
          path: ["progress", index, "promiseId"],
        });
      }
      progressIds.add(progress.promiseId);
    }
    for (const promiseId of promiseIds) {
      if (!progressIds.has(promiseId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `missing opening progress for ${promiseId}`,
          path: ["progress"],
        });
      }
    }
  });
export type SynopsisOpeningContractState = z.infer<
  typeof SynopsisOpeningContractStateSchema
>;

export const OpeningContractAssessmentSchema = z
  .object({
    promiseId: z.string().min(1),
    status: OpeningPromiseStatusSchema,
    evidence: z.string().min(1).optional(),
    rationale: z.string().min(1).optional(),
  })
  .strict();
export type OpeningContractAssessment = z.infer<
  typeof OpeningContractAssessmentSchema
>;

export interface OpeningContractTask {
  readonly promiseId: string;
  readonly kind: OpeningPromiseKind;
  readonly claim: string;
  readonly architectureRefs: readonly string[];
  readonly proofCriteria: readonly string[];
  readonly dueByChapter: number;
  readonly targetStatus: Exclude<OpeningPromiseStatus, "pending">;
  readonly currentStatus: OpeningPromiseStatus;
  /** This promise reaches its Architect-owned deadline in the current chapter. */
  readonly due: boolean;
  /** This promise missed its deadline in an earlier accepted chapter. */
  readonly overdue: boolean;
}

const OPENING_STATUS_RANK: Readonly<Record<OpeningPromiseStatus, number>> = {
  pending: 0,
  introduced: 1,
  demonstrated: 2,
  established: 3,
};

export function openingPromiseStatusAtLeast(
  current: OpeningPromiseStatus,
  target: OpeningPromiseStatus,
): boolean {
  return OPENING_STATUS_RANK[current] >= OPENING_STATUS_RANK[target];
}

export function openingContractTasksForChapter(
  state: SynopsisOpeningContractState | undefined,
  chapter: number,
): readonly OpeningContractTask[] {
  if (!state || chapter < state.definition.startChapter) return [];
  const progressById = new Map(
    state.progress.map((progress) => [progress.promiseId, progress] as const),
  );
  return state.definition.promises.flatMap((promise) => {
    const currentStatus = progressById.get(promise.id)?.status ?? "pending";
    const fulfilled = openingPromiseStatusAtLeast(
      currentStatus,
      promise.targetStatus,
    );
    // N closes Architect's planned opening range, not the obligation itself.
    // A force-accepted miss must therefore remain actionable in N+1 onward.
    if (chapter > state.definition.endChapter && fulfilled) return [];
    return [{
      promiseId: promise.id,
      kind: promise.kind,
      claim: promise.claim,
      architectureRefs: promise.architectureRefs,
      proofCriteria: promise.proofCriteria,
      dueByChapter: promise.dueByChapter,
      targetStatus: promise.targetStatus,
      currentStatus,
      due: chapter === promise.dueByChapter && !fulfilled,
      overdue: chapter > promise.dueByChapter && !fulfilled,
    }];
  });
}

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
    openingContract: SynopsisOpeningContractStateSchema.optional(),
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
    if (
      state.openingContract
      && !seenVersions.has(state.openingContract.publishedWithSynopsisVersion)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "opening contract must reference a stored synopsis version",
        path: ["openingContract", "publishedWithSynopsisVersion"],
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
