/**
 * Filesystem transaction manifest kernel (P9).
 *
 * Layout:
 *   <bookRoot>/.swarm/transactions/<txId>/manifest.json
 *   <bookRoot>/.swarm/transactions/<txId>/staged/<relative-target-path>
 *
 * Owns only durable file apply/recover for checksummed payloads and
 * tombstones. Does not touch CodexStore / ProposalStore / Pipeline memory.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
  type Dirent,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  BookTransactionManifestSchema,
  CodexMutationIntentSchema,
  type BookTransactionFileRecord,
  type BookTransactionManifest,
  type CodexMutationIntent,
} from "@muses/writing-contracts";

// ── public types ───────────────────────────────────────────────────────

export type BookTransactionFaultPhase =
  | "after_prepared"
  | "after_committing"
  | "before_target"
  | "after_target"
  | "after_committed";

export interface BookTransactionFaultContext {
  readonly phase: BookTransactionFaultPhase;
  readonly txId: string;
  readonly path?: string;
  readonly index?: number;
  readonly manifestPath: string;
}

export type BookTransactionFaultHook = (
  ctx: BookTransactionFaultContext,
) => void;

export type BookTransactionTombstoneKind = "file" | "directory";

export type BookTransactionPrepareFileInput =
  | {
      readonly path: string;
      readonly content: string | Uint8Array;
      readonly tombstone?: false;
    }
  | {
      readonly path: string;
      readonly tombstone: true;
      /** Default/omit = file. directory only for exact `.swarm/chapters/<digits>`. */
      readonly tombstoneKind?: BookTransactionTombstoneKind;
    };

export interface BookTransactionPrepareInput {
  readonly id: string;
  readonly bookId: string;
  readonly intents?: readonly unknown[];
  readonly createdAt?: string;
  readonly files: readonly BookTransactionPrepareFileInput[];
}

export interface BookTransactionRecoverResult {
  readonly recovered: readonly string[];
  readonly failed: readonly {
    readonly txId: string;
    readonly error: string;
  }[];
}

/**
 * Durability / fsync observation seam (tests assert ordering).
 * Production uses real fsync; inject to record or fault-inject.
 */
export type BookTransactionDurabilityEvent =
  | {
      readonly op: "fsync_file";
      readonly path: string;
      readonly tag: string;
    }
  | {
      readonly op: "fsync_dir";
      readonly path: string;
      readonly tag: string;
    }
  | {
      readonly op: "rename";
      readonly from: string;
      readonly to: string;
      readonly tag: string;
    }
  | {
      readonly op: "unlink";
      readonly path: string;
      readonly tag: string;
    }
  | {
      readonly op: "rmdir";
      readonly path: string;
      readonly tag: string;
    };

export type BookTransactionDurabilityHook = (
  event: BookTransactionDurabilityEvent,
) => void;

export interface BookTransactionManifestStoreOptions {
  readonly bookRoot: string;
  /** Bind this store to one book identity; omitted preserves legacy behavior. */
  readonly expectedBookId?: string;
  readonly now?: () => string;
  /** Injectable fault hooks at each durable boundary (tests / crash sim). */
  readonly onFault?: BookTransactionFaultHook;
  /**
   * Optional durability observer / injector. Called around real fsync/rename.
   * When provided, real fsync still runs unless `skipNativeFsync` is true.
   */
  readonly onDurability?: BookTransactionDurabilityHook;
  /** Test-only: skip native fsync (still emit onDurability events). */
  readonly skipNativeFsync?: boolean;
}

// ── helpers ────────────────────────────────────────────────────────────

function sha256Hex(bytes: Uint8Array | string): string {
  const h = createHash("sha256");
  h.update(typeof bytes === "string" ? Buffer.from(bytes, "utf8") : Buffer.from(bytes));
  return h.digest("hex");
}

const INTERNAL_TRANSACTION_PREFIX = ".tmp-";
const PREPARE_TEMP_DIR_PREFIX = ".tmp-prepare-";
const PREPARE_TEMP_DIR_RE =
  /^\.tmp-prepare-([\s\S]+)-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function assertSafeTxId(txId: string): void {
  if (
    typeof txId !== "string"
    || txId.length === 0
    || txId.includes("/")
    || txId.includes("\\")
    || txId.includes("..")
    || txId.includes(":")
    || txId.includes("\0")
    || txId.toLowerCase().startsWith(INTERNAL_TRANSACTION_PREFIX)
  ) {
    throw new Error(`BookTransactionManifestStore: unsafe txId "${txId}"`);
  }
}

/**
 * Recognize only the exact internal prepare-temp shape emitted by prepare().
 * Public transaction IDs cannot share the `.tmp-` namespace.
 */
function prepareTempSourceTxId(dirName: string): string | null {
  const match = PREPARE_TEMP_DIR_RE.exec(dirName);
  const txId = match?.[1];
  if (txId === undefined) return null;
  try {
    assertSafeTxId(txId);
    return txId;
  } catch {
    return null;
  }
}

/**
 * Portable collision key: Unicode NFC + dependency-free case-fold approximation.
 *
 * Fold: NFC → toUpperCase → toLowerCase → map ß→ss → NFC.
 * Catches ASCII case, Greek final-sigma (σ/ς), and German sharp-s forms:
 * ß, SS, and capital sharp S ẞ (which upper/lower alone leaves as ß while
 * SS becomes ss). Not a full Unicode CaseFold, but closes the known gap.
 */
export function portablePathKey(relativePath: string): string {
  return relativePath
    .normalize("NFC")
    .toUpperCase()
    .toLowerCase()
    // Capital sharp S ẞ → upper/lower yields ß; SS → ss. Force both to ss.
    .replaceAll("\u00df", "ss")
    .normalize("NFC");
}

