/**
 * P9·CONTRACT — Mutation intents, ops, proposals, journal, book transactions.
 */
import { z } from "zod";
import {
  CodexCharacterRoleSchema,
  CodexEntryInputSchema,
  CodexEntryNameSchema,
  CodexEntrySchema,
  CodexEntrySourceSchema,
  CodexKindSchema,
} from "./codex.js";
import { CodexEntryPatchSchema } from "./codex-patch.js";

/** Required mutation evidence for update/archive ownership (plan contract). */
export const CodexMutationEvidenceSchema = z
  .object({
    note: z.string().min(1),
    refs: z.array(z.string()).default([]),
    field: z.string().optional(),
    base: z.unknown().optional(),
    proposed: z.unknown().optional(),
  })
  .strict();
export type CodexMutationEvidence = z.infer<typeof CodexMutationEvidenceSchema>;

export const CodexMutationIntentSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("create"),
      entry: CodexEntryInputSchema,
      expectedVersion: z.null(),
      baseVersion: z.null().optional(),
      /** Provenance required on every mutation intent (create included). */
      evidence: CodexMutationEvidenceSchema,
      sourceChapter: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal("update"),
      id: z.string().min(1),
      kind: CodexKindSchema,
      /** OCC version the caller read at submit time. Store enforces this only. */
      expectedVersion: z.number().int().positive(),
      /**
       * Proposal generation baseline. May differ from expectedVersion after
       * unrelated version bumps (rebase); field-level 3-way compare is policy.
       */
      baseVersion: z.number().int().positive(),
      patch: CodexEntryPatchSchema,
      evidence: CodexMutationEvidenceSchema,
      sourceChapter: z.number().int().nonnegative(),
    })
    .strict()
    .superRefine((v, ctx) => {
      if (v.patch.kind !== v.kind) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "patch.kind must match intent.kind",
          path: ["patch", "kind"],
        });
      }
    }),
  z
    .object({
      action: z.literal("archive"),
      id: z.string().min(1),
      kind: CodexKindSchema,
      expectedVersion: z.number().int().positive(),
      baseVersion: z.number().int().positive(),
      evidence: CodexMutationEvidenceSchema,
      sourceChapter: z.number().int().nonnegative(),
    })
    .strict(),
]);
export type CodexMutationIntent = z.input<typeof CodexMutationIntentSchema>;

/**
 * Reconciler LLM-side draft. The host resolves `target` to one canonical
 * entry and supplies OCC/source metadata; the model never gets to invent an
 * id or version. Evidence refs point back into the structured Extractor pool.
 */
export const ReconcilerCodexTargetKindSchema = CodexKindSchema;
export type ReconcilerCodexTargetKind = z.infer<
  typeof ReconcilerCodexTargetKindSchema
>;

const ReconcilerEvidenceRefsSchema = z
  .object({ refs: z.array(z.string().min(1)).min(1) })
  .strict();

/**
 * New entities deliberately expose only a shallow, chapter-observable shape.
 * Canonical ids, source, status, versions and future hook payoff fields are
 * host-owned and therefore cannot be supplied by the model.
 */
export const ReconcilerNewCodexEntryDraftSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("character"),
      name: CodexEntryNameSchema,
      aliases: z.array(z.string()).optional(),
      tags: z.array(z.string()).optional(),
      data: z
        .object({
          role: CodexCharacterRoleSchema.optional(),
          contrastDetail: z.string().optional(),
          currentLocation: z.string().optional(),
          currentState: z.string().optional(),
          knownInfo: z.array(z.string()).optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("hook"),
      name: CodexEntryNameSchema,
      aliases: z.array(z.string()).optional(),
      tags: z.array(z.string()).optional(),
      data: z
        .object({
          description: z.string().min(1),
          type: z.string().optional(),
          startChapter: z.number().int().nonnegative().optional(),
        })
        .strict(),
    })
    .strict(),
]);
export type ReconcilerNewCodexEntryDraft = z.infer<
  typeof ReconcilerNewCodexEntryDraftSchema
>;

const ReconcilerUpdateDraftSchema = z
  .object({
    action: z.literal("update"),
    kind: ReconcilerCodexTargetKindSchema,
    target: z.string().min(1),
    patch: CodexEntryPatchSchema,
    evidence: ReconcilerEvidenceRefsSchema,
  })
  .strict()
  .superRefine((draft, ctx) => {
    if (draft.patch.kind !== draft.kind) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "patch.kind must match reconciler target kind",
        path: ["patch", "kind"],
      });
    }
    if (draft.patch.ops.length !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "reconciler mutation draft must contain exactly one field op",
        path: ["patch", "ops"],
      });
    }
  });

