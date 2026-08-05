import { z } from "zod";

export const SYNOPSIS_TARGET_MIN_CHARS = 140;
export const SYNOPSIS_TARGET_MAX_CHARS = 240;
export const SYNOPSIS_HARD_MIN_CHARS = 80;
export const SYNOPSIS_HARD_MAX_CHARS = 320;

/**
 * Normalize and count the reader-visible characters in synopsis prose.
 *
 * Generation guidance must not vary with line-ending style, Unicode
 * normalization form, or formatting-only characters. `Array.from` iterates
 * Unicode code points, so astral characters count once rather than once per
 * UTF-16 code unit.
 */
function normalizeSynopsisVisibleText(text: string): string {
  return text
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\p{White_Space}\p{Default_Ignorable_Code_Point}]/gu, "");
}

/**
 * Shared comparison normalization for host-compiled Workset text, model quotes,
 * and final candidate prose. Unlike the visible-character counter, this keeps
 * word boundaries while making Unicode form, line endings, and formatting-only
 * code points irrelevant.
 */
export function normalizeSynopsisComparisonText(text: string): string {
  return text
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\p{Default_Ignorable_Code_Point}]/gu, "")
    .replace(/[\p{White_Space}]+/gu, " ")
    .trim();
}

export function countSynopsisVisibleCharacters(text: string): number {
  return Array.from(normalizeSynopsisVisibleText(text)).length;
}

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

/** A stable reference to an item in the host-compiled Synopsis workset. */
export const SynopsisWorksetItemRefSchema = z
  .string()
  .refine(
    (value) => countSynopsisVisibleCharacters(value) > 0,
    "workset item refs must contain a visible character",
  );
export type SynopsisWorksetItemRef = z.infer<typeof SynopsisWorksetItemRefSchema>;