/** True when a path segment is illegal on Windows / ADS / control chars. */
function assertLegalPathSegment(seg: string, raw: string): void {
  if (seg.length === 0) {
    throw new Error(
      `BookTransactionManifestStore: target path has empty segment: ${raw}`,
    );
  }
  if (seg === "." || seg === "..") {
    throw new Error(
      `BookTransactionManifestStore: target path must not contain traversal: ${raw}`,
    );
  }
  // Colon → Windows drive / ADS stream (file:stream). Control chars banned.
  if (/[:\x00-\x1f]/.test(seg)) {
    throw new Error(
      `BookTransactionManifestStore: target path segment has illegal character (colon/control): ${raw}`,
    );
  }
  // Trailing dot or space is stripped/ambiguous on Windows.
  if (/[.\s]$/.test(seg)) {
    throw new Error(
      `BookTransactionManifestStore: target path segment must not end with dot or space: ${raw}`,
    );
  }
}

/**
 * Normalize + validate a book-root-relative target path.
 * Rejects absolute, traversal, empty/illegal segments, duplicates (caller),
 * and targets inside `.swarm/transactions/`.
 * Chinese and other non-ASCII path segments remain allowed.
 */
export function normalizeBookRelativeTargetPath(raw: string): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.trim().length === 0) {
    throw new Error("BookTransactionManifestStore: target path must be non-empty");
  }
  // Do not trim trailing spaces from the whole path — trailing space/dot on
  // segments is illegal and must fail closed (Windows strips/ambiguates them).
  if (isAbsolute(raw) || /^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith("/")) {
    throw new Error(
      `BookTransactionManifestStore: target path must be book-root-relative (got absolute): ${raw}`,
    );
  }
  // Normalize separators then drop a single leading ./
  const posix = raw.replace(/\\/g, "/");
  const cleaned = posix.replace(/^\.\//, "");
  if (cleaned.length === 0 || cleaned.trim().length === 0) {
    throw new Error("BookTransactionManifestStore: target path must be non-empty");
  }
  // Reject ADS / alternate stream syntax at path level (name:stream).
  if (cleaned.includes(":")) {
    throw new Error(
      `BookTransactionManifestStore: target path must not contain colon (ADS/drive): ${raw}`,
    );
  }
  const segments = cleaned.split("/");
  for (const seg of segments) {
    assertLegalPathSegment(seg, raw);
  }
  const relativePath = segments.join("/");
  const lower = relativePath.toLowerCase();
  if (
    lower === ".swarm/transactions"
    || lower.startsWith(".swarm/transactions/")
  ) {
    throw new Error(
      `BookTransactionManifestStore: target path must not be transaction-internal: ${raw}`,
    );
  }
  return relativePath;
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object"
    && error !== null
    && "code" in error
    && (error as { code: unknown }).code === "ENOENT"
  );
}

/**
 * Walk bookRoot → target; refuse if the leaf or any *existing* ancestor is a
 * symlink (prevents write-through / treating external symlink content as done).
 */
export function assertNoSymlinkAlongTarget(
  bookRoot: string,
  relativePath: string,
): void {
  const segments = relativePath.split("/").filter((s) => s.length > 0);
  let cur = bookRoot;
  for (let i = 0; i < segments.length; i++) {
    cur = join(cur, segments[i]!);
    let st;
    try {
      st = lstatSync(cur);
    } catch (error) {
      if (isEnoent(error)) {
        // Remaining path does not exist — nothing left to inspect.
        return;
      }
      throw error;
    }
    if (st.isSymbolicLink()) {
      const hit = segments.slice(0, i + 1).join("/");
      throw new Error(
        `BookTransactionManifestStore: refusing symlink along target path at "${hit}" `
          + `(target or parent must not be a symlink)`,
      );
    }
  }
}

/**
 * Fail-closed portable duplicate check (NFC + case-fold).
 * `paths` are already normalizeBookRelativeTargetPath outputs.
 */
export function assertNoPortablePathCollisions(
  paths: readonly string[],
  context: string,
): void {
  const seen = new Map<string, string>();
  for (const p of paths) {
    const key = portablePathKey(p);
    const prior = seen.get(key);
    if (prior !== undefined && prior !== p) {
      throw new Error(
        `BookTransactionManifestStore.${context}: portable path collision `
          + `"${prior}" vs "${p}" (NFC+case-fold)`,
      );
    }
    if (prior === undefined) {
      seen.set(key, p);
    }
  }
}

/**
 * Fail-closed when one target path is a strict portable ancestor of another
 * (NFC + case-fold + ß via portablePathKey segment prefix).
 * Covers `A` vs `a/child` and `café` vs `cafe\u0301/child`.
 */
export function assertNoAncestorDescendantPathCollisions(
  paths: readonly string[],
  context: string,
): void {
  const items = paths.map((path) => ({
    path,
    segs: portablePathKey(path).split("/").filter((s) => s.length > 0),
  }));
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]!;
      const b = items[j]!;
      if (
        isStrictSegmentPrefix(a.segs, b.segs)
        || isStrictSegmentPrefix(b.segs, a.segs)
      ) {
        throw new Error(
          `BookTransactionManifestStore.${context}: ancestor/descendant path collision `
            + `"${a.path}" vs "${b.path}" (portable)`,
        );
      }
    }
  }
}

function isStrictSegmentPrefix(
  prefix: readonly string[],
  full: readonly string[],
): boolean {
  if (prefix.length === 0 || prefix.length >= full.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] !== full[i]) return false;
  }
  return true;
}

/** Exact chapter directory tombstone path (parity with contracts). */
export const CHAPTER_DIR_TOMBSTONE_RE = /^\.swarm\/chapters\/[0-9]+$/;

export function assertChapterDirectoryTombstonePath(rel: string): void {
  if (!CHAPTER_DIR_TOMBSTONE_RE.test(rel)) {
    throw new Error(
      `BookTransactionManifestStore: directory tombstone path must be exactly `
        + `.swarm/chapters/<digits> (got "${rel}")`,
    );
  }
}

