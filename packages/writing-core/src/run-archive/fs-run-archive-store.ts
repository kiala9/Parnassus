/**
 * FsRunArchiveStore — production impl. Layout:
 *   <rootDir>/.swarm/runs/<runId>/events.jsonl   (append-only, one event/line)
 *   <rootDir>/.swarm/runs/<runId>/meta.json      (rewritten on begin + finalize)
 *
 * Resilience (spec §5.3): write methods NEVER throw. A failure is logged and
 * the run is left with recordingComplete=false (the recorder tracks that). Read
 * methods DO throw (a missing/corrupt run is a real error for the caller).
 *
 * Launch-authority minting (beginRun genesis / legacy migration stamps) requires
 * a live Pipeline issuance capability. Construct minting stores via
 * {@link createPipelineOwnedFsRunArchiveStoreV0}.
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  RunArchiveEventSchema,
  RunMetaSchema,
  RunStageCheckpointSchema,
  type RunArchiveEvent,
  type RunIndexEntry,
  type RunMeta,
  type RunStageCheckpoint,
  type WriterContextLaunchModeV0,
  type WriterContextRunGenesisAuthorityV0,
} from "@muses/writing-contracts";
import type {
  RunArchiveStore,
  RunArchiveWriteOutcome,
  RunCheckpointInput,
  RunPurgeResult,
} from "./run-archive-store.js";
import {
  resolveArchivedWriterContextLaunchModeV0,
  WriterContextLaunchTelemetryLedgerV0,
} from "../pipeline/writer-context-launch-v0.js";
import {
  assertWriterContextLaunchIssuanceCapabilityV0,
  mintWriterContextLaunchIssuanceCapabilityV0,
  type WriterContextLaunchIssuanceCapabilityV0,
} from "../pipeline/writer-context-launch-issuance-capability-v0.js";
import {
  readLaunchGenesisSidecarV0,
  WriterContextLaunchAuthorityJournalV0,
  writeLaunchGenesisSidecarV0,
} from "../pipeline/writer-context-launch-authority-journal-v0.js";

export interface FsRunArchiveStoreOptions {
  readonly rootDir: string;
  /**
   * Live Pipeline issuance capability. Absent → beginRun genesis/stamp minting
   * throws; read/recovery paths remain available.
   */
  readonly issuanceCapability?: WriterContextLaunchIssuanceCapabilityV0;
}

/**
 * Pipeline-internal minting constructor. Not re-exported from the package
 * barrel — only Pipeline (and in-package tests) may import this module path.
 */
export function createPipelineOwnedFsRunArchiveStoreV0(rootDir: string): FsRunArchiveStore {
  return new FsRunArchiveStore({
    rootDir,
    issuanceCapability: mintWriterContextLaunchIssuanceCapabilityV0(),
  });
}

function assertSafeRunId(id: string): void {
  if (
    id.length === 0 ||
    id.includes("/") ||
    id.includes("\\") ||
    id.includes("..") ||
    id.includes(":")
  ) {
    throw new Error(`FsRunArchiveStore: unsafe runId "${id}"`);
  }
}

function countFiles(dir: string): number {
  if (!existsSync(dir)) return 0;
  let count = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) count += countFiles(full);
    else count += 1;
  }
  return count;
}

