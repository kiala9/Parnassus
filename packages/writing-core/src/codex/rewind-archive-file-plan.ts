/**
 * Pure + IO planners for rewound-chapter archive file records (P9).
 *
 * Captures chapter trees as BookTransaction **payload writes** under
 * `.swarm/archive/rewound/<decidedAt-fs-safe>/` with layout compatible with
 * FileSystemArchiveStore list/read. Does **not** emit directory tombstones.
 *
 * ## Capture security contract
 * - Static ancestor chain `bookRoot → .swarm → chapters → source` must be
 *   real directories (no symlink component); every file/dir realpath must stay
 *   under the authenticated source realpath root.
 * - File bytes: lstat → open(O_NOFOLLOW) → fstat identity → realpath
 *   containment → read(fd) → post fstat/lstat identity; any drift fail-closed.
 * - Active external replacement of ancestors *during* capture is outside
 *   full descriptor-relative delete guarantees, but path swaps that surface
 *   as symlink / identity / realpath drift **must** be rejected (no external
 *   secret bytes in the plan).
 * - During capture the chapter source tree is assumed writer-exclusive to
 *   this process for the duration of the walk.
 */
import * as nodeFs from "node:fs";
import type { Stats } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { RewoundManifest } from "../archive/archive-store.js";
import {
  assertNoUnpairedSurrogatesInLogicalId,
  CodexIdError,
} from "./codex-id.js";
import type { BookTransactionPrepareFileInput } from "./book-transaction-manifest-store.js";
import {
  assertNoAncestorDescendantPathCollisions,
  normalizeBookRelativeTargetPath,
  portablePathKey,
} from "./book-transaction-manifest-store.js";
import {
  assertStagingRelativePath,
  MAX_PATH_SEGMENT_UTF8_BYTES,
} from "./book-transaction-file-plan.js";

const PAD = 4;
const OPEN_FLAGS =
  nodeFs.constants.O_RDONLY
  | (typeof nodeFs.constants.O_NOFOLLOW === "number"
    ? nodeFs.constants.O_NOFOLLOW
    : 0);

// Bound fs surface so tests can inject lstat→open swap races via spy.
/** @internal test seam for injected lstat→open races */
export const __rewindArchiveFsApiForTests = {
  get api() { return fsApi; },
  setLstat(fn: typeof nodeFs.lstatSync) { fsApi.lstatSync = fn; },
  setOpen(fn: typeof nodeFs.openSync) { fsApi.openSync = fn; },
  reset() {
    fsApi.lstatSync = nodeFs.lstatSync;
    fsApi.openSync = nodeFs.openSync;
    fsApi.fstatSync = nodeFs.fstatSync;
    fsApi.closeSync = nodeFs.closeSync;
    fsApi.readFileSync = nodeFs.readFileSync;
    fsApi.readdirSync = nodeFs.readdirSync;
    fsApi.realpathSync = nodeFs.realpathSync;
  },
};

const fsApi = {
  lstatSync: nodeFs.lstatSync,
  openSync: nodeFs.openSync,
  fstatSync: nodeFs.fstatSync,
  closeSync: nodeFs.closeSync,
  readFileSync: nodeFs.readFileSync,
  readdirSync: nodeFs.readdirSync,
  realpathSync: nodeFs.realpathSync,
};

/** Unforgeable brand — `instanceof` alone is spoofable via prototype Proxy. */
const authenticArchivePlanErrors = new WeakSet<object>();

export class RewindArchiveFilePlanError extends Error {
  readonly code: string;
  override readonly cause?: unknown;

  constructor(code: string, message: string, cause?: unknown) {
    super(message);
    this.name = "RewindArchiveFilePlanError";
    this.code = code;
    if (cause !== undefined) this.cause = cause;
  }
}

/**
 * Only errors created through this module-private factory are trusted across
 * catch boundaries. Freezing prevents a returned authentic error from being
 * mutated and replayed with hostile code/message accessors.
 */
function makeRewindArchiveFilePlanError(
  code: string,
  message: string,
  cause?: unknown,
): RewindArchiveFilePlanError {
  const error = new RewindArchiveFilePlanError(code, message, cause);
  authenticArchivePlanErrors.add(error);
  return Object.freeze(error);
}

/**
 * Membership in the module private WeakSet only.
 * Never trusts bare `instanceof` (prototype-spoofed Proxies rejected).
 */
export function isRewindArchiveFilePlanError(
  value: unknown,
): value is RewindArchiveFilePlanError {
  try {
    if (value === null || (typeof value !== "object" && typeof value !== "function")) {
      return false;
    }
    return authenticArchivePlanErrors.has(value as object);
  } catch {
    return false;
  }
}

function isErrorLike(value: unknown): value is Error {
  try {
    return value instanceof Error;
  } catch {
    return false;
  }
}

/** One ordinary file already captured under a chapter root (pure planner). */
export interface CapturedChapterFile {
  /** POSIX path relative to the chapter directory root (no `\\`, no leading `/`). */
  readonly relativePath: string;
  readonly content: string | Uint8Array;
}