function toBuffer(content: string | Uint8Array): Buffer {
  return typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
}

/**
 * Windows does not support fsync on directories the same way POSIX does.
 * Only swallow *that* platform limitation; other errors still throw.
 */
export function isWindowsDirectoryFsyncUnsupported(error: unknown): boolean {
  if (process.platform !== "win32") return false;
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  const code = (error as { code: unknown }).code;
  return (
    code === "EINVAL"
    || code === "ENOTSUP"
    || code === "EPERM"
    || code === "EBADF"
    || code === "EISDIR"
  );
}

// ── store ──────────────────────────────────────────────────────────────

export class BookTransactionManifestStore {
  private readonly bookRoot: string;
  private readonly expectedBookId: string | undefined;
  private readonly now: () => string;
  private readonly onFault: BookTransactionFaultHook | undefined;
  private readonly onDurability: BookTransactionDurabilityHook | undefined;
  private readonly skipNativeFsync: boolean;

  constructor(options: BookTransactionManifestStoreOptions) {
    if (
      options.expectedBookId !== undefined
      && (
        typeof options.expectedBookId !== "string"
        || options.expectedBookId.trim().length === 0
      )
    ) {
      throw new Error(
        "BookTransactionManifestStore: expectedBookId must be a non-empty string when provided",
      );
    }
    this.bookRoot = resolve(options.bookRoot);
    this.expectedBookId = options.expectedBookId;
    this.now = options.now ?? (() => new Date().toISOString());
    this.onFault = options.onFault;
    this.onDurability = options.onDurability;
    this.skipNativeFsync = options.skipNativeFsync === true;
  }

  // ── durability primitives ────────────────────────────────────────────

  private emitDurability(event: BookTransactionDurabilityEvent): void {
    if (this.onDurability) {
      this.onDurability(event);
    }
  }

  private fsyncOpenPath(absPath: string, tag: string): void {
    this.emitDurability({ op: "fsync_file", path: absPath, tag });
    if (this.skipNativeFsync) return;
    // Windows: fsync maps to FlushFileBuffers, which requires a handle opened
    // with WRITE (GENERIC_WRITE) access. A read-only ("r") handle makes
    // fsyncSync throw EPERM, so flushing a just-written transaction/manifest
    // file (e.g. package.json) fails and book-open aborts. "r+" is read-write
    // and flushes cleanly; POSIX fsync accepts it identically. (Directory
    // fsync below keeps "r": dirs cannot be opened "r+", and its own
    // Windows-unsupported path already tolerates the platform difference.)
    const fd = openSync(absPath, "r+");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }

