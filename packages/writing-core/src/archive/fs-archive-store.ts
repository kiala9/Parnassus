/**
 * FileSystemArchiveStore — production impl.
 *
 * Writes rejected proposals as single JSON files under
 *   <rootDir>/.swarm/archive/rejected/<type>/<isoTimestampFsSafe>-<proposalId>.json
 *
 * For rewound chapters, moves chapter directories (renameSync, atomic per
 * directory on POSIX/NTFS within the same drive) into
 *   <rootDir>/.swarm/archive/rewound/<isoTimestampFsSafe>/chapters/NNNN/
 * and writes a manifest.json alongside. (Implemented in Task 7.)
 *
 * Timestamp convention:
 *   - `archivedAt` metadata field: canonical RFC 3339 (with colons, ms, Z) —
 *     so Date.parse() works and lexicographic comparison aligns with
 *     InMemoryArchiveStore's `new Date().toISOString()` output.
 *   - Filesystem PATH segments: ISO timestamp with `:` replaced by `-` for
 *     Windows file name safety (NTFS forbids `:` in path components).
 *
 * Failure policy: every method throws on disk failure. Callers (Pipeline)
 * MUST NOT clear pending state if a method throws (NoSilentFallback).
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type {
  ArchiveIndexEntry,
  ArchiveStore,
  ArchiveStoreListFilter,
  RejectedArchive,
  RejectedArchiveInput,
  RejectedArchiveType,
  RewoundArchiveInput,
  RewoundManifest,
} from "./archive-store.js";

export interface FileSystemArchiveStoreOptions {
  readonly rootDir: string;
}

const PAD = 4;

const VALID_REJECTED_TYPES: ReadonlySet<RejectedArchiveType> = new Set([
  "chapter-proposal",
  "consolidation",
  "book-bible",
]);

/** Replace `:` with `-` in an ISO 8601 timestamp for Windows file name safety. */
function isoToFsSafe(iso: string): string {
  return iso.replace(/:/g, "-");
}

/**
 * Inverse of isoToFsSafe: re-introduce `:` separators in the TIME portion of
 * an FS-safe ISO timestamp so the canonical RFC 3339 form is restored.
 *
 * Input  : "2026-05-21T14-23-45.678Z"
 * Output : "2026-05-21T14:23:45.678Z"
 *
 * We can't naively replace all dashes — the date part legitimately uses
 * dashes. Only the time portion (after the `T`) gets converted.
 */
function fsSafeToCanonicalIso(fsSafe: string): string {
  const tIdx = fsSafe.indexOf("T");
  if (tIdx < 0) return fsSafe;
  const datePart = fsSafe.slice(0, tIdx);
  const timePart = fsSafe.slice(tIdx + 1);
  // Replace the FIRST two dashes in the time part with colons (HH-MM-SS → HH:MM:SS).
  // The seconds may be followed by `.fffZ` which contains no dashes.
  const fixed = timePart.replace(/^(\d{2})-(\d{2})-(\d{2})/, "$1:$2:$3");
  return `${datePart}T${fixed}`;
}

/**
 * Reject proposalId values that could escape the archive directory or
 * collide with NTFS-reserved characters. Per NoSilentFallback policy, we
 * throw on unsafe input rather than silently transforming it.
 */
function assertSafeProposalId(id: string): void {
  if (id.length === 0) {
    throw new Error(
      "FileSystemArchiveStore: proposalId must be non-empty",
    );
  }
  if (
    id.includes("/") ||
    id.includes("\\") ||
    id.includes(":") ||
    id.includes("..")
  ) {
    throw new Error(
      `FileSystemArchiveStore: unsafe proposalId "${id}" (must not contain /, \\, :, or ..)`,
    );
  }
}

export class FileSystemArchiveStore implements ArchiveStore {
  private readonly rootDir: string;

  constructor(options: FileSystemArchiveStoreOptions) {
    // Resolve once at construction so archivePath values flowing into events
    // are absolute and cwd-independent (codex review 2026-05-21).
    this.rootDir = path.resolve(options.rootDir);
  }