export interface CapturedRewoundChapter {
  readonly chapter: number;
  readonly files: readonly CapturedChapterFile[];
}

export interface PlanRewoundArchiveFileRecordsArgs {
  readonly performedBy: string;
  readonly targetChapter: number;
  /** Canonical ISO-8601 UTC used as archivedAt + bucket name. */
  readonly decidedAt: string;
  readonly dropped: readonly CapturedRewoundChapter[];
  /** When set, `archivePathAbs` is `resolve(bookRoot, archivePathRel)`. */
  readonly bookRoot?: string;
}

export interface CaptureRewoundArchiveFileRecordsArgs {
  readonly bookRoot: string;
  readonly performedBy: string;
  readonly targetChapter: number;
  readonly decidedAt: string;
  readonly dropped: ReadonlyArray<{
    readonly chapter: number;
    readonly sourceDir: string;
  }>;
}

export interface RewoundArchiveFilePlan {
  readonly files: BookTransactionPrepareFileInput[];
  readonly archivePathRel: string;
  readonly archivePathAbs: string | null;
  readonly manifest: RewoundManifest;
}

/**
 * Pure planner: already-captured chapter file bytes → archive prepare inputs.
 * No IO. One-shot snapshots all top-level args (no getter TOCTOU).
 */
export function planRewoundArchiveFileRecords(
  args: PlanRewoundArchiveFileRecordsArgs,
): RewoundArchiveFilePlan {
  try {
    // All top-level arg access is inside try (hostile getters → plan error).
    const {
      performedBy,
      decidedAt,
      targetChapter,
      droppedRaw,
      bookRootRaw,
    } = snapshotPlanTopLevelArgs(args);
    const dropped = snapshotDroppedCaptured(droppedRaw);
    assertAtLeastOneCapturedFile(dropped);

    const fsSafe = isoToFsSafe(decidedAt);
    const archivePathRel = `.swarm/archive/rewound/${fsSafe}`;
    assertStagingRelativePath(archivePathRel);

    const chaptersSorted = [...dropped].sort((a, b) => a.chapter - b.chapter);
    const droppedChapterNumbers = chaptersSorted.map((d) => d.chapter);

    const manifest: RewoundManifest = {
      archive: {
        schemaVersion: 1,
        kind: "rewound",
        archivedAt: decidedAt,
        performedBy,
      },
      rewind: {
        targetChapter,
        droppedChapters: droppedChapterNumbers,
      },
    };

    type Slot = { path: string; content: string | Uint8Array };
    const byExact = new Map<string, Slot>();
    const byPortable = new Map<string, string>();

    const put = (rawPath: string, content: string | Uint8Array): void => {
      const path = assertStagingRelativePath(rawPath);
      if (byExact.has(path)) {
        throw makeRewindArchiveFilePlanError(
          "exact_duplicate",
          `planRewoundArchiveFileRecords: exact duplicate path "${path}"`,
        );
      }
      const pKey = portablePathKey(path);
      const hit = byPortable.get(pKey);
      if (hit !== undefined && hit !== path) {
        throw makeRewindArchiveFilePlanError(
          "portable_collision",
          `planRewoundArchiveFileRecords: portable path collision "${hit}" vs "${path}"`,
        );
      }
      byExact.set(path, { path, content: cloneContent(content) });
      byPortable.set(pKey, path);
    };

    put(
      `${archivePathRel}/manifest.json`,
      JSON.stringify(manifest, null, 2),
    );

    for (const ch of chaptersSorted) {
      if (ch.chapter <= targetChapter) {
        throw makeRewindArchiveFilePlanError(
          "dropped_not_above_target",
          `planRewoundArchiveFileRecords: dropped chapter ${ch.chapter} `
            + `must be > targetChapter ${targetChapter}`,
        );
      }
      const pad = padChapter(ch.chapter);
      const chapterPrefix = `${archivePathRel}/chapters/${pad}`;
      const filesSorted = [...ch.files].sort((a, b) =>
        compareText(a.relativePath, b.relativePath),
      );
      for (const f of filesSorted) {
        const rel = normalizeChapterRelativeFile(f.relativePath);
        put(`${chapterPrefix}/${rel}`, f.content);
      }
    }

    const ordered = [...byExact.values()].sort((a, b) =>
      compareText(a.path, b.path),
    );
    // Fail-closed on ancestor/descendant payload paths before Coordinator.
    try {
      assertNoAncestorDescendantPathCollisions(
        ordered.map((s) => s.path),
        "planRewoundArchive",
      );
    } catch (error) {
      throw wrapCaught(
        "ancestor_descendant_collision",
        "planRewoundArchiveFileRecords: payload path ancestor/descendant collision",
        error,
      );
    }

    const files: BookTransactionPrepareFileInput[] = ordered.map((s) => ({
      path: s.path,
      content: cloneContent(s.content),
    }));

    const bookRoot =
      typeof bookRootRaw === "string" && bookRootRaw.length > 0
        ? resolve(bookRootRaw)
        : null;

    return {
      files,
      archivePathRel,
      archivePathAbs:
        bookRoot !== null
          ? join(bookRoot, ...archivePathRel.split("/"))
          : null,
      manifest: structuredClone(manifest),
    };
  } catch (error) {
    throw rethrowAsPlanError(error, "plan_failed", "planRewoundArchiveFileRecords failed");
  }
}

