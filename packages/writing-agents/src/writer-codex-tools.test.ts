import { describe, expect, it } from "vitest";
import type {
  AgentContext,
  AgentRuntime,
  AgentRuntimeRequest,
  AgentRuntimeResult,
  FinalizedEmergencyPrompt,
  FrozenRequiredProjection,
  Tool,
} from "@muses/writing-core";
import {
  EventBus,
  estimatePhase1RequiredProjectionTokens,
  frozenRequiredProjectionHash,
  PHASE1_REQUIRED_PROJECTION_RENDERERS,
  PHASE1_REQUIRED_PROJECTION_RENDERER_VERSION,
  phase1RequiredContextHash,
  sha256CanonicalJson,
  verifyEmergencyContextReceipt,
} from "@muses/writing-core";
import { WriterAgent, type WriterInput } from "./writer.js";

const TOOLS: readonly Tool[] = [
  {
    name: "search_codex",
    description: "Search visible Codex entries.",
    parameters: { type: "object", properties: {} } as never,
  },
  {
    name: "read_codex_entry",
    description: "Read one visible Codex entry.",
    parameters: { type: "object", properties: {} } as never,
  },
];

const COMPLETE = [
  "=== CHAPTER_TITLE ===",
  "夜行",
  "=== CHAPTER_CONTENT ===",
  "夜色压住长街，沈砚循着雨水里的脚印走进旧巷。",
  "=== CHAPTER_END ===",
].join("\n");

function projection(
  refId = "codex:character:shen",
  currentState = "沈砚必须在雨夜进入旧巷",
): FrozenRequiredProjection {
  const canonical = {
    kind: "character",
    name: refId,
    role: "protagonist",
    currentState,
  } as const;
  const unpinned = {
    refId,
    sourceRevision: {
      authority: "CODEX",
      artifactId: refId,
      revision: "3",
      contentHash: sha256CanonicalJson(canonical),
    },
    projectionPayload: canonical,
    projectionRendererVersion: PHASE1_REQUIRED_PROJECTION_RENDERER_VERSION,
  };
  return {
    ...unpinned,
    frozenProjectionHash: frozenRequiredProjectionHash(unpinned),
  };
}

function input(required: readonly FrozenRequiredProjection[] = [projection()]): WriterInput {
  const requiredTokens = required.reduce((total, item) =>
    total + estimatePhase1RequiredProjectionTokens(
      PHASE1_REQUIRED_PROJECTION_RENDERERS[item.projectionRendererVersion]!(
        item.projectionPayload,
      ),
    ), 0);
  const tokenStats = {
    policyVersion: "phase-1-required-codex-char-2.5-v1" as const,
    requiredTokens,
    limitTokens: 3_000,
  };
  return {
    context: {
      contextPackage: {
        plan: { frontmatter: { chapter: 1 } },
        recentSummaries: [],
        relevantHooks: [],
        relevantCharacters: [],
        relevantRoles: [],
        relevantFacts: [],
        relevantWorldRules: [],
        relevantCheats: [],
        openingContractTasks: [],
      },
      ruleStack: { hard: [], soft: [], diagnostic: [], styleSpec: [] },
      styleAnchors: [],
      phase1RequiredContext: {
        requiredProjections: required,
        tokenStats,
        requiredProjectionSetHash: phase1RequiredContextHash(required, tokenStats),
      },
    } as never,
    memo: "沈砚进入旧巷",
    targetWords: 10,
  };
}

function result(content: string, stopReason?: string): AgentRuntimeResult {
  return {
    content,
    sessionId: "writer-tool-free",
    tokens: { prompt: 10, completion: 20 },
    ...(stopReason ? { stopReason } : {}),
  } as AgentRuntimeResult;
}

function harness(replies: readonly AgentRuntimeResult[]) {
  const requests: AgentRuntimeRequest[] = [];
  let executedTools = 0;
  const runtime: AgentRuntime = {
    async execute(request) {
      requests.push(request);
      return replies[Math.min(requests.length - 1, replies.length - 1)]!;
    },
    async stream() {
      throw new Error("unexpected stream call");
    },
  };
  const ctx: AgentContext = {
    runtime,
    bus: new EventBus(),
    bookId: "book-1",
    chapter: 1,
    stage: "writing",
    route: {
      matched: true,
      provider: "mock",
      model: "mock-model",
      temperature: 0.5,
    },
    toolHost: {
      attemptId: "writer-tool-free-1",
      draft: {
        chapter: 1,
        attemptId: "writer-tool-free-1",
        revision: "readonly",
        text: "",
        path: "",
      },
      tools: TOOLS,
      async executeTool() {
        executedTools += 1;
        return { ok: true, content: "must not execute" };
      },
    },
  };
  return { ctx, requests, executedTools: () => executedTools };
}