export const ReconcilerCodexMutationDraftSchema = z.discriminatedUnion("action", [
  ReconcilerUpdateDraftSchema,
  z
    .object({
      action: z.literal("archive"),
      kind: ReconcilerCodexTargetKindSchema,
      target: z.string().min(1),
      evidence: ReconcilerEvidenceRefsSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("create"),
      entry: ReconcilerNewCodexEntryDraftSchema,
      evidence: ReconcilerEvidenceRefsSchema,
    })
    .strict(),
]);
export type ReconcilerCodexMutationDraft = z.infer<
  typeof ReconcilerCodexMutationDraftSchema
>;

export const ReconcilerCodexDiagnosticSchema = z
  .object({
    code: z.enum([
      "invalid_candidate",
      "missing_evidence",
      "unresolved_target",
      "ambiguous_target",
      "unsupported_change",
      "conflicting_candidate",
    ]),
    kind: CodexKindSchema.optional(),
    target: z.string().optional(),
    candidateIndex: z.number().int().nonnegative().optional(),
    field: z.string().optional(),
    message: z.string().min(1),
    candidateIds: z.array(z.string()).default([]),
    refs: z.array(z.string()).default([]),
  })
  .strict();
export type ReconcilerCodexDiagnostic = z.infer<
  typeof ReconcilerCodexDiagnosticSchema
>;

/** upsert is CREATE-ONLY (expectedVersion null). */
export const CodexOpSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("upsert"),
      entry: CodexEntryInputSchema,
      expectedVersion: z.null(),
    })
    .strict(),
  z
    .object({
      type: z.literal("patch"),
      id: z.string().min(1),
      patch: CodexEntryPatchSchema,
      expectedVersion: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      type: z.literal("archive"),
      id: z.string().min(1),
      expectedVersion: z.number().int().positive(),
    })
    .strict(),
]);
export type CodexOp = z.input<typeof CodexOpSchema>;

/**
 * Read-only compatibility envelope for checkpoints written before P9 OCC.
 * Core may inspect/reopen these shapes, but versionless ops are rejected at
 * approval and must be regenerated; production stores accept only
 * `CodexOpSchema`.
 */
export const LegacyCodexEntryPatchSchema = z
  .object({
    kind: z.enum(["character", "hook"]),
    base: z.record(z.string(), z.unknown()).optional(),
    data: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .superRefine((patch, ctx) => {
    if (patch.base === undefined && patch.data === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "legacy patch requires base or data",
      });
    }
  });

export const LegacyCodexOpSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("upsert"), entry: CodexEntryInputSchema }).strict(),
  z
    .object({
      type: z.literal("patch"),
      id: z.string().min(1),
      patch: z.union([CodexEntryPatchSchema, LegacyCodexEntryPatchSchema]),
    })
    .strict(),
  z.object({ type: z.literal("archive"), id: z.string().min(1) }).strict(),
]);
export type LegacyCodexOp = z.infer<typeof LegacyCodexOpSchema>;

export const CheckpointCodexOpSchema = z.union([
  CodexOpSchema,
  LegacyCodexOpSchema,
]);
export type CheckpointCodexOp = z.infer<typeof CheckpointCodexOpSchema>;

/** Field-level proposal delta — evidence is required (strict nested record). */
export const CodexProposalFieldDeltaSchema = z
  .object({
    field: z.string().min(1),
    base: z.json(),
    proposed: z.json(),
    evidence: z.string().min(1),
  })
  .strict();
export type CodexProposalFieldDelta = z.infer<typeof CodexProposalFieldDeltaSchema>;

