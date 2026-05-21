/**
 * StyleBaselineStore — owns the frozen baseline + the pre-freeze sample buffer.
 *
 * Lifecycle (plan §6):
 *   1. Each approved chapter is fed via `recordChapter()`. Until the
 *      baseline is frozen, the fingerprint is added to `pending`.
 *   2. When `pending.length` reaches `baselineSize` (default 3), the
 *      baseline is frozen by averaging the buffer and persisted (if a
 *      `rootDir` was passed).
 *   3. After freeze, `recordChapter()` returns a StyleDrift so callers
 *      can emit a `style.drift` event.
 *
 * Pre-freeze recordings do NOT emit drift. The Comparator is silent until
 * baseline is locked. This matches the plan's promise: "前 3 章 freeze",
 * everything later → compare-and-warn.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type {
  StyleBaseline,
  StyleDrift,
  StyleFingerprint,
} from "@muses/writing-contracts";
import { aggregateFingerprints, analyzeStyle } from "./style-analyzer.js";
import { compareStyle } from "./style-comparator.js";

export interface StyleBaselineStoreOptions {
  readonly bookId: string;
  /** How many chapters to sample before freezing. Default 3. */
  readonly baselineSize?: number;
  /**
   * If provided, baseline persists to `<rootDir>/.swarm/style/baseline.json`.
   * If omitted, baseline is in-memory only (useful in tests).
   */
  readonly rootDir?: string;
}

export interface RecordResult {
  readonly fingerprint: StyleFingerprint;
  /** Drift is only computed once the baseline is frozen. */
  readonly drift?: StyleDrift;
  /** True iff this call caused the baseline to freeze. */
  readonly baselineJustFrozen: boolean;
  readonly baseline?: StyleBaseline;
}

export class StyleBaselineStore {
  private readonly bookId: string;
  private readonly baselineSize: number;
  private readonly rootDir: string | undefined;
  private readonly pending: StyleFingerprint[] = [];
  private baseline: StyleBaseline | undefined;

  constructor(opts: StyleBaselineStoreOptions) {
    this.bookId = opts.bookId;
    this.baselineSize = opts.baselineSize ?? 3;
    this.rootDir = opts.rootDir;
    if (this.rootDir) this.loadFromDisk();
  }

  /** Current baseline (if any). Read-only. */
  current(): StyleBaseline | undefined {
    return this.baseline;
  }

  hasBaseline(): boolean {
    return this.baseline !== undefined;
  }

  pendingCount(): number {
    return this.pending.length;
  }

  /**
   * Record a chapter's text. Returns the computed fingerprint, plus drift
   * info iff the baseline is frozen.
   */
  recordChapter(chapter: number, text: string): RecordResult {
    const fingerprint = analyzeStyle(text, chapter);
    if (this.baseline) {
      const drift = compareStyle(this.baseline.fingerprint, fingerprint);
      return { fingerprint, drift, baselineJustFrozen: false };
    }
    this.pending.push(fingerprint);
    if (this.pending.length >= this.baselineSize) {
      const aggregate = aggregateFingerprints(this.pending);
      this.baseline = {
        bookId: this.bookId,
        frozenAt: new Date().toISOString(),
        sourceChapters: this.pending.map((f) => f.chapter),
        fingerprint: aggregate,
      };
      this.saveToDisk();
      return {
        fingerprint,
        baselineJustFrozen: true,
        baseline: this.baseline,
      };
    }
    return { fingerprint, baselineJustFrozen: false };
  }

  private styleFile(): string | undefined {
    if (!this.rootDir) return undefined;
    return path.join(this.rootDir, ".swarm", "style", "baseline.json");
  }

  private saveToDisk(): void {
    const file = this.styleFile();
    if (!file) return;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(this.baseline, null, 2), "utf-8");
  }

  private loadFromDisk(): void {
    const file = this.styleFile();
    if (!file || !existsSync(file)) return;
    try {
      this.baseline = JSON.parse(
        readFileSync(file, "utf-8"),
      ) as StyleBaseline;
    } catch {
      // No silent fallback: surface a clear error so the operator can decide.
      throw new Error(
        `StyleBaselineStore: failed to parse ${file}. Move it aside and retry.`,
      );
    }
  }
}