  archiveRejectedProposal(input: RejectedArchiveInput): { archivePath: string } {
    assertSafeProposalId(input.proposalId);
    const archivedAt = new Date().toISOString();
    const fileStem = isoToFsSafe(archivedAt);
    const dir = path.join(
      this.rootDir,
      ".swarm",
      "archive",
      "rejected",
      input.type,
    );
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${fileStem}-${input.proposalId}.json`);
    const payload: RejectedArchive = {
      archive: {
        schemaVersion: 1,
        kind: "rejected",
        type: input.type,
        archivedAt,
        decidedBy: input.decidedBy,
        reason: input.reason,
      },
      proposal: input.proposal,
      context: input.context,
    };
    writeFileSync(file, JSON.stringify(payload, null, 2), "utf-8");
    return { archivePath: file };
  }

  archiveRewoundChapters(input: RewoundArchiveInput): { archivePath: string } {
    const archivedAt = new Date().toISOString();
    const bucketName = isoToFsSafe(archivedAt);
    const bucket = path.join(
      this.rootDir,
      ".swarm",
      "archive",
      "rewound",
      bucketName,
    );
    const chaptersBucket = path.join(bucket, "chapters");
    mkdirSync(chaptersBucket, { recursive: true });

    // Manifest FIRST — it acts as a TX log so partial failures leave a record
    // of intent. If a subsequent rename fails, the manifest still tells the
    // operator which chapters were supposed to move.
    const manifest: RewoundManifest = {
      archive: {
        schemaVersion: 1,
        kind: "rewound",
        archivedAt,
        performedBy: input.performedBy,
      },
      rewind: {
        targetChapter: input.targetChapter,
        droppedChapters: input.droppedChapters.map((d) => d.chapter),
      },
    };
    writeFileSync(
      path.join(bucket, "manifest.json"),
      JSON.stringify(manifest, null, 2),
      "utf-8",
    );

    // Move each chapter dir via renameSync (atomic per dir on POSIX/NTFS
    // within same drive). If any rename fails, throw — leaving prior
    // successful moves + manifest in place for inspection.
    for (const drop of input.droppedChapters) {
      const dest = path.join(
        chaptersBucket,
        String(drop.chapter).padStart(PAD, "0"),
      );
      renameSync(drop.sourceDir, dest);
    }

    return { archivePath: bucket };
  }

  list(filter?: ArchiveStoreListFilter): readonly ArchiveIndexEntry[] {
    const entries: ArchiveIndexEntry[] = [];
    const archiveRoot = path.join(this.rootDir, ".swarm", "archive");
    if (!existsSync(archiveRoot)) return entries;

    // Rejected: archive/rejected/<type>/*.json
    // File name format: <fs-safe-iso>-<proposalId>.json
    // ISO ts in file name is YYYY-MM-DDTHH-MM-SS.fffZ (colons replaced by dashes).
    // We extract it and convert back to canonical (dashes after the date part → colons in time part)
    // for the archivedAt index field.
    const rejectedRoot = path.join(archiveRoot, "rejected");
    if (existsSync(rejectedRoot)) {
      for (const typeEntry of readdirSync(rejectedRoot, { withFileTypes: true })) {
        if (!typeEntry.isDirectory()) continue;
        if (!VALID_REJECTED_TYPES.has(typeEntry.name as RejectedArchiveType)) {
          // Unknown subdir under archive/rejected/ — skip (could be a stray
          // manual copy or a future archive type we don't yet recognize).
          // Skipping is the safe choice; the index doesn't claim to enumerate
          // unknown payloads.
          // allow-silent-fallback: unknown reject type — defensive skip, no event
          continue;
        }
        const type = typeEntry.name as RejectedArchiveType;
        const typeDir = path.join(rejectedRoot, typeEntry.name);
        for (const fileEntry of readdirSync(typeDir, { withFileTypes: true })) {
          if (!fileEntry.isFile() || !fileEntry.name.endsWith(".json")) continue;
          // File: <YYYY-MM-DDTHH-MM-SS.fffZ>-<proposalId>.json
          const stem = fileEntry.name.slice(0, -".json".length);
          // Match the FS-safe timestamp prefix: 4-2-2 T 2-2-2.fffZ then a dash separator
          const tsMatch = stem.match(
            /^(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:\.\d+)?Z?)-(.+)$/,
          );
          if (!tsMatch) continue;
          const fsSafeTs = tsMatch[1]!;
          const proposalId = tsMatch[2]!;
          // Convert back to canonical RFC 3339: dashes in the TIME part (after `T`) become colons.
          // Date part keeps dashes; time part HH-MM-SS becomes HH:MM:SS.
          const archivedAt = fsSafeToCanonicalIso(fsSafeTs);
          entries.push({
            kind: "rejected",
            type,
            archivedAt,
            proposalId,
            archivePath: path.join(typeDir, fileEntry.name),
          });
        }
      }
    }

    // Rewound: archive/rewound/<fs-safe-ts>/manifest.json
    const rewoundRoot = path.join(archiveRoot, "rewound");
    if (existsSync(rewoundRoot)) {
      for (const tsEntry of readdirSync(rewoundRoot, { withFileTypes: true })) {
        if (!tsEntry.isDirectory()) continue;
        const manifestPath = path.join(rewoundRoot, tsEntry.name, "manifest.json");
        if (!existsSync(manifestPath)) continue;
        try {
          const manifest = JSON.parse(
            readFileSync(manifestPath, "utf-8"),
          ) as RewoundManifest;
          entries.push({
            kind: "rewound",
            archivedAt: manifest.archive.archivedAt,
            targetChapter: manifest.rewind.targetChapter,
            archivePath: path.join(rewoundRoot, tsEntry.name),
          });
        } catch {
          // allow-silent-fallback: corrupt manifest still surfaces as a partial
          // index entry (no targetChapter); user inspects via read() which will
          // throw with the underlying JSON.parse error
          entries.push({
            kind: "rewound",
            archivedAt: fsSafeToCanonicalIso(tsEntry.name),
            archivePath: path.join(rewoundRoot, tsEntry.name),
          });
        }
      }
    }

    return entries.filter((e) => {
      if (filter?.kind && e.kind !== filter.kind) return false;
      if (filter?.type && e.type !== filter.type) return false;
      if (filter?.since && e.archivedAt < filter.since) return false;
      return true;
    });
  }

  read(archivePath: string): RejectedArchive | RewoundManifest {
    const archiveRoot = path.resolve(
      this.rootDir,
      ".swarm",
      "archive",
    );
    const resolved = path.resolve(archivePath);
    // Strict prefix check (with path separator) prevents bypass via prefix
    // collisions like /archive_evil.
    // Known gap: path.resolve() does NOT follow symlinks. If an attacker can
    // place a symlink inside archiveRoot pointing outside, this guard would
    // permit reading the target. Out-of-scope for v1 — the threat model
    // assumes the archive directory is not writable by adversarial parties
    // (it's a per-project .swarm/ folder owned by the user running Muses).
    if (
      resolved !== archiveRoot &&
      !resolved.startsWith(archiveRoot + path.sep)
    ) {
      throw new Error(
        `FileSystemArchiveStore.read: path outside the archive directory: ${archivePath}`,
      );
    }

    // Rewound bucket: directory containing manifest.json
    const manifestCandidate = path.join(resolved, "manifest.json");
    if (existsSync(manifestCandidate)) {
      return JSON.parse(readFileSync(manifestCandidate, "utf-8")) as RewoundManifest;
    }
    // Rejected: single JSON file
    if (resolved.endsWith(".json") && existsSync(resolved)) {
      return JSON.parse(readFileSync(resolved, "utf-8")) as RejectedArchive;
    }
    throw new Error(`FileSystemArchiveStore.read: not an archive entry: ${archivePath}`);
  }
}