export const CodexChangeProposalSchema = z
  .object({
    id: z.string().min(1),
    bookId: z.string().min(1),
    intents: z.array(CodexMutationIntentSchema).min(1),
    rationale: z.string().optional(),
    status: z.enum(["pending", "applied", "rejected", "conflict", "superseded"]),
    fieldDeltas: z.array(CodexProposalFieldDeltaSchema).default([]),
    createdAt: z.string(),
    decidedAt: z.string().optional(),
    generatedBy: z
      .object({
        agent: z.string(),
        model: z.string().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type CodexChangeProposal = z.input<typeof CodexChangeProposalSchema>;

/**
 * Typed RECON-EMIT payload. Existing-entry intents are emitted for the next
 * deterministic policy stage. New character/hook creates remain inside
 * pending draft proposals and therefore never enter canonical Codex merely
 * because the chapter proposal was approved.
 */
export const ReconcilerCodexEmissionSchema = z
  .object({
    intents: z.array(CodexMutationIntentSchema).default([]),
    draftProposals: z.array(CodexChangeProposalSchema).default([]),
    diagnostics: z.array(ReconcilerCodexDiagnosticSchema).default([]),
  })
  .strict()
  .superRefine((emission, ctx) => {
    emission.intents.forEach((intent, index) => {
      if (intent.action === "create") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "reconciler top-level intents cannot create canonical entries",
          path: ["intents", index, "action"],
        });
      }
      if (intent.evidence.refs.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "reconciler intents require evidence refs",
          path: ["intents", index, "evidence", "refs"],
        });
      }
    });

    emission.draftProposals.forEach((proposal, proposalIndex) => {
      if (proposal.status !== "pending") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "reconciler draft proposals must be pending",
          path: ["draftProposals", proposalIndex, "status"],
        });
      }
      if (proposal.intents.length !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "reconciler draft proposals require exactly one create intent",
          path: ["draftProposals", proposalIndex, "intents"],
        });
      }
      proposal.intents.forEach((intent, intentIndex) => {
        if (
          intent.action !== "create"
          || (intent.entry.kind !== "character" && intent.entry.kind !== "hook")
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "reconciler draft proposals may only create character or hook entries",
            path: ["draftProposals", proposalIndex, "intents", intentIndex],
          });
        }
        if (intent.evidence.refs.length === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "reconciler draft proposal intents require evidence refs",
            path: ["draftProposals", proposalIndex, "intents", intentIndex, "evidence", "refs"],
          });
        }
        if (intent.action === "create") {
          if (intent.entry.status !== "draft") {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: "reconciler create entries must remain draft until author acceptance",
              path: ["draftProposals", proposalIndex, "intents", intentIndex, "entry", "status"],
            });
          }
          if (intent.entry.source !== "reconciler") {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: "reconciler create entries require reconciler provenance",
              path: ["draftProposals", proposalIndex, "intents", intentIndex, "entry", "source"],
            });
          }
          if (intent.entry.sourceChapter !== intent.sourceChapter) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: "reconciler create entry chapter must match its mutation intent",
              path: ["draftProposals", proposalIndex, "intents", intentIndex, "entry", "sourceChapter"],
            });
          }
        }
      });
    });
  });
export type ReconcilerCodexEmission = z.infer<
  typeof ReconcilerCodexEmissionSchema
>;

/** AUTO journal — before/after non-empty when applied; nested records strict. */
export const CodexAutoJournalEntrySchema = z
  .object({
    id: z.string().min(1),
    bookId: z.string().min(1),
    txId: z.string().min(1),
    proposalId: z.string().optional(),
    intents: z.array(CodexMutationIntentSchema).min(1),
    before: z.array(CodexEntrySchema).min(1),
    after: z.array(CodexEntrySchema).min(1),
    versions: z
      .object({
        before: z.record(z.string(), z.number().int().positive()),
        after: z.record(z.string(), z.number().int().positive()),
      })
      .strict(),
    appliedAt: z.string(),
    changedIds: z.array(z.string()).min(1),
    provenance: z
      .object({
        agent: z.string().optional(),
        source: CodexEntrySourceSchema.optional(),
        note: z.string().optional(),
      })
      .strict()
      .superRefine((p, ctx) => {
        // At least one provenance field must be present (prefer agent).
        if (!p.agent && !p.source && !p.note) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "provenance requires at least one of agent/source/note",
          });
        }
      }),
  })
  .strict()
  .superRefine((j, ctx) => {
    // changedIds: non-empty strings, deduped
    const seenIds = new Set<string>();
    for (let i = 0; i < j.changedIds.length; i++) {
      const id = j.changedIds[i]!;
      if (id.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "changedIds must be non-empty strings",
          path: ["changedIds", i],
        });
      }
      if (seenIds.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate changedId ${id}`,
          path: ["changedIds", i],
        });
      }
      seenIds.add(id);
    }

    const beforeById = new Map<string, (typeof j.before)[number]>();
    const afterById = new Map<string, (typeof j.after)[number]>();
    for (let i = 0; i < j.before.length; i++) {
      const entry = j.before[i]!;
      if (beforeById.has(entry.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate before entry ${entry.id}`,
          path: ["before", i],
        });
      }
      beforeById.set(entry.id, entry);
      if (!seenIds.has(entry.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `before has extra id ${entry.id} not in changedIds`,
          path: ["before", i],
        });
      }
    }
    for (let i = 0; i < j.after.length; i++) {
      const entry = j.after[i]!;
      if (afterById.has(entry.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate after entry ${entry.id}`,
          path: ["after", i],
        });
      }
      afterById.set(entry.id, entry);
      if (!seenIds.has(entry.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `after has extra id ${entry.id} not in changedIds`,
          path: ["after", i],
        });
      }
    }

    // Exact correspondence: each changedId has exactly one before + after entry,
    // and versions maps equal the corresponding entry.version (no extras).
    for (const id of j.changedIds) {
      const before = beforeById.get(id);
      const after = afterById.get(id);
      if (!before) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `before missing entry for changedId ${id}`,
          path: ["before"],
        });
      }
      if (!after) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `after missing entry for changedId ${id}`,
          path: ["after"],
        });
      }
      if (before && j.versions.before[id] !== before.version) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `versions.before[${id}] must equal before entry.version`,
          path: ["versions", "before", id],
        });
      }
      if (after && j.versions.after[id] !== after.version) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `versions.after[${id}] must equal after entry.version`,
          path: ["versions", "after", id],
        });
      }
    }
    for (const id of Object.keys(j.versions.before)) {
      if (!seenIds.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `versions.before has extra id ${id} not in changedIds`,
          path: ["versions", "before", id],
        });
      }
    }
    for (const id of Object.keys(j.versions.after)) {
      if (!seenIds.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `versions.after has extra id ${id} not in changedIds`,
          path: ["versions", "after", id],
        });
      }
    }

    type AutoUpdateIntent = Extract<(typeof j.intents)[number], { action: "update" }>;
    const intentById = new Map<string, AutoUpdateIntent>();
    for (let i = 0; i < j.intents.length; i++) {
      const intent = j.intents[i]!;
      if (intent.action !== "update") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "AUTO journal intents must be update actions",
          path: ["intents", i, "action"],
        });
        continue;
      }
      if (intentById.has(intent.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate intent for changedId ${intent.id}`,
          path: ["intents", i, "id"],
        });
      }
      intentById.set(intent.id, intent);
      if (!seenIds.has(intent.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `intent has extra id ${intent.id} not in changedIds`,
          path: ["intents", i, "id"],
        });
      }
    }

    for (const id of j.changedIds) {
      const before = beforeById.get(id);
      const after = afterById.get(id);
      const intent = intentById.get(id);
      if (!intent) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `missing update intent for changedId ${id}`,
          path: ["intents"],
        });
      }
      if (before && after) {
        if (after.kind !== before.kind) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `before/after kind mismatch for ${id}`,
            path: ["after"],
          });
        }
        if (after.version !== before.version + 1) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `after version for ${id} must increment before by exactly one`,
            path: ["after"],
          });
        }
      }
      if (intent && before) {
        if (intent.kind !== before.kind) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `intent kind must match before/after for ${id}`,
            path: ["intents"],
          });
        }
        if (intent.expectedVersion !== before.version) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `intent expectedVersion must equal before version for ${id}`,
            path: ["intents"],
          });
        }
      }
    }
  });