/**
 * IO capture with ancestor authentication + fd-safe reads.
 */
export function captureRewoundArchiveFileRecords(
  args: CaptureRewoundArchiveFileRecordsArgs,
): RewoundArchiveFilePlan {
  try {
    const {
      bookRootInput,
      performedBy,
      decidedAt,
      targetChapter,
      droppedRaw,
    } = snapshotCaptureTopLevelArgs(args);

    const droppedSnap = snapshotDroppedSourceSpecs(droppedRaw);
    const captured: CapturedRewoundChapter[] = [];

    for (const item of droppedSnap) {
      const auth = authenticateChapterSource(
        bookRootInput,
        item.chapter,
        item.sourceDir,
      );
      const files = captureChapterTree(auth);
      captured.push({ chapter: item.chapter, files });
    }

    return planRewoundArchiveFileRecords({
      performedBy,
      targetChapter,
      decidedAt,
      dropped: captured,
      bookRoot: resolve(bookRootInput),
    });
  } catch (error) {
    throw rethrowAsPlanError(
      error,
      "capture_failed",
      "captureRewoundArchiveFileRecords failed",
    );
  }
}

/** Parity with FileSystemArchiveStore.isoToFsSafe (`:` → `-`). */
export function isoToFsSafe(iso: string): string {
  return iso.replace(/:/g, "-");
}

export function padChapter(chapter: number): string {
  return String(chapter).padStart(PAD, "0");
}

// ── ancestor authentication ────────────────────────────────────────────

interface AuthenticatedSource {
  /** resolve() path (may still contain non-real links in unused ancestors). */
  readonly sourceAbs: string;
  /** realpath of the chapter source root (containment root for the walk). */
  readonly sourceReal: string;
  readonly chaptersReal: string;
}

/**
 * Authenticate bookRoot → .swarm → chapters → sourceDir as real dirs
 * (no symlink components) and realpath-contain source under chapters.
 */
function authenticateChapterSource(
  bookRootInput: string,
  chapter: number,
  sourceDirRaw: string,
): AuthenticatedSource {
  const bookRootAbs = resolve(bookRootInput);
  assertRealDirectoryNoSymlink(bookRootAbs, "bookRoot");

  const swarmAbs = join(bookRootAbs, ".swarm");
  assertRealDirectoryNoSymlink(swarmAbs, ".swarm");

  const chaptersAbs = join(swarmAbs, "chapters");
  assertRealDirectoryNoSymlink(chaptersAbs, ".swarm/chapters");

  const sourceAbs = resolve(sourceDirRaw);
  const allowed = [
    join(chaptersAbs, String(chapter)),
    join(chaptersAbs, padChapter(chapter)),
  ];
  if (!allowed.includes(sourceAbs)) {
    throw makeRewindArchiveFilePlanError(
      "source_dir_mismatch",
      `captureRewoundArchiveFileRecords: sourceDir must be exactly `
        + `bookRoot/.swarm/chapters/${chapter} or `
        + `bookRoot/.swarm/chapters/${padChapter(chapter)}; got ${sourceAbs}`,
    );
  }
  assertRealDirectoryNoSymlink(sourceAbs, "sourceDir");

  let chaptersReal: string;
  let sourceReal: string;
  try {
    chaptersReal = fsApi.realpathSync(chaptersAbs);
    sourceReal = fsApi.realpathSync(sourceAbs);
  } catch (error) {
    throw makeRewindArchiveFilePlanError(
      "realpath_failed",
      "captureRewoundArchiveFileRecords: realpath failed during ancestor auth",
      error,
    );
  }

  if (!isStrictlyInsideOrEqual(sourceReal, chaptersReal)) {
    throw makeRewindArchiveFilePlanError(
      "source_escape",
      `captureRewoundArchiveFileRecords: source realpath escapes chapters: `
        + `${sourceReal} not under ${chaptersReal}`,
    );
  }

  return { sourceAbs, sourceReal, chaptersReal };
}

function assertRealDirectoryNoSymlink(absPath: string, label: string): void {
  let st: Stats;
  try {
    st = fsApi.lstatSync(absPath);
  } catch (error) {
    throw makeRewindArchiveFilePlanError(
      "ancestor_missing",
      `captureRewoundArchiveFileRecords: ${label} missing at ${absPath}`,
      error,
    );
  }
  if (st.isSymbolicLink()) {
    throw makeRewindArchiveFilePlanError(
      "ancestor_symlink",
      `captureRewoundArchiveFileRecords: refusing symlink ${label} at ${absPath}`,
    );
  }
  if (!st.isDirectory()) {
    throw makeRewindArchiveFilePlanError(
      "ancestor_not_directory",
      `captureRewoundArchiveFileRecords: ${label} is not a directory: ${absPath}`,
    );
  }
}

// ── capture walk (fd-safe) ─────────────────────────────────────────────

