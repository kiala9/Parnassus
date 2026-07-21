/**
 * FileSystemSnapshotStore — per-chapter artifacts on disk.
 *
 * Layout (per plan §5):
 *   <rootDir>/.swarm/chapters/<NNNN>/
 *     text.md            # chapter prose (post Writer / post Reviser)
 *     truth.json         # full RuntimeState after this chapter's proposal applied
 *     extractor.json     # candidate pool for reconciler replay
 *     llm-trace.jsonl    # one JSON event per line for this chapter's LLM calls
 *
 * Chapter folders are zero-padded to 4 digits so `ls` / `git diff` is stable
 * past 99 chapters.
 *
 * `rewind(N)` deletes every chapter folder strictly greater than N and
 * returns the truth at N (or undefined if N has no snapshot).
 *
 * The store is a strict superset of InMemorySnapshotStore — every commit
 * also goes into an in-memory cache so callers don't pay disk I/O per
 * `get` / `list`. The disk is the source of truth on construction (we
 * read existing chapter folders on init).
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  RuntimeStateSchema,
  type LlmCallEvent,
  type RuntimeState,
} from "@muses/writing-contracts";
import type { ChapterContentVersionStore } from "./chapter-content-version-store.js";
import type { ChapterSnapshot, SnapshotStore } from "./snapshot-store.js";

export interface FileSystemSnapshotStoreOptions {
  /** Project root for the book. `.swarm/` will live inside this directory. */
  readonly rootDir: string;
  /** Clock injection for deterministic history snapshot names in tests. */
  readonly now?: () => string;
  /**
   * If true, scan rootDir/.swarm/chapters at construction time and hydrate
   * the in-memory cache. Default true — only flip off in tests that build
   * a fresh store and don't care about disk state.
   */
  readonly hydrate?: boolean;
  readonly chapterSeam?: ChapterContentVersionStore;
  /**
   * Test-only fault injection for atomic truth-only path (#104783 / #104796).
   * Called after truth.json.tmp is written, before rename to truth.json.
   */
  readonly afterTruthTmpWrite?: () => void;
  /**
   * Test-only counterpart for the MISSING-snapshot branch: fires after the
   * staging directory is fully written but before the rename that publishes it.
   * `afterTruthTmpWrite` only covers the existing-truth path, so without this
   * the staging branch's atomicity cannot be fault-tested at all.
   */
  readonly beforeStagingRename?: () => void;
}

const PAD = 4;

export class FileSystemSnapshotStore implements SnapshotStore {
  private readonly rootDir: string;
  private readonly now: () => string;
  readonly chapterSeam: ChapterContentVersionStore | undefined;
  private readonly afterTruthTmpWrite: (() => void) | undefined;
  private readonly beforeStagingRename: (() => void) | undefined;
  private readonly snapshots = new Map<number, ChapterSnapshot>();

  constructor(options: FileSystemSnapshotStoreOptions) {
    this.rootDir = options.rootDir;
    this.now = options.now ?? (() => new Date().toISOString());
    this.chapterSeam = options.chapterSeam;
    this.afterTruthTmpWrite = options.afterTruthTmpWrite;
    this.beforeStagingRename = options.beforeStagingRename;
    if (options.hydrate !== false) {
      this.hydrate();
    }
  }

  /**
   * Full chapter authoring commit — original multi-file path with
   * ChapterContentVersionStore seam + text.md history stash (#104911).
   * Atomic truth-only updates must use commitTruthOnly, not this method.
   */
  commit(snapshot: ChapterSnapshot): void {
    this.snapshots.set(snapshot.chapter, snapshot);
    const dir = this.chapterDir(snapshot.chapter);
    mkdirSync(dir, { recursive: true });
    const textPath = path.join(dir, "text.md");
    if (this.chapterSeam) {
      this.chapterSeam.commitVersion(snapshot.chapter, { text: snapshot.text });
    } else {
      this.snapshotExistingText(textPath, dir);
      writeFileSync(textPath, snapshot.text, "utf-8");
    }
    writeFileSync(
      path.join(dir, "truth.json"),
      JSON.stringify(snapshot.truth, null, 2),
      "utf-8",
    );
    writeFileSync(
      path.join(dir, "extractor.json"),
      JSON.stringify(snapshot.candidates ?? null, null, 2),
      "utf-8",
    );
    const trace = snapshot.traces.map((e) => JSON.stringify(e)).join("\n");
    writeFileSync(
      path.join(dir, "llm-trace.jsonl"),
      trace.length > 0 ? trace + "\n" : "",
      "utf-8",
    );
    writeFileSync(
      path.join(dir, "meta.json"),
      JSON.stringify(
        {
          chapter: snapshot.chapter,
          ...(snapshot.title !== undefined && snapshot.title.trim().length > 0
            ? { title: snapshot.title.trim() }
            : {}),
          committedAt: snapshot.committedAt,
          promptVersions: snapshot.promptVersions,
        },
        null,
        2,
      ),
      "utf-8",
    );
  }