function uniqueWorksetRefsSchema(label: string) {
  return z
    .array(SynopsisWorksetItemRefSchema)
    .min(1)
    .superRefine((refs, ctx) => {
      const seen = new Set<string>();
      for (let index = 0; index < refs.length; index += 1) {
        const ref = refs[index]!;
        if (seen.has(ref)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${label} must not contain duplicate item refs`,
            path: [index],
          });
        }
        seen.add(ref);
      }
    });
}

/** Metadata that identifies the exact immutable source workset for V3. */
export const SynopsisWorksetBindingSchema = z
  .object({
    compilerVersion: z
      .string()
      .refine(
        (value) => countSynopsisVisibleCharacters(value) > 0,
        "compilerVersion must contain a visible character",
      ),
    sourceRevisionRefs: uniqueWorksetRefsSchema("sourceRevisionRefs"),
    worksetDigest: z
      .string()
      .refine(
        (value) => countSynopsisVisibleCharacters(value) > 0,
        "worksetDigest must contain a visible character",
      ),
  })
  .strict();
export type SynopsisWorksetBinding = z.infer<typeof SynopsisWorksetBindingSchema>;

export const SynopsisCoverageBasisSchema = z.enum([
  "titleExplanation",
  "crisis",
  "cheatMechanism",
  "hook",
]);
export type SynopsisCoverageBasis = z.infer<typeof SynopsisCoverageBasisSchema>;

export const SynopsisWorksetItemKindSchema = z.enum([
  "book-title",
  "title-rationale",
  "opening-promise",
  "story-frame",
  "opening-volume",
  "codex",
  "pending-hook",
  "current-synopsis",
  "author-instruction",
]);
export type SynopsisWorksetItemKind = z.infer<typeof SynopsisWorksetItemKindSchema>;

export const SynopsisWorksetSourceSchema = z.enum([
  "book-metadata",
  "opening-contract",
  "story-frame",
  "opening-volume",
  "codex",
  "pending-hooks",
  "synopsis",
  "instruction",
]);
export type SynopsisWorksetSource = z.infer<typeof SynopsisWorksetSourceSchema>;

export const SynopsisWorksetVisibilitySchema = z.enum(["public", "private"]);
export type SynopsisWorksetVisibility = z.infer<
  typeof SynopsisWorksetVisibilitySchema
>;

export const SynopsisWorksetItemSchema = z
  .object({
    ref: SynopsisWorksetItemRefSchema,
    kind: SynopsisWorksetItemKindSchema,
    source: SynopsisWorksetSourceSchema,
    label: z.string().refine(
      (value) => countSynopsisVisibleCharacters(value) > 0,
      "workset item labels must contain a visible character",
    ),
    text: z.string().refine(
      (value) => countSynopsisVisibleCharacters(value) > 0,
      "workset item text must contain a visible character",
    ),
    visibility: SynopsisWorksetVisibilitySchema,
    coverageBases: z.array(SynopsisCoverageBasisSchema),
    provenance: z
      .object({
        sourceRevisionRef: SynopsisWorksetItemRefSchema,
        path: z.string().refine(
          (value) => countSynopsisVisibleCharacters(value) > 0,
          "workset provenance paths must contain a visible character",
        ),
      })
      .strict(),
  })
  .strict()
  .superRefine((item, ctx) => {
    const seen = new Set<SynopsisCoverageBasis>();
    for (let index = 0; index < item.coverageBases.length; index += 1) {
      const basis = item.coverageBases[index]!;
      if (seen.has(basis)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "coverageBases must not contain duplicates",
          path: ["coverageBases", index],
        });
      }
      seen.add(basis);
    }
  });
type MutableSynopsisWorksetItem = z.infer<typeof SynopsisWorksetItemSchema>;
export type SynopsisWorksetItem = Readonly<
  Omit<MutableSynopsisWorksetItem, "coverageBases" | "provenance"> & {
    readonly coverageBases: readonly SynopsisCoverageBasis[];
    readonly provenance: Readonly<MutableSynopsisWorksetItem["provenance"]>;
  }
>;

export const SynopsisWorksetSchema = z
  .object({
    compilerVersion: SynopsisWorksetBindingSchema.shape.compilerVersion,
    sourceRevisionRefs: SynopsisWorksetBindingSchema.shape.sourceRevisionRefs,
    worksetDigest: SynopsisWorksetBindingSchema.shape.worksetDigest,
    items: z.array(SynopsisWorksetItemSchema).min(1),
  })
  .strict()
  .superRefine((workset, ctx) => {
    const sourceRefs = new Set(workset.sourceRevisionRefs);
    const itemRefs = new Set<string>();
    for (let index = 0; index < workset.items.length; index += 1) {
      const item = workset.items[index]!;
      if (itemRefs.has(item.ref)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate workset item ref ${item.ref}`,
          path: ["items", index, "ref"],
        });
      }
      itemRefs.add(item.ref);
      if (!sourceRefs.has(item.provenance.sourceRevisionRef)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "item provenance must reference sourceRevisionRefs",
          path: ["items", index, "provenance", "sourceRevisionRef"],
        });
      }
    }
  });
type MutableSynopsisWorkset = z.infer<typeof SynopsisWorksetSchema>;
export type SynopsisWorkset = Readonly<
  Omit<MutableSynopsisWorkset, "sourceRevisionRefs" | "items"> & {
    readonly sourceRevisionRefs: readonly string[];
    readonly items: readonly SynopsisWorksetItem[];
  }
>;

export function synopsisWorksetBinding(
  workset: SynopsisWorkset,
): SynopsisWorksetBinding {
  return {
    compilerVersion: workset.compilerVersion,
    sourceRevisionRefs: [...workset.sourceRevisionRefs],
    worksetDigest: workset.worksetDigest,
  };
}

/** One V3 coverage proof points at workset items instead of copying source text. */
export const SynopsisCoverageEntrySchema = z
  .object({
    quote: z
      .string()
      .refine(
        (value) => countSynopsisVisibleCharacters(value) > 0,
        "coverage quote must contain a visible character",
      ),
    itemRefs: uniqueWorksetRefsSchema("coverage itemRefs"),
  })
  .strict();
export type SynopsisCoverageEntry = z.infer<typeof SynopsisCoverageEntrySchema>;

/** The four semantic promises are fixed; only their evidence representation is V3-specific. */
export const SynopsisCoverageV3Schema = z
  .object({
    titleExplanation: SynopsisCoverageEntrySchema,
    crisis: SynopsisCoverageEntrySchema,
    cheatMechanism: SynopsisCoverageEntrySchema,
    hook: SynopsisCoverageEntrySchema,
  })
  .strict();