function errorReason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class FsRunArchiveStore implements RunArchiveStore {
  private readonly runsDir: string;
  private readonly droppedRunWarned = new Set<string>();
  private readonly launchAuthority: WriterContextLaunchAuthorityJournalV0;
  private readonly bookRoot: string;
  /** Runtime-private — not readable via property access / Reflect from outside. */
  #issuanceCapability: WriterContextLaunchIssuanceCapabilityV0 | undefined;

  constructor(options: FsRunArchiveStoreOptions) {
    this.bookRoot = path.resolve(options.rootDir);
    this.runsDir = path.join(this.bookRoot, ".swarm", "runs");
    this.launchAuthority = new WriterContextLaunchAuthorityJournalV0(this.bookRoot);
    if (options.issuanceCapability !== undefined) {
      assertWriterContextLaunchIssuanceCapabilityV0(options.issuanceCapability);
      this.#issuanceCapability = options.issuanceCapability;
    }
    // Fail closed on reopen if a prior suffix rollback left unattested run dirs.
    this.launchAuthority.assertRecoveryIntegrity();
  }

  private requireIssuanceCapability(): WriterContextLaunchIssuanceCapabilityV0 {
    if (this.#issuanceCapability === undefined) {
      throw Object.assign(
        new Error(
          "ABORTED_RESTART_REQUIRED: FsRunArchiveStore.beginRun requires a live Pipeline launch-issuance capability",
        ),
        { code: "ABORTED_RESTART_REQUIRED" as const },
      );
    }
    assertWriterContextLaunchIssuanceCapabilityV0(this.#issuanceCapability);
    return this.#issuanceCapability;
  }

  private dirOf(runId: string): string {
    assertSafeRunId(runId);
    return path.join(this.runsDir, runId);
  }

  private checkpointsDirOf(runId: string): string {
    return path.join(this.dirOf(runId), "checkpoints");
  }

  private jsonPathOf(runId: string, productRef: string): string {
    // productRef is run-relative, e.g. "checkpoints/writing-attempt-1.json".
    const safe = productRef.replace(/^checkpoints\//, "");
    if (safe.includes("/") || safe.includes("\\") || safe.includes("..")) {
      throw new Error(`FsRunArchiveStore: unsafe productRef "${productRef}"`);
    }
    if (!safe.endsWith(".json")) {
      throw new Error(`FsRunArchiveStore: checkpoint productRef must end with .json ("${productRef}")`);
    }
    return path.join(this.checkpointsDirOf(runId), safe);
  }

  private genesisPathOf(runId: string): string {
    return path.join(this.dirOf(runId), "launch-genesis.json");
  }

  beginRun(meta: RunMeta): RunArchiveWriteOutcome {
    const capability = this.requireIssuanceCapability();
    try {
      const dir = this.dirOf(meta.runId);
      mkdirSync(dir, { recursive: true });
      const mode = meta.writerContextLaunchMode ?? "LEGACY";
      const protocol = meta.runArchiveProtocol ?? "writer-context-launch-v0";
      const persistedMeta: RunMeta = {
        ...meta,
        writerContextLaunchMode: mode,
        runArchiveProtocol: protocol,
      };
      const genesisPath = this.genesisPathOf(meta.runId);
      if (protocol === "writer-context-launch-v0") {
        const retained = this.launchAuthority.attestedGenesis(meta.runId);
        if (retained !== undefined) {
          if (
            retained.runId !== meta.runId
            || retained.bookId !== meta.bookId
            || retained.chapter !== meta.chapter
            || retained.mode !== mode
          ) {
            return {
              ok: false,
              operation: "begin",
              reason: `launch genesis already exists for ${meta.runId} with a conflicting authority`,
            };
          }
          if (!existsSync(genesisPath)) {
            const frameHash = this.launchAuthority.committedFrameHashFor(meta.runId);
            if (frameHash === undefined) {
              return {
                ok: false,
                operation: "begin",
                reason: `launch genesis frame hash missing for ${meta.runId}`,
              };
            }
            writeLaunchGenesisSidecarV0(genesisPath, {
              genesis: retained,
              journalFrameHash: frameHash,
            });
          }
        } else {
          const issued = this.launchAuthority.issueRunGenesis(
            {
              runId: meta.runId,
              bookId: meta.bookId,
              chapter: meta.chapter,
              mode,
            },
            capability,
          );
          writeLaunchGenesisSidecarV0(genesisPath, {
            genesis: issued.genesis,
            journalFrameHash: issued.journalFrameHash,
          });
        }
      } else if (protocol === "pre-writer-context-launch-v0") {
        // Migration stamps are capability-gated Pipeline issuance at beginRun —
        // never auto-derived from mutable meta during resolve/recovery.
        this.launchAuthority.issueLegacyMigrationStamp(
          {
            runId: meta.runId,
            bookId: meta.bookId,
            chapter: meta.chapter,
          },
          capability,
        );
      }
      writeFileSync(path.join(dir, "meta.json"), JSON.stringify(persistedMeta, null, 2), "utf-8");
      return { ok: true };
    } catch (e) {
      if (
        e instanceof Error
        && (e as { code?: string }).code === "ABORTED_RESTART_REQUIRED"
      ) {
        throw e;
      }
      console.warn(`FsRunArchiveStore.beginRun failed for ${meta.runId}:`, e);
      // allow-silent-fallback: run archive writes are best-effort; the
      // recorder leaves recordingComplete=false when persistence degrades.
      return { ok: false, operation: "begin", reason: errorReason(e) };
    }
  }

  appendEvent(runId: string, event: RunArchiveEvent): RunArchiveWriteOutcome {
    try {
      const dir = this.dirOf(runId);
      if (!existsSync(dir)) {
        // TBO Ship1 B1: this branch used to drop silently while the recorder
        // kept recordingComplete=true — the only path that can swallow an
        // entire run's events with zero trace (prime suspect for the
        // 2026-07-04 resume blackout: events.jsonl frozen while 5 attempts +
        // audit rounds 3-7 ran). Warn once per runId so a live occurrence is
        // attributable; still drop (archive stays best-effort).
        if (!this.droppedRunWarned.has(runId)) {
          this.droppedRunWarned.add(runId);
          console.warn(
            `FsRunArchiveStore.appendEvent: run dir missing for ${runId} at ${dir} — events are being dropped`,
          );
        }
        return {
          ok: false,
          operation: "append",
          reason: `run dir missing for ${runId} at ${dir}`,
        };
      }
      appendFileSync(path.join(dir, "events.jsonl"), JSON.stringify(event) + "\n", "utf-8");
      return { ok: true };
    } catch (e) {
      console.warn(`FsRunArchiveStore.appendEvent failed for ${runId}:`, e);
      // allow-silent-fallback: run archive writes are best-effort; the
      // recorder leaves recordingComplete=false when persistence degrades.
      return { ok: false, operation: "append", reason: errorReason(e) };
    }
  }

  finalizeRun(meta: RunMeta): RunArchiveWriteOutcome {
    try {
      const dir = this.dirOf(meta.runId);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2), "utf-8");
      return { ok: true };
    } catch (e) {
      console.warn(`FsRunArchiveStore.finalizeRun failed for ${meta.runId}:`, e);
      // allow-silent-fallback: run archive writes are best-effort; the
      // recorder leaves recordingComplete=false when persistence degrades.
      return { ok: false, operation: "finalize", reason: errorReason(e) };
    }
  }

  purgeRun(runId: string): RunPurgeResult {
    const meta = this.readMeta(runId);
    const dir = this.dirOf(runId);
    const checkpointsDir = path.join(dir, "checkpoints");
    const purgedRefs = countFiles(checkpointsDir);
    if (existsSync(checkpointsDir)) {
      rmSync(checkpointsDir, { recursive: true, force: true });
    }
    const endedAt = meta.endedAt ?? Date.now();
    this.appendEvent(runId, {
      type: "run-purged",
      t: Math.max(0, endedAt - meta.startedAt),
      runId,
      chapter: meta.chapter,
      purgedRefs,
    });
    const { staged: _staged, ...rest } = meta;
    this.finalizeRun({
      ...rest,
      endedAt,
      status: "purged",
    });
    return { purgedRefs };
  }

  writeCheckpoint(runId: string, input: RunCheckpointInput): void {
    try {
      const dir = this.checkpointsDirOf(runId);
      mkdirSync(dir, { recursive: true });
      const jsonPath = this.jsonPathOf(runId, input.checkpoint.productRef);
      const envelope = { checkpoint: input.checkpoint, product: input.productJson };
      writeFileSync(jsonPath, JSON.stringify(envelope, null, 2), "utf-8");
      if (input.productText !== undefined) {
        writeFileSync(jsonPath.replace(/\.json$/, ".text.md"), input.productText, "utf-8");
      }
    } catch (e) {
      console.warn(`FsRunArchiveStore.writeCheckpoint failed for ${runId}:`, e);
      // allow-silent-fallback: checkpoint writes are best-effort recovery data.
    }
  }

  readCheckpoints(runId: string): readonly RunStageCheckpoint[] {
    const dir = this.checkpointsDirOf(runId);
    if (!existsSync(dir)) return [];
    const out: RunStageCheckpoint[] = [];
    for (const name of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
      try {
        const envelope = JSON.parse(readFileSync(path.join(dir, name), "utf-8"));
        out.push(RunStageCheckpointSchema.parse(envelope.checkpoint));
      } catch {
        // allow-silent-fallback: skip corrupt checkpoint files
      }
    }
    return out.sort(
      (a, b) => (a.endedAt ?? a.startedAt) - (b.endedAt ?? b.startedAt) || a.attempt - b.attempt,
    );
  }

  readCheckpointProduct(runId: string, productRef: string): unknown {
    let jsonPath: string;
    try {
      jsonPath = this.jsonPathOf(runId, productRef);
    } catch {
      return undefined;
    }
    if (!existsSync(jsonPath)) return undefined;
    try {
      return JSON.parse(readFileSync(jsonPath, "utf-8")).product;
    } catch {
      return undefined;
    }
  }

  list(): readonly RunIndexEntry[] {
    if (!existsSync(this.runsDir)) return [];
    const entries: RunIndexEntry[] = [];
    for (const d of readdirSync(this.runsDir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const metaPath = path.join(this.runsDir, d.name, "meta.json");
      if (!existsSync(metaPath)) continue;
      try {
        const meta = RunMetaSchema.parse(JSON.parse(readFileSync(metaPath, "utf-8")));
        if (meta.status === "purged") continue;
        entries.push({
          runId: meta.runId,
          bookId: meta.bookId,
          chapter: meta.chapter,
          startedAt: meta.startedAt,
          status: meta.status,
          ...(meta.staged !== undefined ? { staged: meta.staged } : {}),
        });
      } catch {
        // allow-silent-fallback: corrupt meta.json — skip from index
      }
    }
    return entries.sort((a, b) => b.startedAt - a.startedAt);
  }

  readEvents(runId: string): readonly RunArchiveEvent[] {
    const file = path.join(this.dirOf(runId), "events.jsonl");
    if (!existsSync(file)) throw new Error(`FsRunArchiveStore: no events for ${runId}`);
    const lines = readFileSync(file, "utf-8")
      .split("\n")
      .filter((line) => line.trim().length > 0);
    const events: RunArchiveEvent[] = [];
    const launchTelemetry = new WriterContextLaunchTelemetryLedgerV0();
    for (const line of lines) {
      let raw: unknown;
      try {
        raw = JSON.parse(line);
      } catch (cause) {
        if (/"type"\s*:\s*"writer-context-launch-telemetry"/.test(line)) continue;
        throw cause;
      }
      if (
        raw !== null
        && typeof raw === "object"
        && "type" in raw
        && raw.type === "writer-context-launch-telemetry"
      ) {
        const parsed = RunArchiveEventSchema.safeParse(raw);
        if (!parsed.success || parsed.data.type !== "writer-context-launch-telemetry") continue;
        try {
          launchTelemetry.accept(parsed.data.telemetry);
          events.push(parsed.data);
        } catch {
          // Launch telemetry is diagnostic only. Quarantine sparse, corrupt, or
          // conflicting records without weakening canonical meta/checkpoint replay.
        }
        continue;
      }
      events.push(RunArchiveEventSchema.parse(raw));
    }
    return events;
  }

  readMeta(runId: string): RunMeta {
    const file = path.join(this.dirOf(runId), "meta.json");
    if (!existsSync(file)) throw new Error(`FsRunArchiveStore: no meta for ${runId}`);
    return RunMetaSchema.parse(JSON.parse(readFileSync(file, "utf-8")));
  }

  /**
   * Journal-attested genesis. Sidecar alone is not authority.
   * Absent + no migration stamp fails closed at resolveAttestedLaunchMode.
   */
  readLaunchGenesis(runId: string): WriterContextRunGenesisAuthorityV0 | undefined {
    return this.launchAuthority.attestedGenesis(runId);
  }

  /**
   * Resolve launch mode from journal attestation. Mutable meta markers cannot
   * mint migration stamps here — stamps are capability-gated beginRun issuance.
   */
  resolveAttestedLaunchMode(meta: RunMeta): WriterContextLaunchModeV0 {
    this.launchAuthority.assertRecoveryIntegrity();
    const attestedGenesis = this.launchAuthority.attestedGenesis(meta.runId);
    const sidecar = readLaunchGenesisSidecarV0(this.genesisPathOf(meta.runId));
    if (attestedGenesis !== undefined) {
      if (sidecar === undefined) {
        throw Object.assign(
          new Error("ABORTED_RESTART_REQUIRED: attested launch genesis sidecar is missing"),
          { code: "ABORTED_RESTART_REQUIRED" as const },
        );
      }
      const frameHash = this.launchAuthority.committedFrameHashFor(meta.runId);
      if (frameHash === undefined || sidecar.journalFrameHash !== frameHash) {
        throw Object.assign(
          new Error(
            "ABORTED_RESTART_REQUIRED: launch genesis sidecar journal frame cross-link is stale",
          ),
          { code: "ABORTED_RESTART_REQUIRED" as const },
        );
      }
    }
    return resolveArchivedWriterContextLaunchModeV0({
      meta: {
        runId: meta.runId,
        bookId: meta.bookId,
        chapter: meta.chapter,
        ...(meta.writerContextLaunchMode !== undefined
          ? { writerContextLaunchMode: meta.writerContextLaunchMode }
          : {}),
        ...(meta.runArchiveProtocol !== undefined
          ? { runArchiveProtocol: meta.runArchiveProtocol }
          : {}),
      },
      attestedGenesis,
      hasLegacyMigrationStamp: this.launchAuthority.hasLegacyMigrationStamp({
        runId: meta.runId,
        bookId: meta.bookId,
        chapter: meta.chapter,
      }),
      ...(attestedGenesis !== undefined && sidecar !== undefined
        ? { genesisSidecar: sidecar.genesis }
        : {}),
    });
  }
}