function captureChapterTree(auth: AuthenticatedSource): CapturedChapterFile[] {
  const rootPre = fsApi.lstatSync(auth.sourceAbs);
  if (rootPre.isSymbolicLink()) {
    throw makeRewindArchiveFilePlanError(
      "source_symlink",
      `captureRewoundArchiveFileRecords: refusing symlink sourceDir ${auth.sourceAbs}`,
    );
  }
  if (!rootPre.isDirectory()) {
    throw makeRewindArchiveFilePlanError(
      "source_not_directory",
      `captureRewoundArchiveFileRecords: sourceDir is not a directory: ${auth.sourceAbs}`,
    );
  }
  assertRealpathInside(auth.sourceAbs, auth.sourceReal, "source root");

  const out: CapturedChapterFile[] = [];
  walkDirSecure(auth.sourceAbs, "", auth, rootPre, out);
  out.sort((a, b) => compareText(a.relativePath, b.relativePath));
  if (out.length === 0) {
    throw makeRewindArchiveFilePlanError(
      "empty_capture",
      "captureRewoundArchiveFileRecords: captured zero regular files",
    );
  }
  return out;
}

function walkDirSecure(
  absDir: string,
  relPosix: string,
  auth: AuthenticatedSource,
  dirPreIdentity: Stats,
  out: CapturedChapterFile[],
): void {
  // Pre identity / realpath for this directory.
  assertSameFileIdentity(dirPreIdentity, fsApi.lstatSync(absDir), absDir);
  assertRealpathInside(
    absDir,
    relPosix.length === 0 ? auth.sourceReal : auth.sourceReal,
    relPosix.length === 0 ? "source root" : relPosix,
  );
  // Stronger: any dir realpath must be under sourceReal
  let dirReal: string;
  try {
    dirReal = fsApi.realpathSync(absDir);
  } catch (error) {
    throw makeRewindArchiveFilePlanError(
      "realpath_failed",
      `captureRewoundArchiveFileRecords: realpath failed at ${absDir}`,
      error,
    );
  }
  if (!isStrictlyInsideOrEqual(dirReal, auth.sourceReal)) {
    throw makeRewindArchiveFilePlanError(
      "path_escape",
      `captureRewoundArchiveFileRecords: directory realpath escapes source: ${dirReal}`,
    );
  }

  let names: string[];
  try {
    names = fsApi.readdirSync(absDir);
  } catch (error) {
    throw makeRewindArchiveFilePlanError(
      "readdir_failed",
      `captureRewoundArchiveFileRecords: readdir failed at ${absDir}`,
      error,
    );
  }

  if (names.length === 0) {
    throw makeRewindArchiveFilePlanError(
      "empty_directory",
      `captureRewoundArchiveFileRecords: empty directory cannot be archived losslessly: `
        + (relPosix.length > 0 ? relPosix : "(chapter root)"),
    );
  }

  names.sort(compareText);

  for (const name of names) {
    if (name.includes("\\")) {
      throw makeRewindArchiveFilePlanError(
        "backslash_in_name",
        `captureRewoundArchiveFileRecords: refusing backslash in directory entry name: ${name}`,
      );
    }
    const childAbs = join(absDir, name);
    const childRel = relPosix.length > 0 ? `${relPosix}/${name}` : name;

    let st: Stats;
    try {
      st = fsApi.lstatSync(childAbs);
    } catch (error) {
      throw makeRewindArchiveFilePlanError(
        "lstat_failed",
        `captureRewoundArchiveFileRecords: lstat failed at ${childAbs}`,
        error,
      );
    }

    if (st.isSymbolicLink()) {
      throw makeRewindArchiveFilePlanError(
        "symlink",
        `captureRewoundArchiveFileRecords: refusing symlink at ${childRel}`,
      );
    }
    if (st.isDirectory()) {
      walkDirSecure(childAbs, childRel, auth, st, out);
      // Post-check parent dir identity after recursive walk (detect mid-walk swap).
      assertSameFileIdentity(dirPreIdentity, fsApi.lstatSync(absDir), absDir);
      continue;
    }
    if (!st.isFile()) {
      throw makeRewindArchiveFilePlanError(
        "non_regular_file",
        `captureRewoundArchiveFileRecords: refusing non-regular file at ${childRel}`,
      );
    }

    normalizeChapterRelativeFile(childRel);
    const bytes = readFileSecure(childAbs, st, auth.sourceReal, childRel);
    out.push({ relativePath: childRel, content: bytes });

    // Parent dir still the same after file read.
    assertSameFileIdentity(dirPreIdentity, fsApi.lstatSync(absDir), absDir);
  }

  // Post directory identity after full readdir processing.
  assertSameFileIdentity(dirPreIdentity, fsApi.lstatSync(absDir), absDir);
}

/**
 * lstat → open(O_NOFOLLOW) → fstat identity → realpath containment →
 * read(fd) → post fstat + post lstat identity.
 */
