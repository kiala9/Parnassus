/**
 * StyleFingerprint — read-only metrics summarizing a chapter's prose style.
 *
 * Used by the Style Fingerprint Baseline (plan §6). After chapter 3 is
 * approved, we freeze the average fingerprint as the baseline. Each
 * subsequent chapter's fingerprint is compared against the baseline; the
 * diff is emitted as a `style.drift` event. **The Comparator never modifies
 * prose — it only reports.** This is the "反风格漂移" promise.
 *
 * All numbers are CJK-friendly: "sentence" = run delimited by [。！？], not
 * by ASCII period. "Char count" = JS `.length` over the post-trim prose.
 */

import { z } from "zod";

export const SentenceLengthStatsSchema = z.object({
  count: z.number().int().nonnegative(),
  meanChars: z.number().nonnegative(),
  stdChars: z.number().nonnegative(),
  /** Histogram bins of (short ≤10, medium 11-25, long 26-50, huge 51+). */
  histogram: z.object({
    short: z.number().int().nonnegative(),
    medium: z.number().int().nonnegative(),
    long: z.number().int().nonnegative(),
    huge: z.number().int().nonnegative(),
  }),
});

export type SentenceLengthStats = z.infer<typeof SentenceLengthStatsSchema>;

export const StyleFingerprintSchema = z.object({
  /** What chapter this fingerprint came from (0 = aggregate / baseline). */
  chapter: z.number().int().nonnegative(),
  totalChars: z.number().int().nonnegative(),
  totalSentences: z.number().int().nonnegative(),
  totalParagraphs: z.number().int().nonnegative(),
  sentenceLength: SentenceLengthStatsSchema,
  /** Top character bigrams by frequency, with rate per 1000 chars. */
  topBigrams: z.array(
    z.object({
      bigram: z.string().length(2),
      ratePer1k: z.number().nonnegative(),
    }),
  ),
  /** Fraction of total chars inside dialogue quotes 「…」/「『…』/"…". */
  dialogueRatio: z.number().min(0).max(1),
  /** AI-tell word density per 1000 chars (仿佛/不禁/宛如/竟/猛地/不由). */
  aiTellsPer1k: z.number().nonnegative(),
  /** Average paragraph length in chars. */
  avgParagraphChars: z.number().nonnegative(),
});

export type StyleFingerprint = z.infer<typeof StyleFingerprintSchema>;

export const StyleBaselineSchema = z.object({
  bookId: z.string(),
  frozenAt: z.string(), // ISO 8601
  /** Chapters that contributed to the baseline (typically 1-3). */
  sourceChapters: z.array(z.number().int().positive()),
  fingerprint: StyleFingerprintSchema,
});

export type StyleBaseline = z.infer<typeof StyleBaselineSchema>;

export const StyleDriftDimensionSchema = z.enum([
  "sentenceLength",
  "dialogueRatio",
  "aiTellsPer1k",
  "avgParagraphChars",
  "topBigrams",
]);

export type StyleDriftDimension = z.infer<typeof StyleDriftDimensionSchema>;

export const StyleDriftSchema = z.object({
  /** Overall drift score in [0,1]. > 0.2 is a soft warning, > 0.4 strong. */
  score: z.number().min(0).max(1),
  /** Per-axis flagged deltas — only includes axes that drifted beyond the noise floor. */
  axes: z.array(
    z.object({
      dimension: StyleDriftDimensionSchema,
      delta: z.number(),
      note: z.string(),
    }),
  ),
});

export type StyleDrift = z.infer<typeof StyleDriftSchema>;
