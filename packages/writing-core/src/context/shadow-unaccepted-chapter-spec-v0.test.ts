import { describe, expect, it } from "vitest";
import { ChapterSpecArtifactV2Schema, CodexEntrySchema, type CodexEntry } from "@muses/writing-contracts";
import { sha256CanonicalJson, type JsonValue } from "./canonical-json.js";
import { surfaceProjectionRegistrySnapshotV0 } from "./surface-projector-v0.js";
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

const cheatEntry = (overrides: Record<string, unknown> = {}): CodexEntry =>
  CodexEntrySchema.parse({
    id: "codex:cheat:scalar",
    name: "天演外挂",
    version: 3,
    createdAt: "2026-08-09T00:00:00.000Z",
    updatedAt: "2026-08-09T00:00:00.000Z",
    kind: "cheat",
    data: { cheatType: "system", maxLevel: 10, abilities: [], usageConstraints: [] },
    ...overrides,
  });

const characterEntry = (): CodexEntry =>
  CodexEntrySchema.parse({
    id: "codex:character:lin",
    name: "林",
    version: 1,
    createdAt: "2026-08-09T00:00:00.000Z",
    updatedAt: "2026-08-09T00:00:00.000Z",
    kind: "character",
    data: { role: "protagonist", currentLocation: "山门" },
  });

function projectionOf(
  declaredRequiredCodexRefs: readonly string[],
  entries: readonly CodexEntry[],
) {
  return buildShadowUnacceptedChapterSpecProjectionV0({
    bookId: "shadow-projection-book",
    chapterNumber: 3,
    objective: "objective 3",
    plannerFingerprint: fingerprint({ planner: "turn-a" }),
    declaredRequiredCodexRefs,
    resolveCodexEntry: (entityId) => entries.find((entry) => entry.id === entityId),
  });
}

describe("outline-derived CodexUse projection", () => {
  it("carries the outline-declared scalar cheat as a real bound CodexUse", () => {
    const entry = cheatEntry();
    const { artifact } = projectionOf([entry.id], [entry]);
    expect(artifact.spec.codexUses).toMatchObject([{
      entityId: entry.id,
      profile: "CONSTRAIN",
      surfaceIntent: "EXPLICIT",
      required: true,
    }]);
    const beat = artifact.spec.beats[0]!;
    expect(beat.required).toBe(true);
    expect(beat.dependency).toMatchObject({
      kind: "BOUND",
      codexUseIds: [artifact.spec.codexUses[0]!.useId],
    });
    // The claim schema is the code-owned scalar registry entry, not invented.
    const scalar = surfaceProjectionRegistrySnapshotV0().entries
      .find((candidate) => candidate.predicateSchemaId === "m1.scalar.number")!;
    expect(beat.proofCriteria).toMatchObject([{
      claimSchemaId: scalar.claimSchemaId,
      claimSchemaVersion: scalar.claimSchemaVersion,
      // Read this as tautological, never as evidence: the expectation is copied
      // from the very entry the requirement resolves against.
      expected: 10,
    }]);
  });

  it("projects nothing for a ref the M1 slice cannot express, instead of guessing", () => {
    // A character entry is a legitimate legacy required ref, and the M1 compiler
    // has no way to express it. The projection must not invent a CodexUse for
    // it — the required-ref divergence is the honest report.
    const entry = characterEntry();
    const { artifact } = projectionOf([entry.id], [entry]);
    expect(artifact.spec.codexUses).toEqual([]);
    expect(artifact.spec.beats).toEqual([]);
  });

  it("projects nothing for a cheat outside the maxLevel closed world", () => {
    const entry = cheatEntry({ revealChapter: 9 });
    expect(projectionOf([entry.id], [entry]).artifact.spec.codexUses).toEqual([]);
  });

  it("projects nothing when the declared ref no longer resolves", () => {
    expect(projectionOf(["codex:cheat:gone"], []).artifact.spec.codexUses).toEqual([]);
  });

  it("projects nothing for more than one declared ref, which V0 cannot carry", () => {
    // Pinned as an expressiveness limit, not as agreement evidence.
    const entry = cheatEntry();
    const other = cheatEntry({ id: "codex:cheat:second" });
    expect(projectionOf([entry.id, other.id], [entry, other]).artifact.spec.codexUses)
      .toEqual([]);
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
