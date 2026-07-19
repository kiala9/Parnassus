/**
 * P9·CONTRACT — Mutation intents, ops, proposals, journal, book transactions.
 */
import { z } from "zod";
import {
  CodexEntryInputSchema,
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

export const BookTransactionFileRecordSchema = z
  .object({
    path: z.string().min(1),
    checksum: z.string().min(1),
    tombstone: z.boolean().default(false),
  })
  .strict();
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