function readFileSecure(
  absPath: string,
  preLstat: Stats,
  sourceReal: string,
  relLabel: string,
): Uint8Array {
  if (preLstat.isSymbolicLink()) {
    throw makeRewindArchiveFilePlanError(
      "symlink",
      `captureRewoundArchiveFileRecords: refusing symlink at ${relLabel}`,
    );
  }
  if (!preLstat.isFile()) {
    throw makeRewindArchiveFilePlanError(
      "non_regular_file",
      `captureRewoundArchiveFileRecords: refusing non-regular file at ${relLabel}`,
    );
  }

  let fd: number;
  try {
    fd = fsApi.openSync(absPath, OPEN_FLAGS);
  } catch (error) {
    throw makeRewindArchiveFilePlanError(
      "open_failed",
      `captureRewoundArchiveFileRecords: open(O_NOFOLLOW) failed at ${relLabel}`,
      error,
    );
  }

  try {
    const mid = fsApi.fstatSync(fd);
    assertSameFileIdentity(preLstat, mid, absPath);
    if (!mid.isFile() || mid.isSymbolicLink()) {
      throw makeRewindArchiveFilePlanError(
        "identity_drift",
        `captureRewoundArchiveFileRecords: fstat type drift at ${relLabel}`,
      );
    }

    let real: string;
    try {
      real = fsApi.realpathSync(absPath);
    } catch (error) {
      throw makeRewindArchiveFilePlanError(
        "realpath_failed",
        `captureRewoundArchiveFileRecords: realpath failed at ${relLabel}`,
        error,
      );
    }
    if (!isStrictlyInsideOrEqual(real, sourceReal)) {
      throw makeRewindArchiveFilePlanError(
        "path_escape",
        `captureRewoundArchiveFileRecords: file realpath escapes source at ${relLabel}: ${real}`,
      );
    }

    let bytes: Buffer;
    try {
      bytes = fsApi.readFileSync(fd);
    } catch (error) {
      throw makeRewindArchiveFilePlanError(
        "read_failed",
        `captureRewoundArchiveFileRecords: read(fd) failed at ${relLabel}`,
        error,
      );
    }

    const postFd = fsApi.fstatSync(fd);
    assertSameFileIdentity(preLstat, postFd, absPath);

    let postL: Stats;
    try {
      postL = fsApi.lstatSync(absPath);
    } catch (error) {
      throw makeRewindArchiveFilePlanError(
        "lstat_failed",
        `captureRewoundArchiveFileRecords: post-lstat failed at ${relLabel}`,
        error,
      );
    }
    if (postL.isSymbolicLink()) {
      throw makeRewindArchiveFilePlanError(
        "identity_drift",
        `captureRewoundArchiveFileRecords: path became symlink after read at ${relLabel}`,
      );
    }
    assertSameFileIdentity(preLstat, postL, absPath);

    return new Uint8Array(bytes);
  } finally {
    try {
      fsApi.closeSync(fd);
    } catch {
      /* ignore close errors */
    }
  }
}

function assertSameFileIdentity(a: Stats, b: Stats, label: string): void {
  // Prefer dev+ino when available (POSIX). On platforms where ino is 0 for
  // all files, fall back to size + mtimeMs + mode + nlink.
  const inoUsable = a.ino !== 0 || b.ino !== 0;
  if (inoUsable) {
    if (a.dev !== b.dev || a.ino !== b.ino) {
      throw makeRewindArchiveFilePlanError(
        "identity_drift",
        `captureRewoundArchiveFileRecords: file identity drift (dev/ino) at ${label}`,
      );
    }
  } else if (
    a.size !== b.size
    || a.mtimeMs !== b.mtimeMs
    || a.mode !== b.mode
    || a.nlink !== b.nlink
  ) {
    throw makeRewindArchiveFilePlanError(
      "identity_drift",
      `captureRewoundArchiveFileRecords: file identity drift (size/mtime/mode) at ${label}`,
    );
  }
  if (a.isFile() !== b.isFile() || a.isDirectory() !== b.isDirectory()) {
    throw makeRewindArchiveFilePlanError(
      "identity_drift",
      `captureRewoundArchiveFileRecords: file type drift at ${label}`,
    );
  }
}

function assertRealpathInside(
  absPath: string,
  expectedRootReal: string,
  label: string,
): void {
  let real: string;
  try {
    real = fsApi.realpathSync(absPath);
  } catch (error) {
    throw makeRewindArchiveFilePlanError(
      "realpath_failed",
      `captureRewoundArchiveFileRecords: realpath failed at ${label}`,
      error,
    );
  }
  if (!isStrictlyInsideOrEqual(real, expectedRootReal)) {
    throw makeRewindArchiveFilePlanError(
      "path_escape",
      `captureRewoundArchiveFileRecords: realpath escapes at ${label}: ${real}`,
    );
  }
}

function isStrictlyInsideOrEqual(childReal: string, parentReal: string): boolean {
  if (childReal === parentReal) return true;
  const prefix = parentReal.endsWith(sep) ? parentReal : parentReal + sep;
  return childReal.startsWith(prefix);
}

// ── pure snapshots / validation ────────────────────────────────────────