  private fsyncDirectory(dirPath: string, tag: string): void {
    this.emitDurability({ op: "fsync_dir", path: dirPath, tag });
    if (this.skipNativeFsync) return;
    let fd: number | undefined;
    try {
      fd = openSync(dirPath, "r");
      fsyncSync(fd);
    } catch (error) {
      if (isWindowsDirectoryFsyncUnsupported(error)) {
        return;
      }
      throw error;
    } finally {
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch {
          // ignore close after fsync failure
        }
      }
    }
  }

  /**
   * Create absDir and all missing ancestors with per-level durability:
   * from the nearest existing ancestor, mkdir one level at a time, fsync the
   * parent after each create, then fsync the new directory itself.
   * Ensures nested staged trees / new target ancestors survive power loss
   * before a later committed manifest.
   */
  private durableMkdirRecursive(absDir: string, tag: string): void {
    const target = resolve(absDir);
    if (existsSync(target)) {
      // Ensure it is a directory; lstat avoids following a symlink escape.
      const st = lstatSync(target);
      if (st.isSymbolicLink()) {
        throw new Error(
          `BookTransactionManifestStore: refusing symlink directory ${target}`,
        );
      }
      if (!st.isDirectory()) {
        throw new Error(
          `BookTransactionManifestStore: path exists and is not a directory: ${target}`,
        );
      }
      return;
    }

    const missing: string[] = [];
    let cur = target;
    for (;;) {
      missing.unshift(cur);
      const parent = dirname(cur);
      if (parent === cur) {
        break;
      }
      if (existsSync(parent)) {
        // Parent exists — refuse symlink parents (containment).
        const st = lstatSync(parent);
        if (st.isSymbolicLink()) {
          throw new Error(
            `BookTransactionManifestStore: refusing symlink ancestor ${parent}`,
          );
        }
        break;
      }
      cur = parent;
    }

    for (const dir of missing) {
      mkdirSync(dir);
      // Durable dirent in parent first, then the new directory node itself.
      this.fsyncDirectory(dirname(dir), `${tag}:mkdir_parent`);
      this.fsyncDirectory(dir, `${tag}:mkdir_new`);
    }
  }

  /**
   * Write bytes, fsync file, fsync parent dir (staged payload durability).
   */
  private durableWriteFile(
    absPath: string,
    content: string | Uint8Array,
    tag: string,
  ): void {
    this.durableMkdirRecursive(dirname(absPath), `${tag}:ancestors`);
    if (typeof content === "string") {
      writeFileSync(absPath, content, "utf8");
    } else {
      writeFileSync(absPath, content);
    }
    this.fsyncOpenPath(absPath, tag);
    this.fsyncDirectory(dirname(absPath), `${tag}:parent`);
  }

  /**
   * Atomic replace: write temp → fsync temp → rename → fsync parent dir.
   */
  private durableAtomicWrite(
    absPath: string,
    content: string | Uint8Array,
    tag: string,
  ): void {
    this.durableMkdirRecursive(dirname(absPath), `${tag}:ancestors`);
    const temp = join(
      dirname(absPath),
      `.tmp-${randomUUID()}-${process.pid}`,
    );
    try {
      if (typeof content === "string") {
        writeFileSync(temp, content, "utf8");
      } else {
        writeFileSync(temp, content);
      }
      this.fsyncOpenPath(temp, `${tag}:tmp`);
      renameSync(temp, absPath);
      this.emitDurability({
        op: "rename",
        from: temp,
        to: absPath,
        tag,
      });
      this.fsyncDirectory(dirname(absPath), `${tag}:parent`);
    } catch (error) {
      try {
        rmSync(temp, { force: true });
      } catch {
        // best-effort cleanup
      }
      throw error;
    }
  }

  private durableAtomicWriteJson(
    absPath: string,
    value: unknown,
    tag: string,
  ): void {
    this.durableAtomicWrite(
      absPath,
      `${JSON.stringify(value, null, 2)}\n`,
      tag,
    );
  }

  private durableUnlink(absPath: string, tag: string): void {
    unlinkSync(absPath);
    this.emitDurability({ op: "unlink", path: absPath, tag });
    this.fsyncDirectory(dirname(absPath), `${tag}:parent`);
  }

  private durableRmdir(absPath: string, tag: string): void {
    rmdirSync(absPath);
    this.emitDurability({ op: "rmdir", path: absPath, tag });
    this.fsyncDirectory(dirname(absPath), `${tag}:parent`);
  }

  /**
   * Deterministic quarantine path: **direct child of txDir**
   * (`.quarantine-<sha256(rel)>`). No intermediate `quarantine/` ancestor
   * that could be swapped for a symlink.
   *
   * ## Threat / exclusivity contract (directory tombstone + purge)
   *
   * Node 20 has **no portable descriptor-relative recursive delete** API.
   * After `rename` into `txDir/.quarantine-<sha>`, purge uses
   * `rmSync(path, { recursive, force })`, which re-resolves the path by name.
   * Therefore this implementation **cannot** defend against an active race
   * where an external process, *during* purge, replaces that private
   * quarantine path under `.swarm/transactions/<txId>/` with a different
   * directory (or symlink) that points elsewhere.
   *
   * **Supported boundary:** from `prepare` through commit/cleanup,
   * `.swarm/transactions/<txId>` is owned exclusively by this ManifestStore
   * for the book. Concurrent external mutation of that internal tree is
   * **out of scope** / unsupported.
   *
   * **Still guaranteed (fail-closed):** static / restart-time inspection of
   * already-present symlink roots or corruption before purge begins
   * (final-component `lstat` refuses symlink quarantine roots; chapter
   * source symlink refused before rename). Nested symlinks *inside* a real
   * quarantine directory are unlinked as link nodes by `rmSync` (no follow)
   * and must not delete external targets — covered by tests.
   *
   * Do **not** document or claim active in-purge path-swap resistance.
   */
  private quarantineAbs(txId: string, rel: string): string {
    return join(this.txDir(txId), `.quarantine-${sha256Hex(rel)}`);
  }

  /**
   * Directory tombstone (no walk on original path after lstat):
   * 1) lstat original — refuse symlink; require directory (or absent)
   * 2) if both original + quarantine exist → fail
   * 3) if original present → atomic rename into txDir-direct quarantine + fsync parents
   * 4) final-component lstat on q root: must be real dir (refuse symlink)
   * 5) purge via Node rmSync(recursive) — deletes link nodes without following;
   *    legal nested `.history` / `history` / `llm-prompts` are fully removed
   *
   * Recovery: original absent + quarantine present → continue purge;
   * both absent → done; both present → fail.
   *
   * See `quarantineAbs` threat-boundary comment: writer exclusivity of
   * `txDir` is assumed; static symlink fail-closed remains mandatory.
   */
  private applyDirectoryTombstone(txId: string, rel: string): void {
    assertChapterDirectoryTombstonePath(rel);
    const targetAbs = this.absTargetPath(rel);
    const quarantineAbs = this.quarantineAbs(txId, rel);
    const txDir = this.txDir(txId);

    let targetSt: ReturnType<typeof lstatSync> | null = null;
    try {
      targetSt = lstatSync(targetAbs);
    } catch (error) {
      if (!isEnoent(error)) throw error;
    }

    let quarantineSt: ReturnType<typeof lstatSync> | null = null;
    try {
      quarantineSt = lstatSync(quarantineAbs);
    } catch (error) {
      if (!isEnoent(error)) throw error;
    }

    if (targetSt !== null && quarantineSt !== null) {
      throw new Error(
        `BookTransactionManifestStore: directory tombstone race for ${rel}: `
          + `both original and quarantine exist`,
      );
    }

    if (targetSt !== null) {
      if (targetSt.isSymbolicLink()) {
        throw new Error(
          `BookTransactionManifestStore: refusing directory tombstone symlink target ${rel}`,
        );
      }
      if (!targetSt.isDirectory()) {
        throw new Error(
          `BookTransactionManifestStore: directory tombstone target is not a directory: ${rel}`,
        );
      }
      // Atomic move off the live path into txDir-direct quarantine name.
      // No intermediate `quarantine/` ancestor (symlink-swappable).
      renameSync(targetAbs, quarantineAbs);
      this.emitDurability({
        op: "rename",
        from: targetAbs,
        to: quarantineAbs,
        tag: "dir_tombstone_quarantine",
      });
      this.fsyncDirectory(dirname(targetAbs), "dir_tombstone_quarantine:src_parent");
      this.fsyncDirectory(txDir, "dir_tombstone_quarantine:dst_parent");
      quarantineSt = lstatSync(quarantineAbs);
    }

    if (quarantineSt === null) {
      // Original already gone and no quarantine — fully applied.
      return;
    }

    // Final-component lstat of q root: must be a real directory (refuse symlink).
    let qFinal: ReturnType<typeof lstatSync>;
    try {
      qFinal = lstatSync(quarantineAbs);
    } catch (error) {
      if (isEnoent(error)) return;
      throw error;
    }
    if (qFinal.isSymbolicLink()) {
      throw new Error(
        `BookTransactionManifestStore: refusing quarantine symlink root at ${quarantineAbs}`,
      );
    }
    if (!qFinal.isDirectory()) {
      throw new Error(
        `BookTransactionManifestStore: quarantine root is not a directory: ${quarantineAbs}`,
      );
    }

    // Standard recursive rm: tree-internal symlinks delete the link only
    // (no follow). Clears legal nested .history / history / llm-prompts.
    this.purgeQuarantineRoot(quarantineAbs, "dir_tombstone_purge");
  }

  /**
   * Purge a quarantine root that has already been final-component-lstat'd
   * as a real directory. Uses Node `rmSync` — no hand-rolled lstat→readdir walk.
   *
   * Cross-platform limit: path is re-resolved by name (not an open fd).
   * Active replacement of this private path mid-purge is outside the
   * supported threat model (see `quarantineAbs` contract comment).
   */
  private purgeQuarantineRoot(quarantineAbs: string, tag: string): void {
    try {
      rmSync(quarantineAbs, {
        recursive: true,
        force: true,
        maxRetries: 3,
      });
    } catch (error) {
      if (isEnoent(error)) return;
      throw error;
    }
    this.emitDurability({
      op: "unlink",
      path: quarantineAbs,
      tag,
    });
    this.fsyncDirectory(dirname(quarantineAbs), `${tag}:parent`);
  }

  transactionsRoot(): string {
    return join(this.bookRoot, ".swarm", "transactions");
  }

  txDir(txId: string): string {
    assertSafeTxId(txId);
    return join(this.transactionsRoot(), txId);
  }

  manifestPath(txId: string): string {
    return join(this.txDir(txId), "manifest.json");
  }

  stagedDir(txId: string): string {
    return join(this.txDir(txId), "staged");
  }

  stagedPayloadPath(txId: string, relativePath: string): string {
    // Mirror relative path under staged/ (segments already validated).
    return join(this.stagedDir(txId), ...relativePath.split("/"));
  }

  absTargetPath(relativePath: string): string {
    const abs = resolve(this.bookRoot, ...relativePath.split("/"));
    const rel = relative(this.bookRoot, abs);
    if (
      rel.startsWith("..")
      || isAbsolute(rel)
      || rel.split(sep).includes("..")
    ) {
      throw new Error(
        `BookTransactionManifestStore: resolved target escaped bookRoot: ${relativePath}`,
      );
    }
    return abs;
  }

  /**
   * Fail-closed: refuse if bookRoot/.swarm or .swarm/transactions (or an
   * optional deeper relative under them) is an existing symlink, so staged
   * payloads / manifests cannot be written outside bookRoot.
   */
  assertInternalStorageSafe(txId?: string): void {
    // Always inspect the storage spine (.swarm + transactions).
    assertNoSymlinkAlongTarget(this.bookRoot, ".swarm/transactions");
    if (txId !== undefined) {
      assertSafeTxId(txId);
      assertNoSymlinkAlongTarget(
        this.bookRoot,
        `.swarm/transactions/${txId}`,
      );
    }
  }

  readManifest(txId: string): BookTransactionManifest | null {
    this.assertInternalStorageSafe(txId);
    const p = this.manifestPath(txId);
    if (!existsSync(p)) return null;
    const raw = JSON.parse(readFileSync(p, "utf8")) as unknown;
    return BookTransactionManifestSchema.parse(raw);
  }

  private assertExpectedBookId(actualBookId: string, context: string): void {
    if (
      this.expectedBookId === undefined
      || actualBookId === this.expectedBookId
    ) {
      return;
    }
    throw new Error(
      `BookTransactionManifestStore.${context}: bookId "${actualBookId}" `
        + `does not match expectedBookId "${this.expectedBookId}"`,
    );
  }

  /**
   * Validate all inputs, stage full payloads/tombstones with SHA-256,
   * then atomically write status=prepared. Never mutates targets.
   */
  prepare(input: BookTransactionPrepareInput): BookTransactionManifest {
    assertSafeTxId(input.id);
    if (typeof input.bookId !== "string" || input.bookId.trim().length === 0) {
      throw new Error("BookTransactionManifestStore.prepare: bookId required");
    }
    // Identity mismatch must fail before any storage inspection or write.
    this.assertExpectedBookId(input.bookId, "prepare");
    // Refuse storage symlink escape before any staging/mkdir.
    this.assertInternalStorageSafe(input.id);
    if (!Array.isArray(input.files)) {
      throw new Error("BookTransactionManifestStore.prepare: files must be an array");
    }

    // Reject if tx already exists (any status).
    if (existsSync(this.txDir(input.id))) {
      throw new Error(
        `BookTransactionManifestStore.prepare: transaction ${input.id} already exists`,
      );
    }

    const intents: CodexMutationIntent[] = (input.intents ?? []).map((raw, i) => {
      const parsed = CodexMutationIntentSchema.safeParse(raw);
      if (!parsed.success) {
        throw new Error(
          `BookTransactionManifestStore.prepare: intents[${i}] invalid: ${parsed.error.message}`,
        );
      }
      return parsed.data;
    });

    // Validate ALL paths first (zero staging on failure).
    const normalizedPaths: string[] = [];
    const seenExact = new Set<string>();
    for (let i = 0; i < input.files.length; i++) {
      const file = input.files[i]!;
      const rel = normalizeBookRelativeTargetPath(file.path);
      if (seenExact.has(rel)) {
        throw new Error(
          `BookTransactionManifestStore.prepare: duplicate target path ${rel}`,
        );
      }
      seenExact.add(rel);
      normalizedPaths.push(rel);

      if ("tombstone" in file && file.tombstone === true) {
        const kind = (file as { tombstoneKind?: unknown }).tombstoneKind;
        if (kind !== undefined && kind !== "file" && kind !== "directory") {
          throw new Error(
            `BookTransactionManifestStore.prepare: files[${i}] tombstoneKind must be file|directory`,
          );
        }
        if (kind === "directory") {
          assertChapterDirectoryTombstonePath(rel);
        }
        continue;
      }
      if (
        "tombstoneKind" in file
        && (file as { tombstoneKind?: unknown }).tombstoneKind !== undefined
      ) {
        throw new Error(
          `BookTransactionManifestStore.prepare: files[${i}] tombstoneKind only allowed with tombstone:true`,
        );
      }
      const content = (file as { content?: unknown }).content;
      if (content === undefined || content === null) {
        throw new Error(
          `BookTransactionManifestStore.prepare: files[${i}] payload requires content`,
        );
      }
      if (typeof content !== "string" && !(content instanceof Uint8Array)) {
        throw new Error(
          `BookTransactionManifestStore.prepare: files[${i}] content must be string|Uint8Array`,
        );
      }
    }
    // Portable collision (NFC + case-fold) — fail before any staging.
    assertNoPortablePathCollisions(normalizedPaths, "prepare");
    // Directory tombstone vs nested payload must not share a lineage.
    assertNoAncestorDescendantPathCollisions(normalizedPaths, "prepare");

    // Stage under a temp tx dir name, then rename into place with manifest —
    // if anything fails mid-stage, clean the temp dir (targets untouched).
    const finalDir = this.txDir(input.id);
    const tempDir = join(
      this.transactionsRoot(),
      `${PREPARE_TEMP_DIR_PREFIX}${input.id}-${randomUUID()}`,
    );
    // Durable spine + prepare temp tree (layer-by-layer fsync).
    this.durableMkdirRecursive(this.transactionsRoot(), "tx_root");
    this.durableMkdirRecursive(join(tempDir, "staged"), "prepare_temp");

    const fileRecords: BookTransactionFileRecord[] = [];
    try {
      for (let i = 0; i < input.files.length; i++) {
        const file = input.files[i]!;
        const rel = normalizedPaths[i]!;
        const stagedAbs = join(tempDir, "staged", ...rel.split("/"));
        // Nested staged ancestors are created durably inside durableWriteFile.

        if ("tombstone" in file && file.tombstone === true) {
          // Empty staged marker; checksum of empty payload.
          const empty = Buffer.alloc(0);
          this.durableWriteFile(stagedAbs, empty, "staged");
          const kind = (file as { tombstoneKind?: "file" | "directory" })
            .tombstoneKind;
          fileRecords.push({
            path: rel,
            checksum: sha256Hex(empty),
            tombstone: true,
            ...(kind !== undefined ? { tombstoneKind: kind } : {}),
          });
        } else {
          const bytes = toBuffer(
            (file as { content: string | Uint8Array }).content,
          );
          this.durableWriteFile(stagedAbs, bytes, "staged");
          fileRecords.push({
            path: rel,
            checksum: sha256Hex(bytes),
            tombstone: false,
          });
        }
      }

      const manifestInput = {
        id: input.id,
        bookId: input.bookId,
        intents,
        createdAt: input.createdAt ?? this.now(),
        status: "prepared" as const,
        files: fileRecords,
      };
      const manifest = BookTransactionManifestSchema.parse(manifestInput);
      this.durableAtomicWriteJson(
        join(tempDir, "manifest.json"),
        manifest,
        "manifest:prepared",
      );

      // Publish the prepared transaction directory (parent already durable).
      renameSync(tempDir, finalDir);
      this.emitDurability({
        op: "rename",
        from: tempDir,
        to: finalDir,
        tag: "tx_publish",
      });
      this.fsyncDirectory(this.transactionsRoot(), "tx_publish:parent");

      this.fireHook({
        phase: "after_prepared",
        txId: input.id,
        manifestPath: this.manifestPath(input.id),
      });

      return BookTransactionManifestSchema.parse(
        JSON.parse(readFileSync(this.manifestPath(input.id), "utf8")),
      );
    } catch (error) {
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // best-effort
      }
      // If rename already published, leave it — only clean temp.
      // Validation/staging failures must never touch targets (they don't).
      throw error;
    }
  }

  /**
   * Persist status=committing BEFORE first target mutation, apply each record
   * idempotently, then status=committed and clean staged payloads.
   */
  commit(txId: string): BookTransactionManifest {
    assertSafeTxId(txId);
    this.assertInternalStorageSafe(txId);
    const current = this.readManifest(txId);
    if (!current) {
      throw new Error(
        `BookTransactionManifestStore.commit: transaction ${txId} not found`,
      );
    }
    this.assertExpectedBookId(current.bookId, "commit");
    if (current.status === "committed") {
      // Idempotent: ensure residual staging cleaned.
      this.cleanupStaging(txId);
      return current;
    }
    if (current.status !== "prepared" && current.status !== "committing") {
      throw new Error(
        `BookTransactionManifestStore.commit: unexpected status ${String((current as { status: string }).status)}`,
      );
    }

    if ((current.files ?? []).length === 0) {
      throw new Error(
        `BookTransactionManifestStore.commit: cannot commit empty-files transaction ${txId}`,
      );
    }

    let manifest = current;
    if (manifest.status === "prepared") {
      manifest = this.persistStatus(txId, manifest, "committing");
      this.fireHook({
        phase: "after_committing",
        txId,
        manifestPath: this.manifestPath(txId),
      });
    }

    this.applyAllRecords(txId, manifest);

    manifest = this.persistStatus(txId, manifest, "committed");
    this.fireHook({
      phase: "after_committed",
      txId,
      manifestPath: this.manifestPath(txId),
    });
    this.cleanupStaging(txId);
    return BookTransactionManifestSchema.parse(
      JSON.parse(readFileSync(this.manifestPath(txId), "utf8")),
    );
  }

  /**
   * Crash recovery over all transactions under `.swarm/transactions/`.
   * - prepared  → discard staged transaction
   * - committing → checksum/tombstone roll-forward then committed + cleanup
   * - committed → cleanup residual staging
   */
  recoverAll(): BookTransactionRecoverResult {
    // Spine first: if .swarm or transactions is a symlink, fail closed for
    // the whole recovery pass (do not walk / mutate through the link).
    try {
      this.assertInternalStorageSafe();
    } catch (e) {
      return {
        recovered: [],
        failed: [
          {
            txId: ".swarm/transactions",
            error: e instanceof Error ? e.message : String(e),
          },
        ],
      };
    }

    const root = this.transactionsRoot();
    if (!existsSync(root)) {
      return { recovered: [], failed: [] };
    }

    const recovered: string[] = [];
    const failed: { txId: string; error: string }[] = [];

    const entries = readdirSync(root, { withFileTypes: true }) as Dirent[];
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const name = ent.name;
      const prepareSourceTxId = prepareTempSourceTxId(name);
      if (prepareSourceTxId !== null) {
        // Exact prepare-temp namespace only. A durable manifest may already
        // exist after a crash, so validate its identity before discarding.
        try {
          this.discardOrphanPrepareTemp(name, prepareSourceTxId);
          recovered.push(name);
        } catch (e) {
          failed.push({
            txId: name,
            error: e instanceof Error ? e.message : String(e),
          });
        }
        continue;
      }

      try {
        assertSafeTxId(name);
      } catch {
        failed.push({ txId: name, error: "unsafe txId directory name" });
        continue;
      }

      try {
        this.assertInternalStorageSafe(name);
        this.recoverOne(name);
        recovered.push(name);
      } catch (e) {
        failed.push({
          txId: name,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    return { recovered, failed };
  }

  // ── internals ────────────────────────────────────────────────────────

  private discardOrphanPrepareTemp(
    dirName: string,
    sourceTxId: string,
  ): void {
    const relativeTemp = `.swarm/transactions/${dirName}`;
    const tempDir = join(this.transactionsRoot(), dirName);
    const manifestPath = join(tempDir, "manifest.json");
    assertNoSymlinkAlongTarget(this.bookRoot, relativeTemp);

    let manifestStat: ReturnType<typeof lstatSync> | null = null;
    try {
      // lstat sees dangling symlinks; existsSync would misclassify them absent.
      manifestStat = lstatSync(manifestPath);
    } catch (error) {
      if (!isEnoent(error)) throw error;
    }

    if (manifestStat !== null) {
      assertNoSymlinkAlongTarget(
        this.bookRoot,
        `${relativeTemp}/manifest.json`,
      );
      if (!manifestStat.isFile()) {
        throw new Error(
          `BookTransactionManifestStore.recover: prepare temp ${dirName} `
            + "manifest is not a regular file; retaining forensic evidence",
        );
      }
      const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
      const manifest = BookTransactionManifestSchema.parse(raw);
      this.assertExpectedBookId(manifest.bookId, "recover prepare temp");
      if (manifest.id !== sourceTxId) {
        throw new Error(
          `BookTransactionManifestStore.recover: prepare temp ${dirName} `
            + `contains manifest id "${manifest.id}" instead of "${sourceTxId}"; `
            + "retaining forensic evidence",
        );
      }
      if (manifest.status !== "prepared") {
        throw new Error(
          `BookTransactionManifestStore.recover: prepare temp ${dirName} `
            + `has unexpected status ${manifest.status}; retaining forensic evidence`,
        );
      }
    }

    // No manifest means the crash occurred before prepared publication and is
    // safe to discard. A matching, valid prepared manifest is also unpublished.
    rmSync(tempDir, { recursive: true, force: true });
  }

  private recoverOne(txId: string): void {
    const manifestPath = this.manifestPath(txId);
    if (!existsSync(manifestPath)) {
      // Final tx dir without manifest: fail loud and KEEP staged forensic
      // evidence — never report as recovered / never rm the tree.
      throw new Error(
        `BookTransactionManifestStore.recover: missing manifest for ${txId}; `
          + `retaining staged forensic evidence under ${this.txDir(txId)}`,
      );
    }
    const manifest = this.readManifest(txId);
    if (!manifest) {
      throw new Error(
        `BookTransactionManifestStore.recover: unreadable manifest for ${txId}; `
          + `retaining forensic evidence`,
      );
    }
    this.assertExpectedBookId(manifest.bookId, "recover");

    if (manifest.status === "prepared") {
      rmSync(this.txDir(txId), { recursive: true, force: true });
      this.fsyncDirectory(this.transactionsRoot(), "recover_discard:parent");
      return;
    }

    if (manifest.status === "committing") {
      this.applyAllRecords(txId, manifest);
      this.persistStatus(txId, manifest, "committed");
      // Staging removed only after committed is durable (inside cleanup after persist).
      this.cleanupStaging(txId);
      return;
    }

    if (manifest.status === "committed") {
      this.cleanupStaging(txId);
      return;
    }

    throw new Error(
      `BookTransactionManifestStore.recover: unknown status for ${txId}`,
    );
  }

  private persistStatus(
    txId: string,
    current: BookTransactionManifest,
    status: "committing" | "committed",
  ): BookTransactionManifest {
    const next = BookTransactionManifestSchema.parse({
      ...current,
      status,
      files: current.files,
    });
    // Tag encodes status so tests can assert committing fsync before targets.
    this.durableAtomicWriteJson(
      this.manifestPath(txId),
      next,
      `manifest:${status}`,
    );
    return next;
  }

  private applyAllRecords(
    txId: string,
    manifest: BookTransactionManifest,
  ): void {
    const files = manifest.files ?? [];
    // Recovery / hand-edited manifests: fail closed on portable collisions
    // and ancestor/descendant path pairs (same rules as prepare).
    const paths = files.map((f) => normalizeBookRelativeTargetPath(f.path));
    assertNoPortablePathCollisions(paths, "recover");
    assertNoAncestorDescendantPathCollisions(paths, "recover");

    for (let index = 0; index < files.length; index++) {
      const record = files[index]!;
      this.fireHook({
        phase: "before_target",
        txId,
        path: record.path,
        index,
        manifestPath: this.manifestPath(txId),
      });
      this.applyOneRecord(txId, record);
      this.fireHook({
        phase: "after_target",
        txId,
        path: record.path,
        index,
        manifestPath: this.manifestPath(txId),
      });
    }
  }

  /**
   * Idempotent apply:
   * - refuse target or any existing parent symlink (no write-through / external "done")
   * - tombstone file (default/legacy): unlink regular file only; **fail if directory**
   * - tombstone directory: quarantine-rename then purge (no original-path walk)
   * - payload: matching *regular-file* target checksum ⇒ already done;
   *   else staged checksum must match then atomic rename/copy-to-target
   * - neither matching target nor valid staged ⇒ fail loud
   */
  private applyOneRecord(
    txId: string,
    record: {
      readonly path: string;
      readonly checksum: string;
      readonly tombstone?: boolean | undefined;
      readonly tombstoneKind?: "file" | "directory" | undefined;
    },
  ): void {
    const rel = normalizeBookRelativeTargetPath(record.path);
    const targetAbs = this.absTargetPath(rel);
    const stagedAbs = this.stagedPayloadPath(txId, rel);
    const isTombstone = record.tombstone === true;

    // Containment: no target/parent symlink before any read/write/delete.
    assertNoSymlinkAlongTarget(this.bookRoot, rel);

    if (isTombstone) {
      const kind = record.tombstoneKind ?? "file";
      if (kind === "directory") {
        this.applyDirectoryTombstone(txId, rel);
        return;
      }
      // file tombstone (including legacy undefined kind)
      let st;
      try {
        st = lstatSync(targetAbs);
      } catch (error) {
        if (isEnoent(error)) {
          // Also clear residual quarantine if a prior directory attempt left one
          // (should not for file kind — ignore).
          return;
        }
        throw error;
      }
      if (st.isSymbolicLink()) {
        throw new Error(
          `BookTransactionManifestStore: refusing to tombstone symlink target ${rel}`,
        );
      }
      if (st.isDirectory()) {
        throw new Error(
          `BookTransactionManifestStore: file tombstone cannot delete directory ${rel}`,
        );
      }
      if (!st.isFile()) {
        throw new Error(
          `BookTransactionManifestStore: refusing to tombstone non-file target ${rel}`,
        );
      }
      this.durableUnlink(targetAbs, "target_tombstone");
      return;
    }

    // Payload: only treat a real regular file with matching checksum as done.
    // Never follow a symlink to external content with the same checksum.
    try {
      const st = lstatSync(targetAbs);
      if (st.isSymbolicLink()) {
        throw new Error(
          `BookTransactionManifestStore: refusing symlink target ${rel}`,
        );
      }
      if (st.isFile()) {
        const targetBytes = readFileSync(targetAbs);
        if (sha256Hex(targetBytes) === record.checksum) {
          return; // already applied (real file only)
        }
      }
    } catch (error) {
      if (!isEnoent(error)) {
        throw error;
      }
      // absent — fall through to stage
    }

    if (!existsSync(stagedAbs)) {
      throw new Error(
        `BookTransactionManifestStore: committing ${txId} missing staged payload for ${rel} `
          + `(target checksum mismatch or absent; cannot silently skip)`,
      );
    }

    const stagedBytes = readFileSync(stagedAbs);
    const stagedSum = sha256Hex(stagedBytes);
    if (stagedSum !== record.checksum) {
      throw new Error(
        `BookTransactionManifestStore: staged checksum mismatch for ${rel} `
          + `(expected ${record.checksum}, got ${stagedSum})`,
      );
    }

    // Atomic place: write temp beside target, fsync, rename, fsync parent.
    // Ancestors are created with layer-by-layer durability inside durableAtomicWrite.
    assertNoSymlinkAlongTarget(this.bookRoot, rel);

    this.durableAtomicWrite(targetAbs, stagedBytes, "target");
  }

  private cleanupStaging(txId: string): void {
    // Only called after committed manifest is durable.
    const staged = this.stagedDir(txId);
    const txDir = this.txDir(txId);
    if (existsSync(staged)) {
      rmSync(staged, { recursive: true, force: true });
      this.emitDurability({
        op: "unlink",
        path: staged,
        tag: "staging_cleanup",
      });
      this.fsyncDirectory(txDir, "staging_cleanup:parent");
    }
    // Residual quarantine roots: txDir-direct `.quarantine-<sha>` (and legacy
    // intermediate `quarantine/` folder from older builds).
    this.cleanupResidualQuarantine(txId);
  }

  /** Remove leftover `.quarantine-*` (and legacy `quarantine/`) under txDir. */
  private cleanupResidualQuarantine(txId: string): void {
    const txDir = this.txDir(txId);
    let names: string[];
    try {
      names = readdirSync(txDir);
    } catch (error) {
      if (isEnoent(error)) return;
      throw error;
    }
    for (const name of names) {
      if (name === "quarantine" || name.startsWith(".quarantine-")) {
        const qAbs = join(txDir, name);
        try {
          rmSync(qAbs, { recursive: true, force: true, maxRetries: 3 });
        } catch (error) {
          if (isEnoent(error)) continue;
          throw error;
        }
        this.emitDurability({
          op: "unlink",
          path: qAbs,
          tag: "quarantine_cleanup",
        });
      }
    }
    this.fsyncDirectory(txDir, "quarantine_cleanup:parent");
  }

  private fireHook(ctx: BookTransactionFaultContext): void {
    if (!this.onFault) return;
    this.onFault(ctx);
  }
}
