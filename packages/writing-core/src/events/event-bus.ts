/**
 * EventBus — strongly-typed pub/sub over MusesEvent.
 *
 * Every LLM call, pipeline transition, proposal lifecycle, audit
 * lifecycle, snapshot, and degradation flows through this bus. The
 * OmO adapter (P1) and fanfande IPC bridge (P3) both subscribe to
 * the same event types — that's the Studio Consumer Contract.
 *
 * Implementation notes:
 *   - Per-type listeners get correctly narrowed events at compile time.
 *   - `onAny` receives the full union; useful for trace recording.
 *   - A bounded ring buffer of recent events is retained for replay
 *     and post-hoc debugging (default 1000). The bus does NOT persist;
 *     persistence is SnapshotStore's job.
 */

import type { MusesEvent, MusesEventType } from "@muses/writing-contracts";

export type EventListener<T extends MusesEvent = MusesEvent> = (
  event: T,
) => void;

type TypeListener = (event: MusesEvent) => void;

const DEFAULT_BUFFER_SIZE = 1000;

export interface EventBusOptions {
  readonly bufferSize?: number;
}

export class EventBus {
  private readonly typed = new Map<MusesEventType, Set<TypeListener>>();
  private readonly wildcards = new Set<TypeListener>();
  private readonly buffer: MusesEvent[] = [];
  private readonly bufferSize: number;

  constructor(options: EventBusOptions = {}) {
    this.bufferSize = options.bufferSize ?? DEFAULT_BUFFER_SIZE;
  }

  /** Subscribe to a single event type. Returns an unsubscribe function. */
  on<T extends MusesEventType>(
    type: T,
    listener: EventListener<Extract<MusesEvent, { type: T }>>,
  ): () => void {
    let bucket = this.typed.get(type);
    if (!bucket) {
      bucket = new Set();
      this.typed.set(type, bucket);
    }
    const wrapped: TypeListener = (event) => {
      // The discriminator guarantees the cast; bucket only receives
      // its matching type.
      listener(event as Extract<MusesEvent, { type: T }>);
    };
    bucket.add(wrapped);
    return () => bucket?.delete(wrapped);
  }

  /** Subscribe to ALL events. Returns an unsubscribe function. */
  onAny(listener: EventListener): () => void {
    this.wildcards.add(listener);
    return () => this.wildcards.delete(listener);
  }

  /** Publish an event to all relevant subscribers. */
  emit(event: MusesEvent): void {
    this.recordInBuffer(event);
    const bucket = this.typed.get(event.type);
    if (bucket) {
      for (const listener of bucket) listener(event);
    }
    for (const listener of this.wildcards) listener(event);
  }

  /** Returns the recent-event ring buffer (newest last). */
  history(): readonly MusesEvent[] {
    return [...this.buffer];
  }

  /** Filter history by type. */
  historyOf<T extends MusesEventType>(
    type: T,
  ): ReadonlyArray<Extract<MusesEvent, { type: T }>> {
    return this.buffer.filter(
      (e): e is Extract<MusesEvent, { type: T }> => e.type === type,
    );
  }

  /** Clear the ring buffer (does not affect subscribers). */
  clearHistory(): void {
    this.buffer.length = 0;
  }

  /** Listener counts, useful for tests and debugging. */
  listenerCount(type?: MusesEventType): number {
    if (type === undefined) {
      let total = this.wildcards.size;
      for (const bucket of this.typed.values()) total += bucket.size;
      return total;
    }
    return (this.typed.get(type)?.size ?? 0) + this.wildcards.size;
  }

  private recordInBuffer(event: MusesEvent): void {
    this.buffer.push(event);
    while (this.buffer.length > this.bufferSize) this.buffer.shift();
  }
}
