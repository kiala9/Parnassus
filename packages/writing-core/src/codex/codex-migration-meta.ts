/**
 * Codex migration meta — durable RETIRE-a book-level migration state.
 *
 * Fixed path: `<bookRoot>/.swarm/codex/meta.json`
 *
 * Meta is **observability / readiness only**. It records migration progress,
 * fingerprints, blockers, and reports. It does **not** decide any narrative
 * read source (roles, StoryFrame projection, Writer/Composer injection, etc.).
 *
 * Reserved basename: CodexStore must skip `meta.json` (ASCII case-insensitive)
 * when hydrating entries — every other non-dot `*.json` under `.swarm/codex`
 * is a Codex entry.
 */
import { randomUUID } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

/** @internal test seam — default randomUUID; reset with null. */
let uuidFactory: () => string = () => randomUUID();

/**
 * @internal test-only: force deterministic temp basenames.
 * Pass `null` to restore `randomUUID`.
 */
export function __setCodexMigrationMetaUuidFactoryForTests(
  factory: (() => string) | null,
): void {
  uuidFactory = factory ?? (() => randomUUID());
}

/** Basename reserved under `.swarm/codex/` (not a Codex entry file). */
export const CODEX_MIGRATION_META_BASENAME = "meta.json";

/** Book-relative portable path (POSIX separators). */
export const CODEX_MIGRATION_META_RELATIVE_PATH =
  `.swarm/codex/${CODEX_MIGRATION_META_BASENAME}`;

export const CODEX_MIGRATION_META_SCHEMA_VERSION = 1 as const;

/**
 * ASCII case-insensitive match for the reserved meta basename.
 * Windows readdir may surface alternate casing; treat all as reserved.
 */
export function isCodexMigrationMetaBasename(name: string): boolean {
  return name.toLowerCase() === CODEX_MIGRATION_META_BASENAME.toLowerCase();
}

export const CodexMigrationMetaStatusSchema = z.enum([
  "pending",
  "needs_input",
  "complete",
]);

export type CodexMigrationMetaStatus = z.infer<
  typeof CodexMigrationMetaStatusSchema
>;

export const CodexMigrationMetaBlockerSchema = z
  .object({
    code: z.string().min(1),
    message: z.string(),
    detail: z.string().optional(),
  })
  .strict();

export type CodexMigrationMetaBlocker = z.infer<
  typeof CodexMigrationMetaBlockerSchema
>;

/**
 * Stable report bag. Extra keys rejected (`.strict()`).
 * Empty object is valid — progress narrative is optional.
 */
export const CodexMigrationMetaReportSchema = z
  .object({
    summary: z.string().optional(),
    updatedAt: z.string().optional(),
  })
  .strict();

export type CodexMigrationMetaReport = z.infer<
  typeof CodexMigrationMetaReportSchema
>;

export const CodexMigrationMetaSchema = z
  .object({
    schemaVersion: z.literal(CODEX_MIGRATION_META_SCHEMA_VERSION),
    status: CodexMigrationMetaStatusSchema,
    /** Fingerprint of the source corpus used for this migration attempt. */
    sourceFingerprint: z.string().min(1),
    /** Optional archive pointer (path or id); null when none. */
    archiveRef: z.string().min(1).nullable(),
    blockers: z.array(CodexMigrationMetaBlockerSchema),
    report: CodexMigrationMetaReportSchema,
    /**
     * Whether the legacy StoryFrame adapter path was used during migration.
     * Default false. Observability only — does not select narrative read source.
     */
    legacyStoryFrameAdapter: z.boolean().default(false),
  })
  .strict();

export type CodexMigrationMeta = z.infer<typeof CodexMigrationMetaSchema>;

export class CodexMigrationMetaError extends Error {
  readonly code: string;
  override readonly cause?: unknown;

  constructor(code: string, message: string, cause?: unknown) {
    super(message);
    this.name = "CodexMigrationMetaError";
    this.code = code;
    if (cause !== undefined) this.cause = cause;
  }
}

export interface CodexMigrationMetaStoreOptions {
  readonly bookRoot: string;
}

function isNodeErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object"
    && error !== null
    && "code" in error
    && (error as { code: unknown }).code === code
  );
}

/**
 * Load/save book-level Codex migration meta under the fixed path.
 * Returns deep clones; never mutates caller input.
 */
export class CodexMigrationMetaStore {
  private readonly bookRoot: string;

  constructor(options: CodexMigrationMetaStoreOptions) {
    if (typeof options.bookRoot !== "string" || options.bookRoot.length === 0) {
      throw new CodexMigrationMetaError(
        "invalid_book_root",
        "CodexMigrationMetaStore: bookRoot must be a non-empty string",
      );
    }
    this.bookRoot = options.bookRoot;
  }

