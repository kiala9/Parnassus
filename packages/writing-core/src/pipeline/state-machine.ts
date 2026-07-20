/**
 * StateMachine — enforces the PipelinePhase transition table.
 *
 * Every transition must appear in ALLOWED_TRANSITIONS (defined in
 * writing-contracts/pipeline.ts). Illegal transitions throw — never
 * silently degrade. Transitions emit `pipeline.transition` events
 * via the injected EventBus.
 *
 * The state machine knows nothing about agents or LLMs. Pipeline
 * composes it with the registry and event emission.
 */

import {
  type PipelinePhase,
  type PipelineStateSnapshot,
  type TransitionTrigger,
  isAllowedTransition,
} from "@muses/writing-contracts";
import type { EventBus } from "../events/event-bus.js";
import { genId, nowIso } from "../util/id.js";

export interface StateMachineOptions {
  readonly bus: EventBus;
  readonly bookId: string;
  readonly initialPhase?: PipelinePhase;
  readonly initialChapter?: number;
}

export class PipelineStateMachine {
  private phaseInternal: PipelinePhase;
  private chapterInternal: number;
  private enteredAtInternal: string;
  private readonly bus: EventBus;
  private readonly bookId: string;

  constructor(options: StateMachineOptions) {
    this.bus = options.bus;
    this.bookId = options.bookId;
    this.phaseInternal = options.initialPhase ?? "idle";
    this.chapterInternal = options.initialChapter ?? 0;
    this.enteredAtInternal = nowIso();
  }

  phase(): PipelinePhase {
    return this.phaseInternal;
  }

  chapter(): number {
    return this.chapterInternal;
  }

  snapshot(): PipelineStateSnapshot {
    return {
      phase: this.phaseInternal,
      chapter: this.chapterInternal,
      bookId: this.bookId,
      enteredAt: this.enteredAtInternal,
    };
  }

  /** Set the chapter context (call once per chapter cycle, not per transition). */
  setChapter(chapter: number): void {
    this.chapterInternal = chapter;
  }

  /**
   * Attempt a transition. Throws if (from, to, trigger) is not in the
   * table. Emits `pipeline.transition` on success.
   */
  transitionTo(to: PipelinePhase, trigger: TransitionTrigger): void {
    const from = this.phaseInternal;
    if (!isAllowedTransition(from, to, trigger)) {
      throw new Error(
        `Illegal pipeline transition: ${from} -[${trigger}]-> ${to}`,
      );
    }
    // Commit phase first — observers must not veto an already-decided transition.
    // Emit may still throw and propagate, but phase/chapter/enteredAt are durable.
    this.phaseInternal = to;
    this.enteredAtInternal = nowIso();
    this.bus.emit({
      type: "pipeline.transition",
      eventId: genId("tr"),
      timestamp: nowIso(),
      bookId: this.bookId,
      ...(this.chapterInternal > 0 ? { chapter: this.chapterInternal } : {}),
      from,
      to,
      trigger,
    });
  }

  /** Check whether `to` is reachable from the current phase under `trigger`. */
  canTransition(to: PipelinePhase, trigger: TransitionTrigger): boolean {
    return isAllowedTransition(this.phaseInternal, to, trigger);
  }

  /**
   * Force a transition without consulting the table. Reserved for explicit
   * admin operations (rewind). Still emits a `pipeline.transition` event so
   * the user sees the jump in their trace — the trigger is `user-invoke`
   * but the event payload's `from`/`to` will reveal an otherwise-illegal
   * pair, which is intentional.
   *
   * DO NOT use this from normal stage methods. If you find yourself
   * reaching for it, the transition table is probably wrong.
   */
  forceTo(to: PipelinePhase, opts: { chapter?: number } = {}): void {
    const from = this.phaseInternal;
    if (opts.chapter !== undefined) this.chapterInternal = opts.chapter;
    // Commit phase first — observers must not veto an already-decided transition.
    this.phaseInternal = to;
    this.enteredAtInternal = nowIso();
    this.bus.emit({
      type: "pipeline.transition",
      eventId: genId("tr"),
      timestamp: nowIso(),
      bookId: this.bookId,
      ...(this.chapterInternal > 0 ? { chapter: this.chapterInternal } : {}),
      from,
      to,
      trigger: "user-invoke",
    });
  }

  /**
   * System hydrate/reset without emitting `pipeline.transition`.
   * Used by disk-reload paths where post-commit observers must not create
   * half-failure (state committed but caller sees throw). Rewind keeps
   * `forceTo` (with emit) semantics.
   */
  hydrateTo(to: PipelinePhase, opts: { chapter?: number } = {}): void {
    if (opts.chapter !== undefined) this.chapterInternal = opts.chapter;
    this.phaseInternal = to;
    this.enteredAtInternal = nowIso();
  }
}
