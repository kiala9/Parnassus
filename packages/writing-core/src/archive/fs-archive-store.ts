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
  mkdirSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type {
  ArchiveIndexEntry,
  ArchiveStore,
  ArchiveStoreListFilter,
  RejectedArchive,
  RejectedArchiveInput,
  RewoundArchiveInput,
  RewoundManifest,
} from "./archive-store.js";

export interface FileSystemArchiveStoreOptions {
  readonly rootDir: string;
}

/** Replace `:` with `-` in an ISO 8601 timestamp for Windows file name safety. */
function isoToFsSafe(iso: string): string {
  return iso.replace(/:/g, "-");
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
    this.rootDir = options.rootDir;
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

  archiveRewoundChapters(_input: RewoundArchiveInput): { archivePath: string } {
    throw new Error("FileSystemArchiveStore.archiveRewoundChapters: not yet implemented");
  }

  list(_filter?: ArchiveStoreListFilter): readonly ArchiveIndexEntry[] {
    throw new Error("FileSystemArchiveStore.list: not yet implemented");
  }

  read(_archivePath: string): RejectedArchive | RewoundManifest {
    throw new Error("FileSystemArchiveStore.read: not yet implemented");
  }
}
