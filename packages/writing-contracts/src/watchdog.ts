/**
 * Component 5 v4 — streaming watchdog contracts (spec §7.1, ratified
 * 2026-06-12).
 *
 * A FeedDogMemo is the reviser's per-edit self-report that an edit created,
 * destroyed, or modified entities/relations. Memos are run-scoped scratch
 * (never persisted into RuntimeState); they ride a coalescing single-flight
 * queue into the standby reconciler-watchdog, which incrementally edits the
 * round's extraction scratch. Spans are anchor-text based (locate-by-text
 * house contract — models don't count characters).
 */
import { z } from "zod";

export const FeedDogMemoKindSchema = z.enum([
  "created",
  "destroyed",
  "modified",
]);
export type FeedDogMemoKind = z.infer<typeof FeedDogMemoKindSchema>;

export const FeedDogSpanSchema = z.object({
  /** Verbatim, uniquely-locating quote from the REVISED text. */
  anchorText: z.string().min(1),
  note: z.string().optional(),
});
export type FeedDogSpan = z.infer<typeof FeedDogSpanSchema>;

export const FeedDogMemoSchema = z.object({
  memoId: z.string(),
  /** Revise round that produced the edit (rounds[] index in the workflow). */
  roundIndex: z.number().int().nonnegative(),
  kind: FeedDogMemoKindSchema,
  /** Entity/relation names touched, as the reviser knows them (free text —
   *  resolution against the ledger is the watchdog's job, not the reviser's). */
  entities: z.array(z.string()).min(1),
  spans: z.array(FeedDogSpanSchema).min(1),
  note: z.string().optional(),
});
export type FeedDogMemo = z.infer<typeof FeedDogMemoSchema>;
