import { z } from "zod";
import {
  SynopsisPhaseSchema,
  SynopsisVersionSourceSchema,
} from "./synopsis.js";

export const BookshelfStatusSchema = z.enum(["available", "missing", "error"]);
export type BookshelfStatus = z.infer<typeof BookshelfStatusSchema>;

export const BookshelfCachedStatsSchema = z.object({
  totalChapters: z.number().int().nonnegative(),
  totalWords: z.number().int().nonnegative(),
  hasBookBible: z.boolean(),
  hasCodex: z.boolean(),
  currentChapter: z.number().int().positive().nullable(),
});
export type BookshelfCachedStats = z.infer<typeof BookshelfCachedStatsSchema>;

export const BookshelfStoreEntrySchema = z.object({
  entryId: z.string(),
  bookId: z.string(),
  path: z.string(),
  title: z.string(),
  genre: z.string(),
  platform: z.string(),
  targetChapters: z.number().int().positive(),
  chapterWordCount: z.number().int().positive(),
  synopsis: z.string().optional(),
  synopsisPhase: SynopsisPhaseSchema.optional(),
  synopsisVersion: z.number().int().nonnegative().optional(),
  synopsisSource: SynopsisVersionSourceSchema.optional(),
  pendingSynopsisProposals: z.number().int().nonnegative().optional(),
  legacyBrief: z.string().optional(),
  createdAt: z.string(),
  favorite: z.boolean().default(false),
  tags: z.array(z.string()).default([]),
  coverAccent: z.string().optional(),
  customCoverPath: z.string().optional(),
  sortOrder: z.number().int().optional(),
  lastOpenedAt: z.string(),
  lastModifiedAt: z.string(),
  lastScannedAt: z.string(),
  cachedStats: BookshelfCachedStatsSchema.optional(),
  status: BookshelfStatusSchema.default("available"),
  statusDetail: z.string().optional(),
});
export type BookshelfStoreEntry = z.infer<typeof BookshelfStoreEntrySchema>;

export const BookshelfStoreShapeSchema = z.object({
  schemaVersion: z.literal(1),
  entries: z.record(z.string(), BookshelfStoreEntrySchema),
  discoveryRoots: z.array(z.string()).default([]),
});
export type BookshelfStoreShape = z.infer<typeof BookshelfStoreShapeSchema>;

export const BookshelfEntrySchema = BookshelfStoreEntrySchema.omit({
  legacyBrief: true,
  cachedStats: true,
  lastScannedAt: true,
}).extend({
  totalChapters: z.number().int().nonnegative(),
  totalWords: z.number().int().nonnegative(),
  hasBookBible: z.boolean(),
  hasCodex: z.boolean(),
  currentChapter: z.number().int().positive().nullable(),
  synopsisSuggestion: z
    .object({
      text: z.string().min(1),
      source: z.literal("story-frame-v1"),
    })
    .optional(),
});
export type BookshelfEntry = z.infer<typeof BookshelfEntrySchema>;

export const BookshelfDiscoveryCandidateSchema = z.object({
  bookJsonPath: z.string(),
  alreadyIndexed: z.boolean(),
  status: z.enum(["ok", "parse-error", "unsupported", "duplicate"]),
  duplicateOf: z.string().optional(),
  errorDetail: z.string().optional(),
  metadata: z.object({
    bookId: z.string(),
    title: z.string(),
    genre: z.string(),
    platform: z.string(),
    targetChapters: z.number().int().positive(),
    chapterWordCount: z.number().int().positive(),
    synopsis: z.string().optional(),
    synopsisPhase: SynopsisPhaseSchema.optional(),
    synopsisVersion: z.number().int().nonnegative().optional(),
    synopsisSource: SynopsisVersionSourceSchema.optional(),
    pendingSynopsisProposals: z.number().int().nonnegative().optional(),
    legacyBrief: z.string().optional(),
    createdAt: z.string(),
  }).optional(),
});
export type BookshelfDiscoveryCandidate = z.infer<typeof BookshelfDiscoveryCandidateSchema>;

export const BookshelfImportRequestSchema = z.object({
  paths: z.array(z.string()),
});
export type BookshelfImportRequest = z.infer<typeof BookshelfImportRequestSchema>;

export const BookshelfImportResponseSchema = z.object({
  imported: z.array(BookshelfEntrySchema),
  skipped: z.array(z.object({
    path: z.string(),
    reason: z.string(),
  })),
});
export type BookshelfImportResponse = z.infer<typeof BookshelfImportResponseSchema>;