  /**
   * Truth-only re-persist for persistRuntimeState re-persist paths (#104783 / #104796).
   * - Existing chapter: sole durable write is truth.json via sibling .tmp + rename.
   * - Missing chapter: stage minimal complete dir then rename (does not use chapterSeam).
   * Memory updated only after success; temps cleaned on failure.
   */
  commitTruthOnly(input: {
    chapter: number
    truth: RuntimeState
    base?: ChapterSnapshot
  }): void {
    const dir = this.chapterDir(input.chapter);
    const truthPath = path.join(dir, "truth.json");
    const prev = this.snapshots.get(input.chapter) ?? input.base;
    const nextSnap: ChapterSnapshot = {
      chapter: input.chapter,
      ...(prev?.title !== undefined ? { title: prev.title } : {}),
      text: prev?.text ?? "",
      truth: input.truth,
      candidates: prev?.candidates,
      traces: prev?.traces ?? [],
      committedAt: prev?.committedAt ?? this.now(),
      promptVersions: prev?.promptVersions ?? {},
    };

    if (existsSync(truthPath)) {
      // Existing snapshot: atomic sibling-temp truth replace only
      // (leaves text.md / extractor / meta / chapterSeam untouched)
      const tmp = `${truthPath}.tmp`;
      try {
        writeFileSync(tmp, JSON.stringify(input.truth, null, 2), "utf-8");
        this.afterTruthTmpWrite?.();
        renameSync(tmp, truthPath);
      } catch (e) {
        if (existsSync(tmp)) {
          try {
            rmSync(tmp);
          } catch {
            /* clean best-effort */
          }
        }
        throw e;
      }
      this.snapshots.set(input.chapter, nextSnap);
      return;
    }

    // Missing snapshot: stage minimal complete chapter dir, then rename
    const parent = path.dirname(dir);
    mkdirSync(parent, { recursive: true });
    const staging = path.join(
      parent,
      `.staging-${path.basename(dir)}-${Date.now().toString(36)}`,
    );
    try {
      mkdirSync(staging, { recursive: true });
      writeFileSync(path.join(staging, "text.md"), nextSnap.text, "utf-8");
      writeFileSync(
        path.join(staging, "truth.json"),
        JSON.stringify(input.truth, null, 2),
        "utf-8",
      );
      writeFileSync(
        path.join(staging, "extractor.json"),
        JSON.stringify(nextSnap.candidates ?? null, null, 2),
        "utf-8",
      );
      const trace = nextSnap.traces.map((e) => JSON.stringify(e)).join("\n");
      writeFileSync(
        path.join(staging, "llm-trace.jsonl"),
        trace.length > 0 ? `${trace}\n` : "",
        "utf-8",
      );
      writeFileSync(
        path.join(staging, "meta.json"),
        JSON.stringify(
          {
            chapter: nextSnap.chapter,
            ...(nextSnap.title !== undefined && nextSnap.title.trim().length > 0
              ? { title: nextSnap.title.trim() }
              : {}),
            committedAt: nextSnap.committedAt,
            promptVersions: nextSnap.promptVersions,
          },
          null,
          2,
        ),
        "utf-8",
      );
      this.beforeStagingRename?.();
      renameSync(staging, dir);
    } catch (e) {
      if (existsSync(staging)) rmSync(staging, { recursive: true, force: true });
      throw e;
    }
    this.snapshots.set(input.chapter, nextSnap);
  }

  get(chapter: number): ChapterSnapshot | undefined {
    return this.snapshots.get(chapter);
  }