function snapshotDroppedSourceSpecs(
  dropped: ReadonlyArray<{ readonly chapter: number; readonly sourceDir: string }>,
): Array<{ chapter: number; sourceDir: string }> {
  const length = readSafeArrayLength(dropped, "dropped");
  const seen = new Set<number>();
  const out: Array<{ chapter: number; sourceDir: string }> = [];
  for (let i = 0; i < length; i++) {
    let item: { readonly chapter: number; readonly sourceDir: string };
    try {
      item = dropped[i]!;
    } catch (error) {
      throw wrapCaught(
        "invalid_dropped",
        `dropped[${i}] access failed`,
        error,
      );
    }
    if (item == null || typeof item !== "object") {
      throw makeRewindArchiveFilePlanError(
        "invalid_dropped",
        `dropped[${i}] is not an object`,
      );
    }
    let chapter: unknown;
    let sourceDir: unknown;
    try {
      chapter = item.chapter;
      sourceDir = item.sourceDir;
    } catch (error) {
      throw wrapCaught(
        "invalid_dropped",
        `dropped[${i}] field access failed`,
        error,
      );
    }
    const ch = assertPositiveChapter(chapter, `dropped[${i}].chapter`);
    if (seen.has(ch)) {
      throw makeRewindArchiveFilePlanError(
        "duplicate_chapter",
        `captureRewoundArchiveFileRecords: duplicate chapter ${ch}`,
      );
    }
    seen.add(ch);
    if (typeof sourceDir !== "string" || sourceDir.length === 0) {
      throw makeRewindArchiveFilePlanError(
        "invalid_source_dir",
        `dropped[${i}].sourceDir must be a non-empty string`,
      );
    }
    out.push({ chapter: ch, sourceDir });
  }
  return out;
}

function snapshotDroppedCaptured(
  dropped: readonly CapturedRewoundChapter[],
): CapturedRewoundChapter[] {
  const length = readSafeArrayLength(dropped, "dropped");
  const seen = new Set<number>();
  const out: CapturedRewoundChapter[] = [];
  for (let i = 0; i < length; i++) {
    let item: CapturedRewoundChapter;
    try {
      item = dropped[i]!;
    } catch (error) {
      throw wrapCaught(
        "invalid_dropped",
        `dropped[${i}] access failed`,
        error,
      );
    }
    if (item == null || typeof item !== "object") {
      throw makeRewindArchiveFilePlanError(
        "invalid_dropped",
        `planRewoundArchiveFileRecords: dropped[${i}] is not an object`,
      );
    }
    let chapterRaw: unknown;
    let filesRaw: unknown;
    try {
      chapterRaw = item.chapter;
      filesRaw = item.files;
    } catch (error) {
      throw wrapCaught(
        "invalid_dropped",
        `dropped[${i}] field access failed`,
        error,
      );
    }
    const chapter = assertPositiveChapter(
      chapterRaw,
      `dropped[${i}].chapter`,
    );
    if (seen.has(chapter)) {
      throw makeRewindArchiveFilePlanError(
        "duplicate_chapter",
        `planRewoundArchiveFileRecords: duplicate chapter ${chapter}`,
      );
    }
    seen.add(chapter);

    if (filesRaw == null || typeof filesRaw !== "object") {
      throw makeRewindArchiveFilePlanError(
        "invalid_dropped",
        `planRewoundArchiveFileRecords: dropped[${i}].files must be array-like`,
      );
    }
    const fl = readSafeArrayLength(
      filesRaw as { length: unknown },
      `dropped[${i}].files`,
    );
    if (fl < 1) {
      throw makeRewindArchiveFilePlanError(
        "empty_chapter_files",
        `planRewoundArchiveFileRecords: dropped[${i}].files must contain at least one regular file`,
      );
    }
    const files: CapturedChapterFile[] = [];
    for (let j = 0; j < fl; j++) {
      let f: CapturedChapterFile;
      try {
        f = (filesRaw as readonly CapturedChapterFile[])[j]!;
      } catch (error) {
        throw wrapCaught(
          "invalid_file",
          `dropped[${i}].files[${j}] access failed`,
          error,
        );
      }
      if (f == null || typeof f !== "object") {
        throw makeRewindArchiveFilePlanError(
          "invalid_file",
          `planRewoundArchiveFileRecords: dropped[${i}].files[${j}] not object`,
        );
      }
      let relativePath: unknown;
      let content: unknown;
      try {
        relativePath = f.relativePath;
        content = f.content;
      } catch (error) {
        throw wrapCaught(
          "invalid_file",
          `dropped[${i}].files[${j}] field access failed`,
          error,
        );
      }
      if (typeof relativePath !== "string") {
        throw makeRewindArchiveFilePlanError(
          "invalid_relative_path",
          `dropped[${i}].files[${j}].relativePath must be a string`,
        );
      }
      // Validate early (backslash, surrogates, segments).
      normalizeChapterRelativeFile(relativePath);
      if (typeof content !== "string" && !(content instanceof Uint8Array)) {
        throw makeRewindArchiveFilePlanError(
          "invalid_content",
          `dropped[${i}].files[${j}].content must be string or Uint8Array`,
        );
      }
      files.push({
        relativePath,
        content: cloneContent(content),
      });
    }
    out.push({ chapter, files });
  }
  return out;
}

