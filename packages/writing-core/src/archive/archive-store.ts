/**
 * ArchiveStore — durable record of every rejected proposal and rewound chapter.
 *
 * Companion to DecisionsLog (events index, append-only) and SnapshotStore
 * (live chapter state). This is the *payload* layer: when a proposal is
 * rejected or a chapter is rewound, the full payload (or chapter folder)
 * lands here so the user can inspect it later.
 *
 * Layout (per spec §3):
 *   <rootDir>/.swarm/archive/
 *     rejected/
 *       chapter-proposal/<isoTimestamp>-<proposalId>.json
 *       consolidation/<isoTimestamp>-<proposalId>.json
 *       book-bible/<isoTimestamp>-<proposalId>.json
 *     rewound/
 *       <isoTimestamp>/
 *         manifest.json
 *         chapters/NNNN/...  (verbatim moved folders)
 *
 * Failure policy (NoSilentFallback): every method throws on disk failure.
 * Callers (Pipeline.reject*, Pipeline.rewind) must NOT clear pending state
 * if the archive write fails — user can retry.
 */

import type {
  PipelinePhase,
  StatePatchProposal,
} from "@muses/writing-contracts";

export type RejectedArchiveType =
  | "chapter-proposal"
  | "consolidation"
  | "book-bible";

export interface RejectedArchive {
  readonly archive: {
    readonly schemaVersion: 1;
    readonly kind: "rejected";
    readonly type: RejectedArchiveType;
    readonly archivedAt: string;
    readonly decidedBy: string;
    readonly reason: string;
  };
  readonly proposal: StatePatchProposal;
  readonly context: {
    readonly bookId: string;
    readonly chapter: number;
    readonly phaseAtReject: PipelinePhase;
  };
}

export interface RewoundManifest {
  readonly archive: {
    readonly schemaVersion: 1;
    readonly kind: "rewound";
    readonly archivedAt: string;
    readonly performedBy: string;
  };
  readonly rewind: {
    readonly targetChapter: number;
    readonly droppedChapters: readonly number[];
  };
}

export interface ArchiveIndexEntry {
  readonly kind: "rejected" | "rewound";
  readonly type?: RejectedArchiveType;
  readonly archivedAt: string;
  readonly proposalId?: string;
  readonly targetChapter?: number;
  readonly archivePath: string;
}

export interface RejectedArchiveInput {
  readonly type: RejectedArchiveType;
  readonly proposalId: string;
  readonly decidedBy: string;
  readonly reason: string;
  readonly proposal: StatePatchProposal;
  readonly context: {
    readonly bookId: string;
    readonly chapter: number;
    readonly phaseAtReject: PipelinePhase;
  };
}

export interface RewoundArchiveInput {
  readonly performedBy: string;
  readonly targetChapter: number;
  readonly droppedChapters: ReadonlyArray<{
    readonly chapter: number;
    readonly sourceDir: string;
  }>;
}

export interface ArchiveStoreListFilter {
  readonly kind?: "rejected" | "rewound";
  readonly since?: string;
  readonly type?: RejectedArchiveType;
}

export interface ArchiveStore {
  archiveRejectedProposal(input: RejectedArchiveInput): { archivePath: string };
  archiveRewoundChapters(input: RewoundArchiveInput): { archivePath: string };
  list(filter?: ArchiveStoreListFilter): readonly ArchiveIndexEntry[];
  read(archivePath: string): RejectedArchive | RewoundManifest;
}

/**
 * NoopArchiveStore — default impl when caller hasn't wired archiving.
 *
 * Empty-string archivePath signals "no archive happened" — callers should
 * omit the `archivePath` field on emitted events when this is the case.
 */
export class NoopArchiveStore implements ArchiveStore {
  archiveRejectedProposal(_input: RejectedArchiveInput): { archivePath: string } {
    return { archivePath: "" };
  }
  archiveRewoundChapters(_input: RewoundArchiveInput): { archivePath: string } {
    return { archivePath: "" };
  }
  list(_filter?: ArchiveStoreListFilter): readonly ArchiveIndexEntry[] {
    return [];
  }
  read(_archivePath: string): RejectedArchive | RewoundManifest {
    throw new Error("NoopArchiveStore: nothing to read");
  }
}

/**
 * InMemoryArchiveStore — test fixture. Stores payloads in a Map keyed by
 * a synthetic `memory:<n>` path. Not suitable for production: data is lost
 * on process exit, and read() rejects unknown paths.
 */
export class InMemoryArchiveStore implements ArchiveStore {
  private readonly entries = new Map<
    string,
    {
      readonly entry: ArchiveIndexEntry;
      readonly payload: RejectedArchive | RewoundManifest;
    }
  >();
  private counter = 0;

  archiveRejectedProposal(input: RejectedArchiveInput): { archivePath: string } {
    const archivePath = `memory:rejected:${++this.counter}`;
    const archivedAt = new Date().toISOString();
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
    this.entries.set(archivePath, {
      entry: {
        kind: "rejected",
        type: input.type,
        archivedAt,
        proposalId: input.proposalId,
        archivePath,
      },
      payload,
    });
    return { archivePath };
  }

  archiveRewoundChapters(input: RewoundArchiveInput): { archivePath: string } {
    const archivePath = `memory:rewound:${++this.counter}`;
    const archivedAt = new Date().toISOString();
    const payload: RewoundManifest = {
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
    this.entries.set(archivePath, {
      entry: {
        kind: "rewound",
        archivedAt,
        targetChapter: input.targetChapter,
        archivePath,
      },
      payload,
    });
    return { archivePath };
  }

  list(filter?: ArchiveStoreListFilter): readonly ArchiveIndexEntry[] {
    const all = [...this.entries.values()].map((v) => v.entry);
    return all.filter((e) => {
      if (filter?.kind && e.kind !== filter.kind) return false;
      if (filter?.type && e.type !== filter.type) return false;
      if (filter?.since && e.archivedAt < filter.since) return false;
      return true;
    });
  }

  read(archivePath: string): RejectedArchive | RewoundManifest {
    const found = this.entries.get(archivePath);
    if (!found) {
      throw new Error(`InMemoryArchiveStore: no archive at ${archivePath}`);
    }
    return found.payload;
  }
}