export type SynopsisCoverageV3 = z.infer<typeof SynopsisCoverageV3Schema>;

/** The ordered path through the workset that a candidate asks the reader to notice. */
export const SynopsisFocusOrderSchema = uniqueWorksetRefsSchema("focusOrder");
export type SynopsisFocusOrder = z.infer<typeof SynopsisFocusOrderSchema>;

function synopsisProseKey(text: string): string {
  return normalizeSynopsisVisibleText(text);
}

/** V3 candidate: no presentation enum; reader-facing focus is explicit workset references. */
export const SynopsisCandidateV3Schema = z
  .object({
    id: SynopsisCandidateIdSchema,
    /**
     * Model-authored editorial direction for this exact candidate. Optional on
     * read so persisted early-V3 artifacts remain loadable; current generation
     * tools require it before accepting a new candidate set.
     */
    directionTitle: z
      .string()
      .refine(
        (value) => {
          const count = countSynopsisVisibleCharacters(value);
          return count >= 2 && count <= 18;
        },
        "directionTitle must contain 2-18 visible characters",
      )
      .optional(),
    text: z
      .string()
      .refine(
        (value) => countSynopsisVisibleCharacters(value) > 0,
        "candidate text must contain a visible character",
      ),
    focusOrder: SynopsisFocusOrderSchema,
    coverage: SynopsisCoverageV3Schema,
  })
  .strict();
export type SynopsisCandidateV3 = z.infer<typeof SynopsisCandidateV3Schema>;

/**
 * V3 candidate set. It binds candidates to metadata only; source bodies remain
 * in the host workset and are never copied into this transient review payload.
 */
export const SynopsisCandidateSetV3Schema = z
  .object({
    schemaVersion: z.literal(3),
    worksetBinding: SynopsisWorksetBindingSchema,
    candidates: z.tuple([
      SynopsisCandidateV3Schema,
      SynopsisCandidateV3Schema,
      SynopsisCandidateV3Schema,
    ]),
  })
  .strict()
  .superRefine((set, ctx) => {
    const expectedIds = ["A", "B", "C"] as const;
    const prose = new Set<string>();
    const focusPaths = new Set<string>();
    const directionTitles = new Set<string>();
    for (let index = 0; index < set.candidates.length; index += 1) {
      const candidate = set.candidates[index]!;
      if (candidate.id !== expectedIds[index]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `candidate ${index + 1} must use id ${expectedIds[index]}`,
          path: ["candidates", index, "id"],
        });
      }

      const proseKey = synopsisProseKey(candidate.text);
      if (prose.has(proseKey)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "all three candidates must contain different prose",
          path: ["candidates", index, "text"],
        });
      }
      prose.add(proseKey);

      if (candidate.directionTitle !== undefined) {
        const directionTitle = normalizeSynopsisVisibleText(candidate.directionTitle);
        if (directionTitles.has(directionTitle)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "all present directionTitle values must be different",
            path: ["candidates", index, "directionTitle"],
          });
        }
        directionTitles.add(directionTitle);
      }

      const focusPath = JSON.stringify(candidate.focusOrder);
      if (focusPaths.has(focusPath)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "all three candidates must use different focus paths",
          path: ["candidates", index, "focusOrder"],
        });
      }
      focusPaths.add(focusPath);

      const coverageRefs = new Set<string>();
      for (const entry of Object.values(candidate.coverage)) {
        for (const ref of entry.itemRefs) coverageRefs.add(ref);
      }
      for (let focusIndex = 0; focusIndex < candidate.focusOrder.length; focusIndex += 1) {
        const ref = candidate.focusOrder[focusIndex]!;
        if (!coverageRefs.has(ref)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "focusOrder refs must be included in the candidate coverage refs",
            path: ["candidates", index, "focusOrder", focusIndex],
          });
        }
      }
    }
  });
export type SynopsisCandidateSetV3 = z.infer<typeof SynopsisCandidateSetV3Schema>;

/** Explicit read contract for persisted/transient candidate sets across V2 and V3. */
export const SynopsisCandidateSetReadSchema = z.union([
  SynopsisCandidateSetSchema,
  SynopsisCandidateSetV3Schema,
]);
export type SynopsisCandidateSetRead = z.infer<typeof SynopsisCandidateSetReadSchema>;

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
