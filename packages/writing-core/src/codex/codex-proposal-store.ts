/**
 * Durable Codex change-proposal store under `<bookRoot>/.swarm/codex-proposals`.
 * Reconciler inbox upserts go through `planCodexProposalInbox` so each
 * bookId+entry+path keeps at most one pending while history is preserved.
 *
 * Multi-write commits use staging + rollback for ordinary exceptions.
 * Process-crash atomicity is out of scope (future transaction kernel).
 */
import { createHash, randomUUID } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import {
  CodexChangeProposalSchema,
  type CodexChangeProposal,
} from "@muses/writing-contracts";
import {
  planCodexProposalInbox,
  type CodexProposalInboxOutcome,
  type PlanCodexProposalInboxResult,
} from "./codex-proposal-inbox.js";

const WIN_RESERVED = /[<>:"/\\|?*\x00-\x1f]/g;
const RECONCILER_AGENT = "reconciler";

/** Narrow fs surface used by the store (swappable in tests). */
export type CodexProposalStoreFs = {
  readonly existsSync: typeof nodeFs.existsSync;
  readonly mkdirSync: typeof nodeFs.mkdirSync;
  readonly readdirSync: typeof nodeFs.readdirSync;
  readonly readFileSync: typeof nodeFs.readFileSync;
  readonly writeFileSync: typeof nodeFs.writeFileSync;
  readonly copyFileSync: typeof nodeFs.copyFileSync;
  readonly renameSync: typeof nodeFs.renameSync;
  readonly rmSync: typeof nodeFs.rmSync;
};

let storeFs: CodexProposalStoreFs = nodeFs;

/** Test-only seam — pass `null` to restore node:fs. */
export function setCodexProposalStoreFsForTests(next: CodexProposalStoreFs | null): void {
  storeFs = next ?? nodeFs;
}

export interface CodexProposalInboxUpsertResult extends PlanCodexProposalInboxResult {
  /** The sole pending proposal for the inbox key after applying writes. */
  readonly pending: CodexChangeProposal;
}

export interface CodexProposalInboxBatchResult {
  /** One planner result per input, in input order. */
  readonly results: readonly CodexProposalInboxUpsertResult[];
  /** Pending proposal from each result (same order). */
  readonly pending: readonly CodexChangeProposal[];
  /**
   * Restore memory + durable bytes to the pre-batch snapshot.
   * Idempotent: a second call is a no-op.
   * Ordinary restore failures are aggregated; not crash-atomic.
   */
  readonly undo: () => void;
}

/** Raw UTF-16 code-unit total order (locale-independent). */
function compareCodeUnit(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export class CodexProposalStore {
  private readonly proposals = new Map<string, CodexChangeProposal>();

  private constructor(private readonly bookRoot: string) {}

  static load(bookRoot: string): CodexProposalStore {
    const store = new CodexProposalStore(bookRoot);
    store.hydrateFromDisk();
    return store;
  }

  /**
   * Re-read proposal files into this store instance (object identity preserved).
   *
   * Fully loads/validates into a temporary store first; only on success replaces
   * the in-memory map. Load failure (e.g. quarantined invalid files) throws and
   * leaves this instance's memory untouched.
   */
  reloadFromDisk(): void {
    const temp = new CodexProposalStore(this.bookRoot);
    temp.hydrateFromDisk();
    this.replaceMemoryFrom(temp);
  }

  private hydrateFromDisk(): void {
    const dir = this.rootDir();
    if (!storeFs.existsSync(dir)) return;

    const failures: string[] = [];
    let bookId: string | undefined;

    for (const fileName of storeFs.readdirSync(dir).sort(compareCodeUnit)) {
      if (!fileName.endsWith(".json")) continue;

      let input: unknown;
      try {
        input = JSON.parse(storeFs.readFileSync(join(dir, fileName), "utf-8"));
      } catch {
        this.quarantine(fileName);
        failures.push(`${fileName}: invalid JSON`);
        continue;
      }

      const parsed = CodexChangeProposalSchema.safeParse(input);
      if (!parsed.success) {
        this.quarantine(fileName);
        failures.push(`${fileName}: schema validation failed`);
        continue;
      }
      if (this.proposals.has(parsed.data.id)) {
        this.quarantine(fileName);
        failures.push(`${fileName}: duplicate proposal id ${parsed.data.id}`);
        continue;
      }
      if (bookId === undefined) {
        bookId = parsed.data.bookId;
      } else if (parsed.data.bookId !== bookId) {
        this.quarantine(fileName);
        failures.push(
          `${fileName}: cross-book id ${parsed.data.bookId} (store book ${bookId})`,
        );
        continue;
      }
      this.put(parsed.data);
    }

    if (failures.length > 0) {
      throw new Error(
        `CodexProposalStore.load: quarantined invalid proposal files under ${dir}: ${failures.join("; ")}`,
      );
    }
  }

  private replaceMemoryFrom(source: CodexProposalStore): void {
    this.proposals.clear();
    for (const [id, proposal] of source.proposals) {
      this.proposals.set(id, structuredClone(proposal));
    }
  }

  create(input: unknown): CodexChangeProposal {
    const proposal = CodexChangeProposalSchema.parse(input);
    if (this.proposals.has(proposal.id)) {
      throw new Error(`CodexProposalStore: proposal ${proposal.id} already exists`);
    }
    this.assertBookId(proposal.bookId);
    this.assertReconcilerPendingUsesUpsert(proposal);
    this.commitWrites([proposal]);
    return structuredClone(proposal);
  }

  read(id: string): CodexChangeProposal | null {
    const proposal = this.proposals.get(id);
    return proposal ? structuredClone(proposal) : null;
  }

  list(): CodexChangeProposal[] {
    return [...this.proposals.values()]
      .sort((a, b) => {
        const byTime = compareCodeUnit(a.createdAt, b.createdAt);
        if (byTime !== 0) return byTime;
        return compareCodeUnit(a.id, b.id);
      })
      .map((proposal) => structuredClone(proposal));
  }

  update(input: unknown): CodexChangeProposal {
    const proposal = CodexChangeProposalSchema.parse(input);
    if (!this.proposals.has(proposal.id)) {
      throw new Error(`CodexProposalStore: proposal ${proposal.id} not found`);
    }
    this.assertBookId(proposal.bookId);
    // Status resolutions (applied/rejected/superseded/conflict) may update in place.
    // Reconciler pending writes must go through upsertIncoming to keep one-pending/path.
    this.assertReconcilerPendingUsesUpsert(proposal);
    this.commitWrites([proposal]);
    return structuredClone(proposal);
  }

  delete(id: string): void {
    const file = this.filePath(id);
    if (storeFs.existsSync(file)) {
      storeFs.rmSync(file, { force: true });
    }
    this.proposals.delete(id);
  }

  /**
   * Reconciler inbox entrypoint: single-item facade over `upsertIncomingBatch`.
   * Does not expose the batch undo handle (no dangling UoW transaction).
   */
  upsertIncoming(input: unknown): CodexProposalInboxUpsertResult {
    const batch = this.upsertIncomingBatch([input]);
    const result = batch.results[0];
    if (!result) {
      throw new Error("CodexProposalStore.upsertIncoming: empty batch result");
    }
    return result;
  }

  /**
   * Pipeline same-UoW batch: validate all inputs, plan sequentially on a pure
   * working snapshot, merge the final write set, then `commitWrites` once.
   * Any plan/commit failure leaves durable state untouched (ordinary exceptions).
   * Returned `undo` restores the pre-batch memory map and disk bytes.
   */
  upsertIncomingBatch(inputs: readonly unknown[]): CodexProposalInboxBatchResult {
    const parsed = inputs.map((input) => CodexChangeProposalSchema.parse(input));
    for (const proposal of parsed) {
      this.assertBookId(proposal.bookId);
    }
    if (parsed.length >= 2) {
      const firstBookId = parsed[0]!.bookId;
      for (const proposal of parsed) {
        if (proposal.bookId !== firstBookId) {
          throw new Error(
            `CodexProposalStore.upsertIncomingBatch: mixed bookId in batch (${firstBookId} vs ${proposal.bookId})`,
          );
        }
      }
    }

    const working = new Map(
      [...this.proposals.entries()].map(([id, proposal]) => [id, structuredClone(proposal)]),
    );
    const mergedWrites = new Map<string, CodexChangeProposal>();
    const results: CodexProposalInboxUpsertResult[] = [];

    for (const incoming of parsed) {
      const planned = planCodexProposalInbox(listFromMap(working), incoming);
      for (const write of planned.writes) {
        this.assertBookId(write.bookId);
        const cloned = structuredClone(write);
        mergedWrites.set(cloned.id, cloned);
        working.set(cloned.id, structuredClone(cloned));
      }

      const pending = resolvePending(planned, working);
      results.push({
        writes: planned.writes.map((item) => structuredClone(item)),
        outcome: structuredClone(planned.outcome) as CodexProposalInboxOutcome,
        pending: structuredClone(pending),
      });
    }

    const finalWrites = [...mergedWrites.values()].sort(compareCreatedAtThenId);
    const memoryBefore = new Map(
      [...this.proposals.entries()].map(([id, proposal]) => [id, structuredClone(proposal)]),
    );
    const diskBefore = finalWrites.map((write) => {
      const path = this.filePath(write.id);
      return {
        id: write.id,
        path,
        bytes: storeFs.existsSync(path) ? storeFs.readFileSync(path) : null,
      };
    });

    if (finalWrites.length > 0) {
      this.commitWrites(finalWrites);
    }

    let undone = false;
    const undo = (): void => {
      if (undone) return;
      undone = true;
      const restoreErrors: unknown[] = [];
      for (const snap of diskBefore) {
        try {
          if (snap.bytes === null) {
            if (storeFs.existsSync(snap.path)) {
              storeFs.rmSync(snap.path, { force: true });
            }
          } else {
            storeFs.mkdirSync(this.rootDir(), { recursive: true });
            storeFs.writeFileSync(snap.path, snap.bytes);
          }
        } catch (error) {
          restoreErrors.push(error);
        }
      }
      this.proposals.clear();
      for (const [id, proposal] of memoryBefore) {
        this.proposals.set(id, proposal);
      }
      if (restoreErrors.length > 0) {
        throw new AggregateError(
          restoreErrors,
          "CodexProposalStore.upsertIncomingBatch.undo: disk restore failed",
        );
      }
    };

    return {
      results,
      pending: results.map((item) => structuredClone(item.pending)),
      undo,
    };
  }

  private assertReconcilerPendingUsesUpsert(proposal: CodexChangeProposal): void {
    if (proposal.generatedBy?.agent !== RECONCILER_AGENT) return;
    if (proposal.status !== "pending") return;
    throw new Error(
      "CodexProposalStore: reconciler pending proposals must use upsertIncoming",
    );
  }

  private assertBookId(bookId: string): void {
    for (const existing of this.proposals.values()) {
      if (existing.bookId !== bookId) {
        throw new Error(
          `CodexProposalStore: bookId mismatch (store has ${existing.bookId}, got ${bookId})`,
        );
      }
    }
  }

  /**
   * Stage all writes to tmp files, then rename into place. On ordinary
   * exceptions, restore prior durable bytes and roll memory back.
   * Does not claim process-crash atomicity.
   */
  private commitWrites(writes: readonly CodexChangeProposal[]): void {
    if (writes.length === 0) return;
    const ids = new Set(writes.map((item) => item.id));
    if (ids.size !== writes.length) {
      throw new Error("CodexProposalStore.commitWrites: duplicate write ids");
    }

    const memorySnapshot = new Map(
      [...this.proposals.entries()].map(([id, proposal]) => [id, structuredClone(proposal)]),
    );
    const dir = this.rootDir();
    storeFs.mkdirSync(dir, { recursive: true });

    type Staging = {
      readonly write: CodexChangeProposal;
      readonly finalPath: string;
      readonly tmpPath: string;
      backupPath: string | null;
      readonly priorExisted: boolean;
    };
    const staged: Staging[] = [];
    const renamed: Staging[] = [];
    // Track backups/temps as soon as created so a mid-stage failure cannot leak them.
    const createdBackups: string[] = [];
    const createdTemps: string[] = [];

    try {
      for (const write of writes) {
        const finalPath = this.filePath(write.id);
        const tmpPath = join(dir, `.tmp-${proposalFileName(write.id)}-${randomUUID()}`);
        const priorExisted = storeFs.existsSync(finalPath);
        const entry: Staging = {
          write,
          finalPath,
          tmpPath,
          backupPath: null,
          priorExisted,
        };
        staged.push(entry);

        if (priorExisted) {
          const backupPath = join(dir, `.bak-${proposalFileName(write.id)}-${randomUUID()}`);
          storeFs.copyFileSync(finalPath, backupPath);
          createdBackups.push(backupPath);
          entry.backupPath = backupPath;
        }

        storeFs.writeFileSync(tmpPath, `${JSON.stringify(write, null, 2)}\n`, "utf-8");
        createdTemps.push(tmpPath);
      }

      for (const item of staged) {
        storeFs.renameSync(item.tmpPath, item.finalPath);
        renamed.push(item);
      }

      for (const item of staged) {
        this.put(item.write);
        if (item.backupPath) {
          storeFs.rmSync(item.backupPath, { force: true });
        }
      }
    } catch (error) {
      const rollbackErrors: unknown[] = [];

      for (const item of renamed.reverse()) {
        try {
          if (item.backupPath && storeFs.existsSync(item.backupPath)) {
            storeFs.renameSync(item.backupPath, item.finalPath);
          } else if (!item.priorExisted && storeFs.existsSync(item.finalPath)) {
            storeFs.rmSync(item.finalPath, { force: true });
          }
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError);
        }
      }

      for (const tmpPath of createdTemps) {
        try {
          storeFs.rmSync(tmpPath, { force: true });
        } catch (cleanupError) {
          rollbackErrors.push(cleanupError);
        }
      }
      for (const backupPath of createdBackups) {
        try {
          if (storeFs.existsSync(backupPath)) {
            storeFs.rmSync(backupPath, { force: true });
          }
        } catch (cleanupError) {
          rollbackErrors.push(cleanupError);
        }
      }

      this.proposals.clear();
      for (const [id, proposal] of memorySnapshot) {
        this.proposals.set(id, proposal);
      }

      if (rollbackErrors.length > 0) {
        throw new AggregateError(
          [error, ...rollbackErrors],
          "CodexProposalStore.commitWrites: commit failed and rollback/cleanup also failed",
        );
      }
      throw error;
    }
  }

  private rootDir(): string {
    return join(this.bookRoot, ".swarm", "codex-proposals");
  }

  private filePath(id: string): string {
    return join(this.rootDir(), proposalFileName(id));
  }

  private put(proposal: CodexChangeProposal): void {
    this.proposals.set(proposal.id, structuredClone(proposal));
  }

  private quarantine(fileName: string): void {
    const source = join(this.rootDir(), fileName);
    const corruptDir = join(this.rootDir(), ".corrupt");
    storeFs.mkdirSync(corruptDir, { recursive: true });

    let destination: string;
    do {
      destination = join(
        corruptDir,
        `${fileName}.${Date.now()}-${randomUUID()}.corrupt`,
      );
    } while (storeFs.existsSync(destination));

    storeFs.renameSync(source, destination);
  }
}

function proposalFileName(id: string): string {
  const safe = id.replace(WIN_RESERVED, "-").replace(/[. ]+$/g, "-").slice(0, 120) || "proposal";
  const hash = createHash("sha1").update(id).digest("hex").slice(0, 12);
  return `${safe}-${hash}.json`;
}

function compareCreatedAtThenId(a: CodexChangeProposal, b: CodexChangeProposal): number {
  const byTime = compareCodeUnit(a.createdAt, b.createdAt);
  if (byTime !== 0) return byTime;
  return compareCodeUnit(a.id, b.id);
}

function listFromMap(
  proposals: ReadonlyMap<string, CodexChangeProposal>,
): CodexChangeProposal[] {
  return [...proposals.values()]
    .sort(compareCreatedAtThenId)
    .map((proposal) => structuredClone(proposal));
}

function resolvePending(
  planned: PlanCodexProposalInboxResult,
  working: ReadonlyMap<string, CodexChangeProposal>,
): CodexChangeProposal {
  if (planned.outcome.kind === "noop") {
    const pending = working.get(planned.outcome.pendingId);
    if (!pending) {
      throw new Error(
        `CodexProposalStore: noop pending ${planned.outcome.pendingId} missing from working snapshot`,
      );
    }
    return pending;
  }
  const pending = planned.writes.find((item) => item.status === "pending")
    ?? working.get(planned.outcome.pendingId);
  if (!pending) {
    throw new Error("CodexProposalStore: planner returned no pending proposal");
  }
  return pending;
}
