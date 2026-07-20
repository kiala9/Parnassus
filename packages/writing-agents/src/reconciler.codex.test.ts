import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildNarrativeReadModel,
  CodexStore,
  EventBus,
  hashReconcilerEvidenceArtifact,
  hashReconcilerEvidenceSource,
  MockAgentRuntime,
  type AgentContext,
  type AgentRuntimeResult,
} from "@muses/writing-core";
import {
  CharacterSchema,
  emptyRuntimeState,
  type ResolvedRoute,
} from "@muses/writing-contracts";
import { ReconcilerAgent } from "./reconciler.js";
import type { ExtractorOutput } from "./extractor.js";

const dirs: string[] = [];
const CHAPTER_TEXT = "林惊蛰抵达北境。新客推门而入。";
const EVIDENCE_SOURCE_HASH = hashReconcilerEvidenceSource(CHAPTER_TEXT);

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmpStore(): CodexStore {
  const dir = mkdtempSync(join(tmpdir(), "reconciler-codex-"));
  dirs.push(dir);
  return CodexStore.load(dir);
}

function okResult(content: string): AgentRuntimeResult {
  return {
    content,
    sessionId: "reconciler-codex-test-session",
    tokens: { prompt: 1, completion: 1 },
  };
}

function buildCtx(runtime: MockAgentRuntime): AgentContext {
  const route: ResolvedRoute = {
    provider: "mock",
    model: "mock-model",
    temperature: 0.5,
    matched: true,
  };
  return {
    runtime,
    bus: new EventBus(),
    bookId: "book-reconciler-codex-test",
    chapter: 3,
    stage: "reconciling",
    route,
  };
}

function bindCandidates(candidates: ExtractorOutput): ExtractorOutput {
  const pool: Record<string, unknown> = { ...candidates };
  delete pool.rawResponse;
  delete pool.evidenceCatalog;
  delete pool.evidenceArtifactHash;
  return {
    ...candidates,
    evidenceArtifactHash: hashReconcilerEvidenceArtifact(
      pool,
      candidates.evidenceCatalog ?? [],
    ),
  };
}

function emptyCandidates(): ExtractorOutput {
  return bindCandidates({
    chapter: 3,
    characterActions: [],
    locationChanges: [],
    resourceChanges: [],
    relationshipChanges: [],
    emotionChanges: [],
    informationFlow: [],
    plotThreadActivity: [],
    timeMarkers: [],
    physicalState: [],
    temporalFacts: [],
    rawResponse: "{}",
    evidenceSourceHash: EVIDENCE_SOURCE_HASH,
  });
}

function runtimeResponse(codexMutations?: unknown[]): string {
  return JSON.stringify({
    chapter: 3,
    delta: {
      chapter: 3,
      characterOps: {
        upsert: [
          CharacterSchema.parse({
            id: "lin",
            name: "林惊蛰",
            role: "protagonist",
            aliases: [],
            tags: [],
            currentLocation: "北境",
            currentState: "受伤",
          }),
        ],
        remove: [],
      },
      summaryAppends: [],
      summaryConsolidations: [],
      notes: ["runtime continuity stays"],
    },
    ...(codexMutations ? { codexMutations } : {}),
    rationale: "codex route",
  });
}

function seededInput(store: CodexStore, candidates: ExtractorOutput) {
  const currentTruth = emptyRuntimeState();
  currentTruth.codexSeeded = true;
  return {
    chapterNumber: 3,
    candidates,
    currentTruth,
    codexStore: store,
    readModel: buildNarrativeReadModel({
      state: currentTruth,
      codexEntries: store.list(),
    }),
    trustedEvidenceSourceHash: EVIDENCE_SOURCE_HASH,
  };
}

function locationCandidates(): ExtractorOutput {
  return bindCandidates({
    ...emptyCandidates(),
    locationChanges: [
      {
        character: "林惊蛰",
        from: "山门",
        to: "北境",
        evidenceQuote: "林惊蛰抵达北境",
      },
    ],
    evidenceCatalog: [
      {
        ref: "locationChanges/0",
        category: "locationChanges",
        index: 0,
        quote: "林惊蛰抵达北境",
      },
    ],
  });
}