  delete(chapter: number): void {
    this.snapshots.delete(chapter);
    const dir = this.chapterDir(chapter);
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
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
      if (ch > targetChapter) {
        this.snapshots.delete(ch);
        const dir = this.chapterDir(ch);
        if (existsSync(dir)) {
          rmSync(dir, { recursive: true, force: true });
        }
      }
    }
    return target.truth;
  }

  clear(): void {
    this.snapshots.clear();
    const chaptersRoot = path.join(this.rootDir, ".swarm", "chapters");
    if (existsSync(chaptersRoot)) {
      rmSync(chaptersRoot, { recursive: true, force: true });
    }
  }

  size(): number {
    return this.snapshots.size;
  }

  dirOf(chapter: number): string | undefined {
    if (!this.snapshots.has(chapter)) return undefined;
    return this.chapterDir(chapter);
  }

  /**
   * Re-read `.swarm/chapters/*` into this instance (object identity preserved;
   * `chapterSeam` reference unchanged). Fully hydrates a temporary store with
   * RuntimeStateSchema validation first; only on success replaces the cache.
   * Hydrate failure leaves this cache untouched and does no extra disk repair.
   */
  reloadFromDisk(): void {
    const temp = new FileSystemSnapshotStore({
      rootDir: this.rootDir,
      now: this.now,
      hydrate: false,
      // No chapterSeam: temp is read-only cache build; seam stays on `this`.
    });
    temp.hydrate();
    this.replaceCacheFrom(temp);
  }

  private replaceCacheFrom(source: FileSystemSnapshotStore): void {
    this.snapshots.clear();
    for (const [chapter, snap] of source.snapshots) {
      this.snapshots.set(chapter, snap);
    }
  }

  private chapterDir(chapter: number): string {
    const padded = String(chapter).padStart(PAD, "0");
    return path.join(this.rootDir, ".swarm", "chapters", padded);
  }

  private snapshotExistingText(textPath: string, dir: string): void {
    if (!existsSync(textPath)) return;
    try {
      const previousText = readFileSync(textPath, "utf-8");
      const stamp = this.now().replace(/[:.]/g, "-");
      const historyDir = path.join(dir, "history");
      mkdirSync(historyDir, { recursive: true });
      writeFileSync(
        path.join(historyDir, `text-${stamp}.md`),
        previousText,
        "utf-8",
      );
    } catch {
      // allow-silent-fallback: chapter history snapshots are best-effort;
      // failed archival must not block the pipeline's canonical text write.
    }
  }

  /** Read whatever chapters already exist on disk into the in-memory cache. */
  private hydrate(): void {
    const chaptersRoot = path.join(this.rootDir, ".swarm", "chapters");
    if (!existsSync(chaptersRoot)) return;
    for (const entry of readdirSync(chaptersRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const chapterNum = Number(entry.name);
      if (!Number.isInteger(chapterNum) || chapterNum < 0) continue;
      const dir = path.join(chaptersRoot, entry.name);
      try {
        const text = readFileSync(path.join(dir, "text.md"), "utf-8");
        // P9·SEED: schema-parse so old snapshots restore missing defaults
        // (e.g. cheatProgress) instead of raw cast leaving them undefined.
        // Zod's object strip also drops retired keys (e.g. the removed
        // codex-seed flag) from pre-P7 snapshots without rejecting them.
        const truth = RuntimeStateSchema.parse(
          JSON.parse(readFileSync(path.join(dir, "truth.json"), "utf-8")),
        );
        const candidatesRaw = readFileSync(
          path.join(dir, "extractor.json"),
          "utf-8",
        );
        const candidates = candidatesRaw.trim().length > 0
          ? (JSON.parse(candidatesRaw) as unknown)
          : null;
        const traceRaw = existsSync(path.join(dir, "llm-trace.jsonl"))
          ? readFileSync(path.join(dir, "llm-trace.jsonl"), "utf-8")
          : "";
        const traces = traceRaw
          .split("\n")
          .filter((line) => line.trim().length > 0)
          .map((line) => JSON.parse(line) as LlmCallEvent);
        const metaRaw = existsSync(path.join(dir, "meta.json"))
          ? readFileSync(path.join(dir, "meta.json"), "utf-8")
          : '{"committedAt":"","promptVersions":{}}';
        const meta = JSON.parse(metaRaw) as {
          title?: string;
          committedAt?: string;
          promptVersions?: Record<string, string>;
        };
        const title = typeof meta.title === "string" && meta.title.trim().length > 0
          ? meta.title.trim()
          : undefined;
        this.snapshots.set(chapterNum, {
          chapter: chapterNum,
          ...(title ? { title } : {}),
          text,
          truth,
          candidates,
          traces,
          committedAt: meta.committedAt ?? "",
          promptVersions: meta.promptVersions ?? {},
        });
      } catch {
        // No silent fallback policy: hydration errors should surface to the
        // user, but they should not block the store from working — re-throw
        // so the operator sees the corrupt chapter, and they can manually
        // intervene (move the chapter aside).
        throw new Error(
          `FileSystemSnapshotStore: failed to hydrate chapter ${chapterNum} at ${dir}. Move the chapter folder aside and retry.`,
        );
      }
    }
  }
}
