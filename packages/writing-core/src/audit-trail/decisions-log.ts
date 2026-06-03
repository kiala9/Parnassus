/**
 * DecisionsLog — tap the EventBus and append every consequential event
 * to `<rootDir>/.swarm/decisions.jsonl`, one JSON object per line.
 *
 * "Consequential" = anything the user (or the system) would want to find
 * later when asking "wait, why did chapter 12 look like that?":
 *   - proposal.lifecycle    (created / approved / rejected / applied / edited)
 *   - audit.lifecycle       (generated / issue-selected / issue-dismissed)
 *   - pipeline.transition   (every state-machine move)
 *   - degradation           (silent-fallback killer — never drop these)
 *   - snapshot              (committed / rewound)
 *   - style.drift           (baseline-frozen / drift-detected)
 *
 * Read-only artifact: rewind does NOT delete decisions.jsonl. The trail
 * is append-only forever. If callers want to trim, they do it manually.
 *
 * `llm.call` is intentionally NOT in the default set — it's already in
 * each chapter's `llm-trace.jsonl`. Including it here would 10x the file
 * size for little marginal value at this layer.
 */

import { existsSync, mkdirSync, appendFileSync } from "node:fs";
import path from "node:path";
import type { EventBus } from "../events/event-bus.js";
import type { MusesEventType } from "@muses/writing-contracts";

const DEFAULT_TYPES: ReadonlySet<MusesEventType> = new Set<MusesEventType>([
  "proposal.lifecycle",
  "audit.lifecycle",
  "pipeline.transition",
  "degradation",
  "snapshot",
  "style.drift",
  "router.decision",
  "decision.lifecycle",
  "taste.lifecycle",
]);

export interface DecisionsLogOptions {
  readonly rootDir: string;
  /** Override the recorded event types. Defaults to DEFAULT_TYPES. */
  readonly recordedTypes?: ReadonlySet<MusesEventType>;
}

export class DecisionsLog {
  private readonly file: string;
  private readonly recordedTypes: ReadonlySet<MusesEventType>;
  private unsubscribe: (() => void) | undefined;

  constructor(opts: DecisionsLogOptions) {
    this.file = path.join(opts.rootDir, ".swarm", "decisions.jsonl");
    this.recordedTypes = opts.recordedTypes ?? DEFAULT_TYPES;
    mkdirSync(path.dirname(this.file), { recursive: true });
  }

  /** Begin tapping `bus`. Returns the disposer so callers can detach. */
  attach(bus: EventBus): () => void {
    if (this.unsubscribe) return this.unsubscribe;
    const off = bus.onAny((event) => {
      if (!this.recordedTypes.has(event.type as MusesEventType)) return;
      appendFileSync(this.file, JSON.stringify(event) + "\n", "utf-8");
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

  filePath(): string {
    return this.file;
  }
}
