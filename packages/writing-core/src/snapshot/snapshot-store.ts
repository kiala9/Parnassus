/**
 * SnapshotStore — per-chapter durable record, in-memory MVP.
 *
 * Each commit stores three artifacts (per the plan §5):
 *   - text:       the chapter prose (post Writer)
 *   - truth:      the RuntimeState AFTER applying that chapter's
 *                 approved proposal
 *   - candidates: the Extractor's output (for replay if reconciler
 *                 needs to be re-run with a new prompt version)
 *   - traces:     the LlmCallEvent log for that chapter
 *
 * `rewind(targetChapter)` drops all snapshots above the target and
 * returns the truth at the target. This is the writes-崩了-can-roll-
 * back contract from the plan.
 *
 * Persistence (file system) is deferred to P2. The interface stays
 * stable so swapping in a disk-backed store later is a one-class change.
 */

import type {
  LlmCallEvent,
  RuntimeState,
} from "@muses/writing-contracts";

export interface ChapterSnapshot {
  readonly chapter: number;
  /** Writer-produced chapter title. Distinct from RuntimeState summary titles. */
  readonly title?: string;
  readonly text: string;
  readonly truth: RuntimeState;
  /** Extractor candidate pool (opaque at core layer; agents own its shape). */
  readonly candidates: unknown;
  readonly traces: ReadonlyArray<LlmCallEvent>;
  readonly committedAt: string;
  readonly promptVersions: Readonly<Record<string, string>>;
}

export interface SnapshotStore {
  commit(snapshot: ChapterSnapshot): void;
  get(chapter: number): ChapterSnapshot | undefined;
  list(): readonly ChapterSnapshot[];
  /**
   * Drop all snapshots with chapter > targetChapter. Returns the truth at
   * targetChapter, or undefined if it doesn't exist.
   */
  rewind(targetChapter: number): RuntimeState | undefined;
  clear(): void;
  size(): number;
  /**
   * Absolute path of the chapter folder on disk, or undefined if either
   *  - the chapter isn't committed, or
   *  - the store doesn't back to disk (e.g. InMemorySnapshotStore).
   */
  dirOf(chapter: number): string | undefined;
}

export class InMemorySnapshotStore implements SnapshotStore {
  private readonly snapshots = new Map<number, ChapterSnapshot>();

  commit(snapshot: ChapterSnapshot): void {
    this.snapshots.set(snapshot.chapter, snapshot);
  }

  get(chapter: number): ChapterSnapshot | undefined {
    return this.snapshots.get(chapter);
  }

  list(): readonly ChapterSnapshot[] {
    return [...this.snapshots.values()].sort(
      (a, b) => a.chapter - b.chapter,
    );
  }

  rewind(targetChapter: number): RuntimeState | undefined {
    const target = this.snapshots.get(targetChapter);
    if (!target) return undefined;
    for (const ch of [...this.snapshots.keys()]) {
      if (ch > targetChapter) this.snapshots.delete(ch);
    }
    return target.truth;
  }

  clear(): void {
    this.snapshots.clear();
  }

  size(): number {
    return this.snapshots.size;
  }

  dirOf(_chapter: number): string | undefined {
    return undefined;
  }
}
