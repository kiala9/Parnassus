/**
 * RunArchiveStore — durable record of pipeline runs (P6-3a). Mirrors the
 * ArchiveStore pattern: interface here, Fs impl alongside, Noop default.
 *
 * Failure policy DIFFERS from ArchiveStore: recording must NEVER break the
 * pipeline (spec §5.3). The Fs impl swallows write errors (warns + marks
 * recordingComplete=false). The store methods themselves do not throw on
 * write failure.
 */
import type {
  RunArchiveEvent,
  RunIndexEntry,
  RunMeta,
  RunStageCheckpoint,
} from "@muses/writing-contracts";

export type {
  RunArchiveEvent,
  RunIndexEntry,
  RunMeta,
  RunStageCheckpoint,
} from "@muses/writing-contracts";

export interface RunPurgeResult {
  readonly purgedRefs: number;
}

export type RunArchiveWriteOperation = "begin" | "append" | "finalize";

export type RunArchiveWriteOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly operation: RunArchiveWriteOperation;
      readonly reason: string;
    };

export interface RunCheckpointInput {
  /** Metadata envelope. `productRef` is the run-relative path of the json file. */
  readonly checkpoint: RunStageCheckpoint;
  /** Structured product serialized into the checkpoint json. */
  readonly productJson: unknown;
  /** Optional prose sidecar written to `<base>.text.md` (human-readable). */
  readonly productText?: string;
}

export interface RunArchiveStore {
  /** Create the run dir + write meta.json (status: running). */
  beginRun(meta: RunMeta): void | RunArchiveWriteOutcome;
  /** Append one event line to the run's events.jsonl. */
  appendEvent(runId: string, event: RunArchiveEvent): void | RunArchiveWriteOutcome;
  /** Rewrite meta.json with terminal status + totals. */
  finalizeRun(meta: RunMeta): void | RunArchiveWriteOutcome;
  /** Tombstone a staged run and remove recovery-only artifacts. */
  purgeRun(runId: string): RunPurgeResult;
  /** Persist a stage product as a recovery checkpoint. Best-effort; never throws. */
  writeCheckpoint(runId: string, input: RunCheckpointInput): void;
  /** Checkpoint metadata for a run, ordered by write-completion time (endedAt). */
  readCheckpoints(runId: string): readonly RunStageCheckpoint[];
  /** The structured product json for a checkpoint (by productRef). */
  readCheckpointProduct(runId: string, productRef: string): unknown;
  /** Newest-first list of recorded runs. */
  list(): readonly RunIndexEntry[];
  /** Full event stream for a run (for replay). */
  readEvents(runId: string): readonly RunArchiveEvent[];
  /** Meta for a run. */
  readMeta(runId: string): RunMeta;
}

/** Default when no book is active (scratch). Swallows everything. */
export class NoopRunArchiveStore implements RunArchiveStore {
  beginRun(_meta: RunMeta): RunArchiveWriteOutcome { return { ok: true }; }
  appendEvent(_runId: string, _event: RunArchiveEvent): RunArchiveWriteOutcome { return { ok: true }; }
  finalizeRun(_meta: RunMeta): RunArchiveWriteOutcome { return { ok: true }; }
  purgeRun(_runId: string): RunPurgeResult {
    return { purgedRefs: 0 };
  }
  writeCheckpoint(_runId: string, _input: RunCheckpointInput): void {}
  readCheckpoints(_runId: string): readonly RunStageCheckpoint[] {
    return [];
  }
  readCheckpointProduct(_runId: string, _productRef: string): unknown {
    return undefined;
  }
  list(): readonly RunIndexEntry[] {
    return [];
  }
  readEvents(_runId: string): readonly RunArchiveEvent[] {
    return [];
  }
  readMeta(_runId: string): RunMeta {
    throw new Error("NoopRunArchiveStore: nothing to read");
  }
}

/** Test fixture. */
export class InMemoryRunArchiveStore implements RunArchiveStore {
  private readonly metas = new Map<string, RunMeta>();
  private readonly events = new Map<string, RunArchiveEvent[]>();
  private readonly checkpoints = new Map<string, RunStageCheckpoint[]>();
  private readonly products = new Map<string, unknown>();

  beginRun(meta: RunMeta): RunArchiveWriteOutcome {
    this.metas.set(meta.runId, meta);
    if (!this.events.has(meta.runId)) this.events.set(meta.runId, []);
    return { ok: true };
  }
  appendEvent(runId: string, event: RunArchiveEvent): RunArchiveWriteOutcome {
    const arr = this.events.get(runId) ?? [];
    arr.push(event);
    this.events.set(runId, arr);
    return { ok: true };
  }
  finalizeRun(meta: RunMeta): RunArchiveWriteOutcome {
    this.metas.set(meta.runId, meta);
    return { ok: true };
  }
  purgeRun(runId: string): RunPurgeResult {
    const meta = this.readMeta(runId);
    const endedAt = meta.endedAt ?? Date.now();
    const purgedRefs = 0;
    this.appendEvent(runId, {
      type: "run-purged",
      t: Math.max(0, endedAt - meta.startedAt),
      runId,
      chapter: meta.chapter,
      purgedRefs,
    });
    const { staged: _staged, ...rest } = meta;
    this.metas.set(runId, {
      ...rest,
      endedAt,
      status: "purged",
    });
    this.checkpoints.delete(runId);
    return { purgedRefs };
  }
  writeCheckpoint(runId: string, input: RunCheckpointInput): void {
    const arr = this.checkpoints.get(runId) ?? [];
    arr.push(input.checkpoint);
    this.checkpoints.set(runId, arr);
    this.products.set(`${runId}::${input.checkpoint.productRef}`, input.productJson);
  }
  readCheckpoints(runId: string): readonly RunStageCheckpoint[] {
    return [...(this.checkpoints.get(runId) ?? [])].sort(
      (a, b) => (a.endedAt ?? a.startedAt) - (b.endedAt ?? b.startedAt) || a.attempt - b.attempt,
    );
  }
  readCheckpointProduct(runId: string, productRef: string): unknown {
    return this.products.get(`${runId}::${productRef}`);
  }
  list(): readonly RunIndexEntry[] {
    return [...this.metas.values()]
      .filter((m) => m.status !== "purged")
      .sort((a, b) => b.startedAt - a.startedAt)
      .map((m) => ({
        runId: m.runId,
        bookId: m.bookId,
        chapter: m.chapter,
        startedAt: m.startedAt,
        status: m.status,
        ...(m.staged !== undefined ? { staged: m.staged } : {}),
      }));
  }
  readEvents(runId: string): readonly RunArchiveEvent[] {
    return this.events.get(runId) ?? [];
  }
  readMeta(runId: string): RunMeta {
    const m = this.metas.get(runId);
    if (!m) throw new Error(`InMemoryRunArchiveStore: no run ${runId}`);
    return m;
  }
}
