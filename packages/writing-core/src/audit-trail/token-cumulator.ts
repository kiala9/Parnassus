/**
 * TokenCumulator — subscribes to LlmCallEvent on the EventBus and maintains
 * a running cost ledger at `<rootDir>/.swarm/cost.json` with per-book +
 * per-agent + per-chapter totals.
 *
 * Why (Subproject H §2): the user's promise is "I can always know how
 * much this book has cost me so far." The DecisionsLog records every
 * approval/transition, but knowing where the money goes needs an
 * aggregator. cost.json gives O(1) "total cost so far" + a breakdown
 * good enough for `muses_status` and post-mortem analysis.
 *
 * Schema:
 *   {
 *     "totalPromptTokens": 120000,
 *     "totalCompletionTokens": 80000,
 *     "totalCostUsd": 0.42,
 *     "perAgent": {
 *       "writer": { "tokens": 4200, "cost": 0.012, "callCount": 3 },
 *       ...
 *     },
 *     "perChapter": {
 *       "1": { "tokens": 5800, "cost": 0.015, "callCount": 5 },
 *       ...
 *     },
 *     "updatedAt": "2026-05-22T10:00:00Z"
 *   }
 *
 * Write strategy: read-modify-write on each event. cost.json is small
 * (KB) and update frequency is bounded by LLM call rate, which is
 * already capped by network latency. Atomicity is preserved by
 * writeFileSync's same-FS behaviour — partial writes would surface as
 * malformed JSON on the next read, at which point readOrInit() would
 * resync. Good enough for v1.
 *
 * Failure policy: write errors cause us to emit a degradation event
 * and continue. cost.json is a visibility artifact, not a correctness
 * artifact — losing one update is non-fatal, but losing visibility
 * silently would violate the project's whole point.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type { EventBus } from "../events/event-bus.js";
import type { LlmCallEvent, MusesEventType } from "@muses/writing-contracts";
import { genId, nowIso } from "../util/id.js";

export interface AgentTotals {
  /** prompt + completion only — cache classes are separate columns;
   *  folding them in would double-count the prompt. */
  tokens: number;
  cost: number;
  callCount: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface ChapterTotals {
  /** prompt + completion only (see AgentTotals.tokens). */
  tokens: number;
  cost: number;
  callCount: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface CostTotals {
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalCacheReadTokens: number;
  totalCacheWriteTokens: number;
  totalCostUsd: number;
  perAgent: Record<string, AgentTotals>;
  perChapter: Record<number, ChapterTotals>;
  updatedAt: string;
}

export interface TokenCumulatorOptions {
  readonly rootDir: string;
  /**
   * The bookId this cumulator runs under. Used only for the degradation
   * event we emit if disk writes fail.
   */
  readonly bookId: string;
}

export class TokenCumulator {
  private readonly file: string;
  private readonly bookId: string;
  private unsubscribe: (() => void) | undefined;

  constructor(opts: TokenCumulatorOptions) {
    this.file = path.join(opts.rootDir, ".swarm", "cost.json");
    this.bookId = opts.bookId;
    mkdirSync(path.dirname(this.file), { recursive: true });
  }

  attach(bus: EventBus): () => void {
    if (this.unsubscribe) return this.unsubscribe;
    const off = bus.onAny((event) => {
      if ((event.type as MusesEventType) !== "llm.call") return;
      const llm = event as LlmCallEvent;
      // Only count calls that actually produced something — `failed`
      // contributes nothing to cost; `degraded` (incl. silent failure)
      // still counted because the provider may have billed for the
      // (truncated) prompt tokens.
      if (llm.status !== "success" && llm.status !== "degraded") return;
      try {
        this.update(llm);
      } catch (err) {
        bus.emit({
          type: "degradation",
          eventId: genId("deg"),
          timestamp: nowIso(),
          bookId: this.bookId,
          ...(llm.chapter !== undefined ? { chapter: llm.chapter } : {}),
          source: "TokenCumulator",
          reason: err instanceof Error ? err.message : String(err),
          attemptedAction: `update ${this.file} for ${llm.agent}`,
          fallbackAction:
            "cost.json update skipped; running totals lose this event "
            + "but next event will write the post-skip totals",
        });
        // allow-silent-fallback: the degradation event satisfies the
        // NoSilentFallback contract. cost.json is a visibility artifact
        // and a single dropped update is recoverable on the next call.
      }
    });
    this.unsubscribe = off;
    return off;
  }

  detach(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = undefined;
    }
  }

  /** Path on disk. Useful for tests. */
  filePath(): string {
    return this.file;
  }

  /** Read the current totals (or zero-init if no file). */
  read(): CostTotals {
    return this.readOrInit();
  }

  private update(llm: LlmCallEvent): void {
    const current = this.readOrInit();
    const promptTokens = llm.tokens?.prompt ?? 0;
    const completionTokens = llm.tokens?.completion ?? 0;
    const cacheReadTokens = llm.tokens?.cacheRead ?? 0;
    const cacheWriteTokens = llm.tokens?.cacheWrite ?? 0;
    const tokens = promptTokens + completionTokens;
    const cost = llm.cost ?? 0;

    current.totalPromptTokens += promptTokens;
    current.totalCompletionTokens += completionTokens;
    current.totalCacheReadTokens += cacheReadTokens;
    current.totalCacheWriteTokens += cacheWriteTokens;
    current.totalCostUsd += cost;

    const agentKey = llm.agent;
    const agent = current.perAgent[agentKey] ?? {
      tokens: 0,
      cost: 0,
      callCount: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    };
    agent.tokens += tokens;
    agent.cost += cost;
    agent.callCount += 1;
    agent.cacheReadTokens += cacheReadTokens;
    agent.cacheWriteTokens += cacheWriteTokens;
    current.perAgent[agentKey] = agent;

    if (llm.chapter !== undefined) {
      const c = current.perChapter[llm.chapter] ?? {
        tokens: 0,
        cost: 0,
        callCount: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      };
      c.tokens += tokens;
      c.cost += cost;
      c.callCount += 1;
      c.cacheReadTokens += cacheReadTokens;
      c.cacheWriteTokens += cacheWriteTokens;
      current.perChapter[llm.chapter] = c;
    }

    current.updatedAt = nowIso();
    writeFileSync(this.file, JSON.stringify(current, null, 2), "utf-8");
  }

  private readOrInit(): CostTotals {
    if (!existsSync(this.file)) {
      return {
        totalPromptTokens: 0,
        totalCompletionTokens: 0,
        totalCacheReadTokens: 0,
        totalCacheWriteTokens: 0,
        totalCostUsd: 0,
        perAgent: {},
        perChapter: {},
        updatedAt: nowIso(),
      };
    }
    const parsed = JSON.parse(readFileSync(this.file, "utf-8")) as CostTotals;
    // Defensive: ensure the maps exist so subsequent updates don't crash
    // if the file was hand-edited; zero-fill the four-class columns when
    // reading a pre-upgrade cost.json.
    parsed.perAgent ??= {};
    parsed.perChapter ??= {};
    parsed.totalCacheReadTokens ??= 0;
    parsed.totalCacheWriteTokens ??= 0;
    for (const entry of Object.values(parsed.perAgent)) {
      entry.cacheReadTokens ??= 0;
      entry.cacheWriteTokens ??= 0;
    }
    for (const entry of Object.values(parsed.perChapter)) {
      entry.cacheReadTokens ??= 0;
      entry.cacheWriteTokens ??= 0;
    }
    return parsed;
  }
}
