import { describe, expect, it } from "vitest";

import {
  ArtifactCommitEnvelopeV0Schema,
  ArtifactCommitPayloadV0Schema,
  ArtifactLifecycleStateV0Schema,
  ArtifactPendingRecordV0Schema,
  ArtifactPendingRecordV1Schema,
  ArtifactPendingRecordV2Schema,
  ArtifactCommitPayloadV2Schema,
  CommittedArtifactReceiptV0Schema,
} from "./milestone1-artifact-commit.js";

const HASH = `sha256:${"a".repeat(64)}`;
const identity = {
  artifactId: "draft-1", draftContentHash: HASH, executionContextId: HASH,
  sourceBundleHash: HASH, sourceAgentContextId: HASH, producerContextHash: HASH,
};
const revision = { authority: "test", artifactId: "spec-1", revision: "r1", contentHash: HASH };

describe("M1 artifact commit contracts", () => {
  it("keeps lifecycle and structural receipts strict", () => {
    expect(ArtifactLifecycleStateV0Schema.options).toEqual(["PENDING", "COMMITTED"]);
    expect(ArtifactPendingRecordV0Schema.safeParse({
      schemaVersion: "artifact-pending-v0", artifactId: "draft-1", chapterSpecArtifactId: "spec-1",
      chapterNumber: 1, lifecycle: "PENDING", draftContentHash: HASH, boundDraftIdentity: identity,
      intendedArtifactCommitHash: HASH,
      sourceDependency: null,
      expectedChapterHead: null,
    }).success).toBe(true);
    expect(ArtifactPendingRecordV1Schema.safeParse({
      schemaVersion: "artifact-pending-v1", artifactId: "draft-1", chapterSpecArtifactId: "spec-1",
      chapterSpecRevision: revision, manuscriptSnapshotRevision: { ...revision, artifactId: "manuscript-1" },
      publicationAuthorityHash: HASH, chapterNumber: 1, lifecycle: "PENDING", draftContentHash: HASH,
      boundDraftIdentity: identity, intendedArtifactCommitHash: HASH, sourceDependency: null, expectedChapterHead: null,
    }).success).toBe(true);
    expect(ArtifactPendingRecordV2Schema.safeParse({
      schemaVersion: "artifact-pending-v2", artifactId: "draft-1", chapterSpecArtifactId: "spec-1",
      chapterSpecRevision: revision, manuscriptSnapshotRevision: { ...revision, artifactId: "manuscript-1" },
      publicationGrantHash: HASH, chapterNumber: 1, lifecycle: "PENDING", draftContentHash: HASH,
      boundDraftIdentity: identity, intendedArtifactCommitHash: HASH, sourceDependency: null, expectedChapterHead: null,
    }).success).toBe(true);
    expect(ArtifactPendingRecordV0Schema.safeParse({
      schemaVersion: "artifact-pending-v0", artifactId: "draft-1", chapterSpecArtifactId: "spec-1",
      chapterSpecRevision: revision, manuscriptSnapshotRevision: revision, chapterNumber: 1, lifecycle: "PENDING",
      draftContentHash: HASH, boundDraftIdentity: identity, intendedArtifactCommitHash: HASH, sourceDependency: null, expectedChapterHead: null,
    }).success).toBe(false);
    expect(CommittedArtifactReceiptV0Schema.safeParse({
      status: "COMMITTED", artifactId: "draft-1", artifactCommitHash: HASH,
      draftContentHash: HASH, executionContextId: HASH, authority: "forbidden",
    }).success).toBe(false);
  });

  it("requires a self-hash-free payload nested under one envelope hash", () => {
    expect("artifactCommitHash" in ArtifactCommitPayloadV0Schema.shape).toBe(false);
    expect("artifactCommitHash" in ArtifactCommitPayloadV2Schema.shape).toBe(false);
  });
});