function assertAtLeastOneCapturedFile(
  dropped: readonly CapturedRewoundChapter[],
): void {
  if (dropped.length < 1) {
    throw makeRewindArchiveFilePlanError(
      "empty_archive",
      "planRewoundArchiveFileRecords: dropped must contain at least one chapter with files",
    );
  }
  let total = 0;
  for (const d of dropped) total += d.files.length;
  if (total < 1) {
    throw makeRewindArchiveFilePlanError(
      "empty_archive",
      "planRewoundArchiveFileRecords: archive requires at least one regular file",
    );
  }
}

function readSafeArrayLength(
  value: { readonly length?: unknown },
  field: string,
): number {
  let length: unknown;
  try {
    length = value.length;
  } catch (error) {
    throw wrapCaught(
      "invalid_array",
      `${field}.length access failed`,
      error,
    );
  }
  if (
    typeof length !== "number"
    || !Number.isSafeInteger(length)
    || length < 0
  ) {
    throw makeRewindArchiveFilePlanError(
      "invalid_array",
      `${field}.length must be a non-negative safe integer (got ${safeErrorDetail(length)})`,
    );
  }
  return length;
}

// ── relativePath rules ─────────────────────────────────────────────────

function normalizeChapterRelativeFile(raw: string): string {
  if (typeof raw !== "string" || raw.length === 0) {
    throw makeRewindArchiveFilePlanError(
      "invalid_relative_path",
      "chapter file relativePath must be non-empty",
    );
  }
  // Literal backslash is never a separator here — reject (do not remap to `/`).
  if (raw.includes("\\")) {
    throw makeRewindArchiveFilePlanError(
      "backslash_in_path",
      `chapter file relativePath must not contain backslash: ${raw}`,
    );
  }
  if (isAbsolute(raw) || raw.startsWith("/") || /^[A-Za-z]:[\\/]/.test(raw)) {
    throw makeRewindArchiveFilePlanError(
      "invalid_relative_path",
      `chapter file relativePath must be relative (got ${raw})`,
    );
  }
  try {
    assertNoUnpairedSurrogatesInLogicalId(raw, "relativePath");
  } catch (error) {
    if (error instanceof CodexIdError) {
      throw makeRewindArchiveFilePlanError(
        error.code,
        `chapter file relativePath: ${error.message}`,
        error,
      );
    }
    throw wrapCaught(
      "malformed_unicode",
      "chapter file relativePath surrogate check failed",
      error,
    );
  }

  const posix = raw.replace(/^\.\//, "");
  if (posix.length === 0 || posix.includes("\0")) {
    throw makeRewindArchiveFilePlanError(
      "invalid_relative_path",
      `chapter file relativePath invalid: ${raw}`,
    );
  }
  try {
    const normalized = normalizeBookRelativeTargetPath(
      `.swarm/chapters/0000/${posix}`,
    );
    const prefix = ".swarm/chapters/0000/";
    if (!normalized.startsWith(prefix)) {
      throw makeRewindArchiveFilePlanError(
        "invalid_relative_path",
        `chapter file relativePath escaped: ${raw}`,
      );
    }
    const rest = normalized.slice(prefix.length);
    if (rest.length === 0) {
      throw makeRewindArchiveFilePlanError(
        "invalid_relative_path",
        `chapter file relativePath empty after normalize: ${raw}`,
      );
    }
    for (const seg of rest.split("/")) {
      if (Buffer.byteLength(seg, "utf8") > MAX_PATH_SEGMENT_UTF8_BYTES) {
        throw makeRewindArchiveFilePlanError(
          "path_segment_too_long",
          `path segment exceeds ${MAX_PATH_SEGMENT_UTF8_BYTES} UTF-8 bytes`,
        );
      }
    }
    return rest;
  } catch (error) {
    if (isRewindArchiveFilePlanError(error)) throw error;
    throw wrapCaught(
      "invalid_relative_path",
      `chapter file relativePath rejected: ${raw}`,
      error,
    );
  }
}

// ── primitives ─────────────────────────────────────────────────────────

/**
 * Archive list({since}) is lexical — decidedAt must be exact
 * `new Date(ms).toISOString()` form (always `.sssZ`, three fractional digits).
 */
function assertCanonicalDecidedAt(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw makeRewindArchiveFilePlanError(
      "invalid_decidedAt",
      "decidedAt must be a non-empty ISO-8601 UTC timestamp",
    );
  }
  if (value.trim() !== value) {
    throw makeRewindArchiveFilePlanError(
      "invalid_decidedAt",
      "decidedAt must not have leading/trailing whitespace",
    );
  }
  // Exact canonical form only (no 0/1/2 fractional digits).
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    throw makeRewindArchiveFilePlanError(
      "invalid_decidedAt",
      `decidedAt must be exact canonical .sssZ (new Date(ms).toISOString()): ${value}`,
    );
  }
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw makeRewindArchiveFilePlanError(
      "invalid_decidedAt",
      `decidedAt failed Date.parse: ${value}`,
    );
  }
  const canonical = new Date(ms).toISOString();
  if (canonical !== value) {
    throw makeRewindArchiveFilePlanError(
      "invalid_decidedAt",
      `decidedAt is not a real calendar instant (got ${value}, normalizes to ${canonical})`,
    );
  }
  return value;
}

