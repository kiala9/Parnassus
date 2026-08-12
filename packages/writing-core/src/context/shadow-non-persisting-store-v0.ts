import type { Sha256 } from "@muses/writing-contracts";
import type { ArtifactCommitStoreV0 } from "./artifact-commit-v0.js";

/**
 * The artifact store a SHADOW dual run is given.
 *
 * Every read answers `ABSENT` and every write throws. A shadow run needs the
 * read seam only so the frozen-input build has something to ask for a pinned
 * reader-disclosure state; it must never be able to persist a byte or advance
 * a head, so the write methods are not "no-ops that succeed" — they fail loud.
 *
 * This store is deliberately never wrapped in a
 * `RuntimeOwnedArtifactCommitPersistenceV0` capability. The capability is the
 * thing the artifact-commit module treats as authority, and a shadow run has
 * no business holding one, so callers reach `readReaderState` directly.
 */
export class ShadowNonPersistingArtifactStoreV0 implements ArtifactCommitStoreV0 {
  private refuse(operation: string): never {
    throw Object.assign(
      new Error(`CONTRACT_EDGE_MISMATCH: SHADOW artifact store cannot ${operation}`),
      { code: "CONTRACT_EDGE_MISMATCH" as const },
    );
  }

  compareAndSetFormalJournalHead(): never {
    return this.refuse("advance a formal journal head");
  }

  compareAndSetPublicationGrant(): never {
    return this.refuse("write a publication grant");
  }

  compareAndSetAuthorityBlob(): never {
    return this.refuse("write an authority blob");
  }

  compareAndSetPending(): never {
    return this.refuse("write a pending artifact record");
  }

  atomicCommit(): never {
    return this.refuse("commit an artifact");
  }

  readFormalJournalHead(): { readonly state: "ABSENT" } {
    return Object.freeze({ state: "ABSENT" as const });
  }

  readAuthorityBlob(_key: Sha256): { readonly state: "ABSENT" } {
    return Object.freeze({ state: "ABSENT" as const });
  }

  readArtifact(_artifactId: string): { readonly state: "ABSENT" } {
    return Object.freeze({ state: "ABSENT" as const });
  }

  readReaderState(_factId: string): { readonly state: "ABSENT" } {
    return Object.freeze({ state: "ABSENT" as const });
  }

  readChapterArtifact(_chapterNumber: number): { readonly state: "ABSENT" } {
    return Object.freeze({ state: "ABSENT" as const });
  }

  readChapterHead(_chapterNumber: number): { readonly state: "ABSENT" } {
    return Object.freeze({ state: "ABSENT" as const });
  }
}

export const SHADOW_NON_PERSISTING_WRITE_METHODS_V0: readonly (keyof ArtifactCommitStoreV0)[] =
  Object.freeze([
    "compareAndSetFormalJournalHead",
    "compareAndSetPublicationGrant",
    "compareAndSetAuthorityBlob",
    "compareAndSetPending",
    "atomicCommit",
  ]);
