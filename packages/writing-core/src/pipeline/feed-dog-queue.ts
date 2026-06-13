/**
 * Component 5 v4 (spec §7.1) — the feed-dog coalescing single-flight queue.
 *
 * The reviser streams per-edit entity-impact memos while a revise round is
 * in flight; the watchdog must process them without ever running two calls
 * concurrently and without re-processing stale span reports. Semantics
 * (boss design, streaming entry 22):
 *
 *   - single-flight: at most one processor call in the air;
 *   - busy → memos pend; on wake the processor receives the WHOLE pending
 *     batch (one call digests everything that accumulated);
 *   - a later memo sharing an anchorText with a queued one supersedes it
 *     wholesale (the newer memo describes the span's latest state);
 *   - a span processed earlier and re-touched simply requeues;
 *   - abort: pending cleared, further enqueues are no-ops, idle resolves —
 *     the run's abort signal is the single source of cancellation;
 *   - processor failures surface via onError (NoSilentFallback at the
 *     integration layer → degraded smallCa) and never wedge the pump.
 */

import type { FeedDogMemo } from "@muses/writing-contracts";
import type { DraftToolCall } from "../draft/edit-tool.js";

/**
 * Memo minus run-scoped identity — the pipeline emits drafts (it knows
 * nothing of revise rounds); the workflow layer stamps memoId/roundIndex
 * when it enqueues.
 */
export type FeedDogMemoDraft = Omit<FeedDogMemo, "memoId" | "roundIndex">;

const ANCHOR_HEAD_CHARS = 60;

function anchorHead(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= ANCHOR_HEAD_CHARS
    ? trimmed
    : trimmed.slice(0, ANCHOR_HEAD_CHARS);
}

/**
 * Build a feed-dog draft from a parsed edit tool call carrying an
 * entityImpact declaration. Anchor choice: the text that EXISTS in the
 * revised draft (newText / inserted text); deletes anchor on the removed
 * text head and mark it — the watchdog treats delete anchors as
 * tombstones (the impact declaration itself says which facts to touch).
 * Returns undefined when the call declared nothing.
 */
export function feedDogDraftFromToolCall(
  call: DraftToolCall,
): FeedDogMemoDraft | undefined {
  if (call.name === "finish_revision") return undefined;
  const impact = call.arguments.entityImpact;
  if (impact === undefined) return undefined;

  let anchorText: string;
  let tombstone = false;
  switch (call.name) {
    case "replace_range":
      anchorText = call.arguments.newText.trim().length > 0
        ? anchorHead(call.arguments.newText)
        : anchorHead(call.arguments.oldText);
      tombstone = call.arguments.newText.trim().length === 0;
      break;
    case "insert":
      anchorText = anchorHead(call.arguments.text);
      break;
    case "delete":
      anchorText = anchorHead(call.arguments.oldText);
      tombstone = true;
      break;
  }
  if (anchorText.length === 0) return undefined;

  return {
    kind: impact.kind,
    entities: [...impact.entities],
    spans: [{
      anchorText,
      ...(tombstone ? { note: "(原文已删除——墓碑锚，按申报处理事实)" } : {}),
    }],
    ...(impact.note !== undefined ? { note: impact.note } : {}),
  };
}

export interface FeedDogQueueOptions {
  readonly processor: (
    batch: ReadonlyArray<FeedDogMemo>,
  ) => Promise<void>;
  readonly signal?: AbortSignal;
  readonly onError?: (err: unknown, batch: ReadonlyArray<FeedDogMemo>) => void;
}

export class FeedDogQueue {
  private readonly opts: FeedDogQueueOptions;
  private pending: FeedDogMemo[] = [];
  private inFlight = false;
  private idleWaiters: Array<() => void> = [];

  constructor(opts: FeedDogQueueOptions) {
    this.opts = opts;
    opts.signal?.addEventListener("abort", () => {
      this.pending = [];
      // in-flight call settles on its own; the pump then drains nothing
      // and resolves the idle waiters.
      if (!this.inFlight) this.resolveIdle();
    });
  }

  enqueue(memo: FeedDogMemo): void {
    if (this.opts.signal?.aborted) return;
    const anchors = new Set(memo.spans.map((s) => s.anchorText));
    this.pending = this.pending.filter(
      (queued) => !queued.spans.some((s) => anchors.has(s.anchorText)),
    );
    this.pending.push(memo);
    if (!this.inFlight) void this.pump();
  }

  pendingCount(): number {
    return this.pending.length;
  }

  /** Resolves once the queue is empty AND nothing is in flight. */
  idle(): Promise<void> {
    if (!this.inFlight && this.pending.length === 0) return Promise.resolve();
    return new Promise<void>((resolve) => this.idleWaiters.push(resolve));
  }

  private async pump(): Promise<void> {
    this.inFlight = true;
    try {
      while (this.pending.length > 0 && !(this.opts.signal?.aborted ?? false)) {
        const batch = this.pending;
        this.pending = [];
        try {
          await this.opts.processor(batch);
        } catch (err) {
          // Surface loudly, keep pumping — a failed watchdog batch degrades
          // smallCa at the integration layer; it must not strand later memos.
          this.opts.onError?.(err, batch);
        }
      }
    } finally {
      this.inFlight = false;
      if (this.opts.signal?.aborted) this.pending = [];
      if (this.pending.length === 0) this.resolveIdle();
      else void this.pump();
    }
  }

  private resolveIdle(): void {
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const resolve of waiters) resolve();
  }
}