function snapshotPlanTopLevelArgs(args: PlanRewoundArchiveFileRecordsArgs): {
  performedBy: string;
  decidedAt: string;
  targetChapter: number;
  droppedRaw: readonly CapturedRewoundChapter[];
  bookRootRaw: string | undefined;
} {
  try {
    const performedByRaw = args.performedBy;
    const decidedAtRaw = args.decidedAt;
    const targetChapterRaw = args.targetChapter;
    const droppedRaw = args.dropped;
    const bookRootRaw = args.bookRoot;
    return {
      performedBy: assertNonEmptyString(performedByRaw, "performedBy"),
      decidedAt: assertCanonicalDecidedAt(decidedAtRaw),
      targetChapter: assertNonNegativeChapter(targetChapterRaw, "targetChapter"),
      droppedRaw,
      bookRootRaw:
        typeof bookRootRaw === "string" ? bookRootRaw : undefined,
    };
  } catch (error) {
    throw rethrowAsPlanError(
      error,
      "invalid_args",
      "planRewoundArchiveFileRecords: top-level args snapshot failed",
    );
  }
}

function snapshotCaptureTopLevelArgs(
  args: CaptureRewoundArchiveFileRecordsArgs,
): {
  bookRootInput: string;
  performedBy: string;
  decidedAt: string;
  targetChapter: number;
  droppedRaw: CaptureRewoundArchiveFileRecordsArgs["dropped"];
} {
  try {
    const bookRootRaw = args.bookRoot;
    const performedByRaw = args.performedBy;
    const decidedAtRaw = args.decidedAt;
    const targetChapterRaw = args.targetChapter;
    const droppedRaw = args.dropped;
    return {
      bookRootInput: assertNonEmptyString(bookRootRaw, "bookRoot"),
      performedBy: assertNonEmptyString(performedByRaw, "performedBy"),
      decidedAt: assertCanonicalDecidedAt(decidedAtRaw),
      targetChapter: assertNonNegativeChapter(targetChapterRaw, "targetChapter"),
      droppedRaw,
    };
  } catch (error) {
    throw rethrowAsPlanError(
      error,
      "invalid_args",
      "captureRewoundArchiveFileRecords: top-level args snapshot failed",
    );
  }
}

function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw makeRewindArchiveFilePlanError(
      `invalid_${field}`,
      `${field} must be a non-empty string`,
    );
  }
  return value;
}

function assertNonNegativeChapter(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw makeRewindArchiveFilePlanError(
      "invalid_chapter",
      `${field} must be a non-negative safe integer`,
    );
  }
  return value;
}

function assertPositiveChapter(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw makeRewindArchiveFilePlanError(
      "invalid_chapter",
      `${field} must be a positive safe integer`,
    );
  }
  return value;
}

function cloneContent(content: string | Uint8Array): string | Uint8Array {
  if (typeof content === "string") return content;
  if (content instanceof Uint8Array) return new Uint8Array(content);
  throw makeRewindArchiveFilePlanError(
    "invalid_content",
    "content must be string or Uint8Array",
  );
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function rethrowAsPlanError(
  error: unknown,
  code: string,
  prefix: string,
): RewindArchiveFilePlanError {
  // Only trust branded instances; spoofed instanceof lookalikes are rebuilt.
  if (isRewindArchiveFilePlanError(error)) return error;
  return wrapCaught(code, prefix, error);
}

function wrapCaught(
  code: string,
  prefix: string,
  error: unknown,
): RewindArchiveFilePlanError {
  if (isRewindArchiveFilePlanError(error)) return error;
  const detail = safeErrorDetail(error);
  // Never adopt `code` from untrusted lookalikes (prototype-spoofed Proxies
  // can advertise arbitrary strings via a hostile getter). Only branded
  // instances may short-circuit above; rebuild always uses the boundary code.
  return makeRewindArchiveFilePlanError(
    code,
    `${prefix}: ${detail}`,
    error,
  );
}

/** Never rethrow while formatting (hostile toString / getters / proxies). */
function safeErrorDetail(error: unknown): string {
  try {
    if (isErrorLike(error)) {
      try {
        const msg = error.message;
        return typeof msg === "string" ? msg : "Error";
      } catch {
        return "Error";
      }
    }
    if (typeof error === "string") return error;
    if (
      typeof error === "number"
      || typeof error === "boolean"
      || typeof error === "bigint"
    ) {
      return String(error);
    }
    if (error === null) return "null";
    if (error === undefined) return "undefined";
    if (typeof error === "symbol") {
      try {
        return error.toString();
      } catch {
        return "symbol";
      }
    }
    return Object.prototype.toString.call(error);
  } catch {
    return "[unprintable error]";
  }
}