export type CodexAutoJournalEntry = z.input<typeof CodexAutoJournalEntrySchema>;

/** Exact chapter-directory tombstone path: `.swarm/chapters/<digits>` only. */
export const CHAPTER_DIRECTORY_TOMBSTONE_PATH =
  /^\.swarm\/chapters\/[0-9]+$/;

export const BookTransactionFileRecordSchema = z
  .object({
    path: z.string().min(1),
    checksum: z.string().min(1),
    tombstone: z.boolean().default(false),
    /**
     * Only meaningful when `tombstone: true`.
     * - undefined (legacy manifests) / "file" → unlink regular file only
     * - "directory" → chapter-dir quarantine delete (exact path shape required)
     */
    tombstoneKind: z.enum(["file", "directory"]).optional(),
  })
  .strict()
  .superRefine((rec, ctx) => {
    if (rec.tombstoneKind !== undefined && rec.tombstone !== true) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "tombstoneKind is only allowed when tombstone is true",
        path: ["tombstoneKind"],
      });
    }
    if (rec.tombstone === true && rec.tombstoneKind === "directory") {
      if (!CHAPTER_DIRECTORY_TOMBSTONE_PATH.test(rec.path)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "directory tombstone path must be exactly .swarm/chapters/<digits> "
            + `(got ${rec.path})`,
          path: ["path"],
        });
      }
    }
  });
export type BookTransactionFileRecord = z.infer<typeof BookTransactionFileRecordSchema>;

/** Book transaction — intents may be empty (snapshot/runtime-only / seed mark-only UoW). */
export const BookTransactionManifestSchema = z
  .object({
    id: z.string().min(1),
    bookId: z.string().min(1),
    intents: z.array(CodexMutationIntentSchema).default([]),
    createdAt: z.string(),
    status: z.enum(["prepared", "committing", "committed"]),
    files: z.array(BookTransactionFileRecordSchema).default([]),
    checksum: z.string().optional(),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    if (manifest.status !== "prepared" && manifest.files.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${manifest.status} transaction requires at least one checksummed file`,
        path: ["files"],
      });
    }
    const seenPaths = new Set<string>();
    for (let index = 0; index < manifest.files.length; index++) {
      const path = manifest.files[index]!.path;
      if (seenPaths.has(path)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate transaction file path ${path}`,
          path: ["files", index, "path"],
        });
      }
      seenPaths.add(path);
    }
  });
export type BookTransactionManifest = z.input<typeof BookTransactionManifestSchema>;