describe("ReconcilerAgent typed codex emission", () => {
  it("emits resolved evidence-bearing intents and strips Codex-owned runtime buckets", async () => {
    const store = tmpStore();
    const existing = store.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林惊蛰",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist", currentLocation: "山门" },
    });
    const runtime = new MockAgentRuntime().onAgent("reconciler", () =>
      okResult(runtimeResponse([
        {
          action: "update",
          kind: "character",
          target: "林惊蛰",
          patch: {
            kind: "character",
            ops: [{ op: "set", field: "data.currentLocation", value: "北境" }],
          },
          evidence: { refs: ["locationChanges/0"] },
        },
      ])),
    );

    const proposal = await new ReconcilerAgent().invoke(
      seededInput(store, locationCandidates()),
      buildCtx(runtime),
    );

    expect(proposal.codexOps).toBeUndefined();
    expect(proposal.codexEmission?.intents).toHaveLength(1);
    expect(proposal.codexEmission?.intents[0]).toMatchObject({
      action: "update",
      id: "codex:character:lin",
      expectedVersion: existing.version,
      baseVersion: existing.version,
      sourceChapter: 3,
      patch: {
        kind: "character",
        ops: [{ op: "set", field: "data.currentLocation", value: "北境" }],
      },
      evidence: {
        refs: ["locationChanges/0"],
        field: "data.currentLocation",
        base: "山门",
        proposed: "北境",
      },
    });
    expect(proposal.jsonDelta.characterOps).toBeUndefined();
    expect(proposal.jsonDelta.hookOps).toBeUndefined();
    expect(proposal.jsonDelta.secretOps).toBeUndefined();
    expect(proposal.jsonDelta.notes).toEqual(["runtime continuity stays"]);
    // Invoke is read-only: policy/approval owns all future canonical writes.
    expect(store.get(existing.id)).toEqual(existing);
  });

  it("emits an explicit empty envelope for a seeded legacy response with no codexMutations", async () => {
    const store = tmpStore();
    store.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林惊蛰",
      data: { role: "protagonist" },
    });
    const runtime = new MockAgentRuntime().onAgent("reconciler", () =>
      okResult(runtimeResponse()),
    );

    const proposal = await new ReconcilerAgent().invoke(
      seededInput(store, emptyCandidates()),
      buildCtx(runtime),
    );

    expect(proposal.codexOps).toBeUndefined();
    expect(proposal.codexEmission).toEqual({
      intents: [],
      draftProposals: [],
      diagnostics: [
        expect.objectContaining({
          code: "unsupported_change",
          message: expect.stringMatching(/legacy Codex-owned runtime changes/),
        }),
      ],
    });
    expect(proposal.jsonDelta.characterOps).toBeUndefined();
    expect(proposal.jsonDelta.notes).toEqual(["runtime continuity stays"]);
  });

  it("keeps the V1 compatibility runtime delta when the book is not seeded", async () => {
    const store = tmpStore();
    const currentTruth = emptyRuntimeState();
    const runtime = new MockAgentRuntime().onAgent("reconciler", () =>
      okResult(runtimeResponse()),
    );

    const proposal = await new ReconcilerAgent().invoke({
      chapterNumber: 3,
      candidates: emptyCandidates(),
      currentTruth,
      codexStore: store,
      readModel: buildNarrativeReadModel({
        state: currentTruth,
        codexEntries: store.list(),
      }),
    }, buildCtx(runtime));

    expect(proposal.codexOps).toBeUndefined();
    expect(proposal.codexEmission).toBeUndefined();
    expect(proposal.jsonDelta.characterOps?.upsert[0]).toMatchObject({
      id: "lin",
      name: "林惊蛰",
      currentLocation: "北境",
      currentState: "受伤",
    });
  });

  it("fails loud without readModel even when the book is not seeded", async () => {
    const store = tmpStore();
    const runtime = new MockAgentRuntime().onAgent("reconciler", () =>
      okResult(runtimeResponse()),
    );

    await expect(
      new ReconcilerAgent().invoke({
        chapterNumber: 3,
        candidates: emptyCandidates(),
        currentTruth: emptyRuntimeState(),
        codexStore: store,
      }, buildCtx(runtime)),
    ).rejects.toThrow(/resolveChars: readModel not provided/);
  });

  it("keeps new characters in pending draft proposals and never writes the store", async () => {
    const store = tmpStore();
    const currentTruth = emptyRuntimeState();
    currentTruth.codexSeeded = true;
    const candidates = bindCandidates({
      ...emptyCandidates(),
      characterActions: [
        {
          character: "新客",
          role: "minor",
          action: "登场",
          evidenceQuote: "新客推门而入",
        },
      ],
      evidenceCatalog: [
        {
          ref: "characterActions/0",
          category: "characterActions",
          index: 0,
          quote: "新客推门而入",
        },
      ],
    });
    const runtime = new MockAgentRuntime().onAgent("reconciler", () =>
      okResult(runtimeResponse([
        {
          action: "create",
          entry: {
            kind: "character",
            name: "新客",
            data: { role: "minor" },
          },
          evidence: { refs: ["characterActions/0"] },
        },
      ])),
    );

    const proposal = await new ReconcilerAgent().invoke(
      seededInput(store, candidates),
      buildCtx(runtime),
    );

    expect(proposal.codexEmission?.intents).toEqual([]);
    expect(proposal.codexEmission?.draftProposals).toHaveLength(1);
    expect(proposal.codexEmission?.draftProposals[0]).toMatchObject({
      bookId: "book-reconciler-codex-test",
      status: "pending",
      intents: [
        {
          action: "create",
          entry: {
            kind: "character",
            name: "新客",
            status: "draft",
            source: "reconciler",
            sourceChapter: 3,
          },
        },
      ],
    });
    expect(store.list()).toEqual([]);
    expect(proposal.jsonDelta.characterOps).toBeUndefined();
  });
});
