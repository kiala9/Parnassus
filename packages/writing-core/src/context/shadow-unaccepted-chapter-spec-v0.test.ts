import { describe, expect, it } from "vitest";
import { ChapterSpecArtifactV2Schema } from "@muses/writing-contracts";
import { sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import {
  SHADOW_NON_PERSISTING_WRITE_METHODS_V0,
  ShadowNonPersistingArtifactStoreV0,
} from "./shadow-non-persisting-store-v0.js";
import {
  SHADOW_UNACCEPTED_PROJECTION_AUTHORITY_V0,
  buildShadowUnacceptedChapterSpecProjectionV0,
} from "./shadow-unaccepted-chapter-spec-v0.js";

const fingerprint = (value: unknown) => sha256CanonicalJson(value as JsonValue);

function projection(chapterNumber: number, planner: string) {
  return buildShadowUnacceptedChapterSpecProjectionV0({
    bookId: "shadow-projection-book",
    chapterNumber,
    objective: `objective ${chapterNumber}`,
    plannerFingerprint: fingerprint({ planner }),
  });
}

describe("buildShadowUnacceptedChapterSpecProjectionV0", () => {
  it("produces a schema-valid artifact that is marked unaccepted everywhere", () => {
    const built = projection(3, "turn-a");
    expect(ChapterSpecArtifactV2Schema.safeParse(built.artifact).success).toBe(true);
    // Every authority string says "projection" so nothing downstream can read
    // this as an issued ChapterSpec revision.
    expect(built.artifact.revision.authority).toBe(SHADOW_UNACCEPTED_PROJECTION_AUTHORITY_V0);
    expect(built.artifact.planningInputSnapshot.authority)
      .toBe(SHADOW_UNACCEPTED_PROJECTION_AUTHORITY_V0);
  });

  it("declares the empty universe it actually projects", () => {
    const { artifact } = projection(3, "turn-a");
    // The projection resolves no dependencies, so it must claim none. A
    // required-ref match against legacy is agreement on "nothing required".
    expect(artifact.spec.beats).toEqual([]);
    expect(artifact.spec.codexUses).toEqual([]);
    expect(artifact.spec.expectedStateDeltas).toEqual([]);
  });

  it("tracks the planner turn and the chapter, so it is not a constant", () => {
    const base = projection(3, "turn-a");
    expect(projection(3, "turn-b").artifact.revision.contentHash)
      .not.toBe(base.artifact.revision.contentHash);
    expect(projection(4, "turn-a").artifact.revision.contentHash)
      .not.toBe(base.artifact.revision.contentHash);
  });
});

describe("ShadowNonPersistingArtifactStoreV0", () => {
  it("refuses every write", () => {
    const store = new ShadowNonPersistingArtifactStoreV0();
    for (const method of SHADOW_NON_PERSISTING_WRITE_METHODS_V0) {
      expect(() => (store[method] as (...args: unknown[]) => unknown)(undefined))
        .toThrow(/CONTRACT_EDGE_MISMATCH/);
    }
  });

  it("answers every read as absent", () => {
    const store = new ShadowNonPersistingArtifactStoreV0();
    expect(store.readReaderState("fact:anything")).toEqual({ state: "ABSENT" });
    expect(store.readArtifact("artifact:anything")).toEqual({ state: "ABSENT" });
    expect(store.readChapterArtifact(1)).toEqual({ state: "ABSENT" });
    expect(store.readChapterHead(1)).toEqual({ state: "ABSENT" });
    expect(store.readFormalJournalHead()).toEqual({ state: "ABSENT" });
    expect(store.readAuthorityBlob("sha256:none")).toEqual({ state: "ABSENT" });
  });
});