describe("Writer Phase -1 tool closure", () => {
  it("makes exactly one initial prose request with no tools or READY_TO_WRITE round", async () => {
    const h = harness([result(COMPLETE)]);
    const output = await new WriterAgent().invoke(input(), h.ctx);

    expect(output.chapterTitle).toBe("夜行");
    expect(h.requests).toHaveLength(1);
    expect(h.requests[0]!.tools).toBeUndefined();
    expect(h.requests[0]!.messages.map((message) => message.content).join("\n"))
      .not.toContain("READY_TO_WRITE");
    expect(h.executedTools()).toBe(0);
  });

  it("injects the required Chinese projection and returns a verifiable receipt", async () => {
    const required = [projection()];
    const h = harness([result(COMPLETE)]);
    const output = await new WriterAgent().invoke(input(required), h.ctx);
    const finalPrompt = h.requests[0]!.messages[1]!.content;

    expect(finalPrompt).toContain("沈砚必须在雨夜进入旧巷");
    expect(finalPrompt).toContain("Phase -1 必需 Codex 上下文");
    expect(verifyEmergencyContextReceipt(
      finalPrompt,
      output.emergencyContextReceipt,
      required,
      PHASE1_REQUIRED_PROJECTION_RENDERERS,
    )).toEqual({ ok: true });
  });

  it("blocks a tampered final prompt before runtime dispatch", async () => {
    class TamperedWriter extends WriterAgent {
      protected override buildEmergencyPrompt(writerInput: WriterInput): FinalizedEmergencyPrompt {
        const valid = super.buildEmergencyPrompt(writerInput);
        return { ...valid, finalPrompt: `${valid.finalPrompt}\nTAMPERED` };
      }
    }
    const h = harness([result(COMPLETE)]);

    await expect(new TamperedWriter().invoke(input(), h.ctx)).rejects.toMatchObject({
      code: "EMERGENCY_RECEIPT_MISMATCH",
    });
    expect(h.requests).toHaveLength(0);
    expect(h.executedTools()).toBe(0);
  });

  it("blocks required projection mutations before runtime, including JSON checkpoints", async () => {
    const cases: Array<{
      readonly label: string;
      readonly mutate: (writerInput: WriterInput) => WriterInput;
    }> = [
      {
        label: "payload",
        mutate(writerInput) {
          const cloned = structuredClone(writerInput);
          const required = cloned.context.phase1RequiredContext!.requiredProjections[0]!;
          (required.projectionPayload as { currentState: string }).currentState = "TAMPERED_PAYLOAD";
          return cloned;
        },
      },
      {
        label: "source revision",
        mutate(writerInput) {
          const cloned = structuredClone(writerInput);
          const required = cloned.context.phase1RequiredContext!.requiredProjections[0]!;
          (required.sourceRevision as { revision: string }).revision = "tampered-revision";
          return cloned;
        },
      },
      {
        label: "renderer",
        mutate(writerInput) {
          const cloned = structuredClone(writerInput);
          const required = cloned.context.phase1RequiredContext!.requiredProjections[0]!;
          (required as { projectionRendererVersion: string }).projectionRendererVersion =
            "tampered-renderer";
          return cloned;
        },
      },
      {
        label: "JSON checkpoint payload",
        mutate(writerInput) {
          const persisted = JSON.parse(JSON.stringify(writerInput)) as WriterInput;
          const required = persisted.context.phase1RequiredContext!.requiredProjections[0]!;
          (required.projectionPayload as { currentState: string }).currentState =
            "TAMPERED_PERSISTED_PAYLOAD";
          return persisted;
        },
      },
    ];

    for (const testCase of cases) {
      const h = harness([result(COMPLETE)]);
      await expect(
        new WriterAgent().invoke(testCase.mutate(input()), h.ctx),
        testCase.label,
      ).rejects.toMatchObject({ code: "EMERGENCY_RECEIPT_MISMATCH" });
      expect(h.requests, testCase.label).toHaveLength(0);
      expect(h.executedTools(), testCase.label).toBe(0);
    }
  });

  it("rejects persisted exact-set and token-stat mutations before runtime", async () => {
    const baseInput = input();
    const roundTrip = (): WriterInput =>
      JSON.parse(JSON.stringify(baseInput)) as WriterInput;
    const invalid: WriterInput[] = [];

    const deleted = roundTrip();
    (deleted.context.phase1RequiredContext!.requiredProjections as FrozenRequiredProjection[])
      .splice(0, 1);
    invalid.push(deleted);

    const added = roundTrip();
    (added.context.phase1RequiredContext!.requiredProjections as FrozenRequiredProjection[])
      .push(projection("codex:character:extra", "额外上下文"));
    invalid.push(added);

    const duplicate = roundTrip();
    (duplicate.context.phase1RequiredContext!.requiredProjections as FrozenRequiredProjection[])
      .push(structuredClone(duplicate.context.phase1RequiredContext!.requiredProjections[0]!));
    invalid.push(duplicate);

    const substituted = roundTrip();
    (substituted.context.phase1RequiredContext!.requiredProjections as FrozenRequiredProjection[])[0] =
      projection("codex:character:substitute", "替换上下文");
    invalid.push(substituted);

    const requiredTokens = roundTrip();
    (requiredTokens.context.phase1RequiredContext!.tokenStats as { requiredTokens: number })
      .requiredTokens += 1;
    invalid.push(requiredTokens);

    const policy = roundTrip();
    (policy.context.phase1RequiredContext!.tokenStats as { policyVersion: string })
      .policyVersion = "stale-policy";
    invalid.push(policy);

    const limit = roundTrip();
    (limit.context.phase1RequiredContext!.tokenStats as { limitTokens: number })
      .limitTokens += 1;
    invalid.push(limit);

    const missingPin = roundTrip();
    delete (missingPin.context.phase1RequiredContext as unknown as {
      requiredProjectionSetHash?: string;
    }).requiredProjectionSetHash;
    invalid.push(missingPin);

    const presentUndefined = roundTrip();
    (presentUndefined.context as unknown as { phase1RequiredContext: undefined })
      .phase1RequiredContext = undefined;
    invalid.push(presentUndefined);

    for (const writerInput of invalid) {
      const h = harness([result(COMPLETE)]);
      await expect(new WriterAgent().invoke(writerInput, h.ctx)).rejects.toMatchObject({
        code: "EMERGENCY_RECEIPT_MISMATCH",
      });
      expect(h.requests).toHaveLength(0);
      expect(h.executedTools()).toBe(0);
    }
  });

  it("accepts deterministic reordering and a correctly pinned present empty context", async () => {
    const reordered = JSON.parse(JSON.stringify(input([
      projection("codex:character:a", "甲"),
      projection("codex:character:b", "乙"),
    ]))) as WriterInput;
    (reordered.context.phase1RequiredContext!.requiredProjections as FrozenRequiredProjection[])
      .reverse();
    const reorderedHarness = harness([result(COMPLETE)]);
    const reorderedOutput = await new WriterAgent().invoke(reordered, reorderedHarness.ctx);
    expect(reorderedHarness.requests).toHaveLength(1);
    expect(reorderedOutput.emergencyContextReceipt.requiredRefs.map((item) => item.refId))
      .toEqual(["codex:character:a", "codex:character:b"]);

    const emptyHarness = harness([result(COMPLETE)]);
    const emptyOutput = await new WriterAgent().invoke(input([]), emptyHarness.ctx);
    expect(emptyHarness.requests).toHaveLength(1);
    expect(emptyOutput.emergencyContextReceipt.requiredRefs).toEqual([]);
  });

  it("reuses required context for length continuation and keeps every request tool-free", async () => {
    const partial = [
      "=== CHAPTER_TITLE ===",
      "夜行",
      "=== CHAPTER_CONTENT ===",
      "夜色压住长街，沈砚",
    ].join("\n");
    const h = harness([
      result(partial, "length"),
      result("循着雨水里的脚印走进旧巷。\n=== CHAPTER_END ==="),
    ]);

    const output = await new WriterAgent().invoke(input(), h.ctx);
    expect(output.chapterText).toContain("走进旧巷");
    expect(h.requests).toHaveLength(2);
    expect(h.requests.every((request) => request.tools === undefined)).toBe(true);
    expect(h.requests[0]!.messages[1]!.content).toContain("沈砚必须在雨夜进入旧巷");
    expect(h.requests[1]!.messages[1]!.content).toBe(h.requests[0]!.messages[1]!.content);
    expect(h.executedTools()).toBe(0);
  });
});
