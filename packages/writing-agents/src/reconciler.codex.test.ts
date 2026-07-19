import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CodexStore,
  EventBus,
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

function emptyCandidates(): ExtractorOutput {
  return {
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
  };
}

function runtimeResponse(): string {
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
      notes: [],
    },
    rationale: "codex route",
  });
}

describe("ReconcilerAgent codex routing", () => {
  it("routes codex-owned character identity into codexOps when a store is present", async () => {
    const store = tmpStore();
    store.upsert({
      kind: "character",
      id: "codex:character:lin",
      name: "林",
      legacyKeys: ["characters/lin"],
      data: { role: "protagonist" },
    });
    const runtime = new MockAgentRuntime().onAgent("reconciler", () =>
      okResult(runtimeResponse()),
    );

    const proposal = await new ReconcilerAgent().invoke({
      chapterNumber: 3,
      candidates: emptyCandidates(),
      currentTruth: emptyRuntimeState(),
      codexStore: store,
    }, buildCtx(runtime));

    expect(proposal.codexOps).toHaveLength(1);
    expect(proposal.codexOps![0]).toMatchObject({
      type: "patch",
      id: "codex:character:lin",
      expectedVersion: expect.any(Number),
      patch: { kind: "character" },
    });
    const ops = (
      proposal.codexOps![0] as { patch: { ops: Array<{ op: string; field: string; value?: unknown }> } }
    ).patch.ops;
    expect(ops).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ op: "set", field: "name", value: "林惊蛰" }),
        expect.objectContaining({ op: "set", field: "data.currentLocation", value: "北境" }),
        expect.objectContaining({ op: "set", field: "data.currentState", value: "受伤" }),
      ]),
    );
    expect(proposal.jsonDelta.characterOps?.upsert[0]).toMatchObject({
      id: "lin",
      name: "林惊蛰",
      currentLocation: "北境",
      currentState: "受伤",
    });
  });

  it("omits codexOps entirely without a store", async () => {
    const runtime = new MockAgentRuntime().onAgent("reconciler", () =>
      okResult(runtimeResponse()),
    );

    const proposal = await new ReconcilerAgent().invoke({
      chapterNumber: 3,
      candidates: emptyCandidates(),
      currentTruth: emptyRuntimeState(),
    }, buildCtx(runtime));

    expect(proposal.codexOps).toBeUndefined();
    expect(proposal.codexOps ?? []).toEqual([]);
    expect(proposal.jsonDelta.characterOps?.upsert[0]).toMatchObject({
      id: "lin",
      name: "林惊蛰",
      currentLocation: "北境",
      currentState: "受伤",
    });
  });
});