  /** Absolute path to meta.json for this book. */
  filePath(): string {
    return join(
      this.bookRoot,
      ".swarm",
      "codex",
      CODEX_MIGRATION_META_BASENAME,
    );
  }

  /**
   * Missing file → null (ENOENT only).
   * Present but invalid JSON / schema / unknown status → throw (fail loud).
   * Other read errors (EACCES, ENOTDIR, …) → read_failed.
   */
  load(): CodexMigrationMeta | null {
    const file = this.filePath();

    let rawText: string;
    try {
      rawText = readFileSync(file, "utf8");
    } catch (error) {
      if (isNodeErrno(error, "ENOENT")) return null;
      throw new CodexMigrationMetaError(
        "read_failed",
        `CodexMigrationMetaStore: failed to read ${CODEX_MIGRATION_META_RELATIVE_PATH}`,
        error,
      );
    }

    let decoded: unknown;
    try {
      decoded = JSON.parse(rawText) as unknown;
    } catch (error) {
      throw new CodexMigrationMetaError(
        "invalid_json",
        `CodexMigrationMetaStore: ${CODEX_MIGRATION_META_RELATIVE_PATH} is not valid JSON`,
        error,
      );
    }

    const parsed = CodexMigrationMetaSchema.safeParse(decoded);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
        .join("; ");
      throw new CodexMigrationMetaError(
        "schema_invalid",
        `CodexMigrationMetaStore: ${CODEX_MIGRATION_META_RELATIVE_PATH} failed schema validation: ${detail}`,
      );
    }
    return structuredClone(parsed.data);
  }

  /**
   * Strict-parse input, write atomically (exclusive tmp + rename), return a
   * deep clone. Does not mutate `input`. Only the temp created for this call
   * is cleaned on failure — foreign/stale sibling temps are left alone.
   */
  save(input: unknown): CodexMigrationMeta {
    const parsed = CodexMigrationMetaSchema.safeParse(input);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
        .join("; ");
      throw new CodexMigrationMetaError(
        "schema_invalid",
        `CodexMigrationMetaStore.save: invalid meta: ${detail}`,
      );
    }
    const meta = structuredClone(parsed.data);
    this.writeAtomic(meta);
    return structuredClone(meta);
  }

  private writeAtomic(meta: CodexMigrationMeta): void {
    const file = this.filePath();
    const dir = dirname(file);
    try {
      mkdirSync(dir, { recursive: true });
    } catch (error) {
      throw new CodexMigrationMetaError(
        "write_failed",
        `CodexMigrationMetaStore: failed to ensure directory for ${CODEX_MIGRATION_META_RELATIVE_PATH}`,
        error,
      );
    }

    // Exclusive create (O_CREAT|O_EXCL via open "wx"). Ownership is claimed
    // only after openSync succeeds — EEXIST must never unlink a foreign path.
    const tmp = `${file}.${uuidFactory()}.tmp`;
    const body = `${JSON.stringify(meta, null, 2)}\n`;
    let ownsTemp = false;
    let renamed = false;
    let fd: number | undefined;

    try {
      try {
        fd = openSync(tmp, "wx", 0o600);
        ownsTemp = true;
      } catch (error) {
        // Did not create the path — do not unlink (foreign or concurrent temp).
        throw new CodexMigrationMetaError(
          "write_failed",
          `CodexMigrationMetaStore: atomic write failed for ${CODEX_MIGRATION_META_RELATIVE_PATH}`,
          error,
        );
      }

      // Full write via writeFileSync on the exclusively-opened fd (no short write).
      writeFileSync(fd, body, { encoding: "utf8" });

      // closeSync failure must surface and must NOT proceed to rename.
      try {
        closeSync(fd);
        fd = undefined;
      } catch (error) {
        throw new CodexMigrationMetaError(
          "write_failed",
          `CodexMigrationMetaStore: atomic write failed for ${CODEX_MIGRATION_META_RELATIVE_PATH}`,
          error,
        );
      }

      renameSync(tmp, file);
      renamed = true;
      ownsTemp = false;
    } catch (error) {
      // Best-effort close if still open, then owned-temp cleanup only.
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch {
          // best-effort
        }
        fd = undefined;
      }
      if (ownsTemp && !renamed) {
        try {
          unlinkSync(tmp);
        } catch {
          // best-effort cleanup of *this* temp only
        }
      }
      if (error instanceof CodexMigrationMetaError) throw error;
      throw new CodexMigrationMetaError(
        "write_failed",
        `CodexMigrationMetaStore: atomic write failed for ${CODEX_MIGRATION_META_RELATIVE_PATH}`,
        error,
      );
    }
  }
}
