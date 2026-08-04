import { describe, expect, it, vi } from "vitest";
import {
  emptyRuntimeState,
  type RouterConfig,
} from "@muses/writing-contracts";
import type { CodexStore } from "../codex/fs-codex-store.js";
import { EventBus } from "../events/event-bus.js";
import { MockAgentRuntime } from "../llm/pi-mock.js";
import { Router } from "../routing/router.js";
import { InMemorySnapshotStore } from "../snapshot/snapshot-store.js";
import { AgentRegistry } from "./agent-registry.js";
import { Pipeline } from "./pipeline.js";

const synopsisV3Result = {
  schemaVersion: 3 as const,
  worksetBinding: {
    compilerVersion: "synopsis-workset@3.0.0",
    sourceRevisionRefs: ["book:book-g", "draft:1:revision:1"],
    worksetDigest: "sha256:workset",
  },
  candidates: (["A", "B", "C"] as const).map((id, index) => ({
    id,
    text: `Synopsis candidate ${id}`,
    focusOrder: [`ref:${index}:title`],
    coverage: {
      titleExplanation: { quote: `title ${id}`, itemRefs: [`ref:${index}:title`] },
      crisis: { quote: `crisis ${id}`, itemRefs: [`ref:${index}:crisis`] },
      cheatMechanism: { quote: `cheat ${id}`, itemRefs: [`ref:${index}:cheat`] },
      hook: { quote: `hook ${id}`, itemRefs: [`ref:${index}:hook`] },
    },
  })) as [
    {
      id: "A";
      text: string;
      focusOrder: string[];
      coverage: Record<string, { quote: string; itemRefs: string[] }>;
    },
    {
      id: "B";
      text: string;
      focusOrder: string[];
      coverage: Record<string, { quote: string; itemRefs: string[] }>;
    },
    {
      id: "C";
      text: string;
      focusOrder: string[];
      coverage: Record<string, { quote: string; itemRefs: string[] }>;
    },
  ],
};

function blockedError(): Error {
  return Object.assign(new Error("book generation blocked: migration incomplete"), {
    code: "generation_blocked" as const,
    bookId: "book-g",
    blockers: [{ code: "migration_pending", message: "needs input" }],
  });
}

function fakeCodexStore(getBlocked: () => boolean): CodexStore {
  return {
    listReadinessBlockers: () =>
      getBlocked()
        ? [
            {
              code: "generation_blocked" as const,
              message: "forensic corrupt retained",
            },
            {
              code: "forensic_retained" as const,
              message: "forensic corrupt retained",
            },
          ]
        : [],
  } as unknown as CodexStore;
}

function makePipeline(options?: {
  readonly guard?: () => void;
  readonly codexStore?: CodexStore;
  readonly initialChapter?: number;
}) {
  const registry = new AgentRegistry();
  const architectInvoke = vi.fn(async () => ({
    storyFrame: "story",
    volumeMap: "volume",
    roles: "roles",
    bookRules: "rules",
    pendingHooks: "hooks",
  }));
  const architectStreaming = vi.fn(async () => ({ ok: true }));
  registry.register({
    name: "architect",
    invoke: architectInvoke,
    invokeStreaming: architectStreaming,
  } as never);
  const synopsisInvoke = vi.fn(async () => synopsisV3Result);
  registry.register({ name: "synopsis", invoke: synopsisInvoke } as never);
  const plannerInvoke = vi.fn(async () => ({ memo: "plan" }));
  registry.register({ name: "planner", invoke: plannerInvoke } as never);
  const reviewerInvoke = vi.fn(async () => ({ passed: true }));
  registry.register({ name: "foundation-reviewer", invoke: reviewerInvoke } as never);

  const router = new Router({
    schemaVersion: 2,
    agents: {
      synopsis: {
        models: [{
          id: "synopsis-primary",
          provider: "copy-provider",
          model: "copy-model",
          primary: true,
          tags: [],
          temperature: 0.9,
        }],
      },
    },
    defaults: { provider: "mock", model: "mock-model", temperature: 0.7 },
  } satisfies RouterConfig);

  const pipeline = new Pipeline({
    bookId: "book-g",
    initialState: emptyRuntimeState(),
    initialChapter: options?.initialChapter,
    bus: new EventBus(),
    router,
    registry,
    runtime: new MockAgentRuntime(),
    snapshotStore: new InMemorySnapshotStore(),
    ...(options?.guard !== undefined
      ? { generationReadinessGuard: options.guard }
      : {}),
    ...(options?.codexStore !== undefined
      ? { codexStore: options.codexStore }
      : {}),
  });

  return {
    pipeline,
    architectInvoke,
    architectStreaming,
    synopsisInvoke,
    plannerInvoke,
    reviewerInvoke,
  };
}

describe("Pipeline generationReadinessGuard", () => {
  it("absent guard preserves beginChapter / skipPlanning behavior", () => {
    const { pipeline } = makePipeline();
    expect(() => pipeline.beginChapter(1)).not.toThrow();
    expect(pipeline.chapter()).toBe(1);
    expect(pipeline.phase()).toBe("idle");
  });

  it("propagates blocked error from live host guard", () => {
    const guard = vi.fn(() => {
      throw blockedError();
    });
    const { pipeline } = makePipeline({ guard });
    expect(() => pipeline.beginChapter(1)).toThrow(/book generation blocked/i);
    expect(guard).toHaveBeenCalled();
  });

  it("beginChapter does not mutate phase/chapter when host blocked", () => {
    const { pipeline } = makePipeline({
      guard: () => {
        throw blockedError();
      },
    });
    expect(pipeline.phase()).toBe("idle");
    expect(pipeline.chapter()).toBe(0);
    expect(() => pipeline.beginChapter(3)).toThrow(/generation blocked/i);
    expect(pipeline.phase()).toBe("idle");
    expect(pipeline.chapter()).toBe(0);
  });

  it("skipPlanning does not transition when host blocked", () => {
    const { pipeline } = makePipeline({
      guard: () => {
        throw blockedError();
      },
    });
    expect(() => pipeline.skipPlanning(2)).toThrow(/generation blocked/i);
    expect(pipeline.phase()).toBe("idle");
    expect(pipeline.chapter()).toBe(0);
  });

  it("createBook rejects before architect invoke when host blocked", async () => {
    const { pipeline, architectInvoke } = makePipeline({
      guard: () => {
        throw blockedError();
      },
    });
    await expect(pipeline.createBook({})).rejects.toThrow(/generation blocked/i);
    expect(architectInvoke).not.toHaveBeenCalled();
    expect(pipeline.phase()).toBe("idle");
  });

  it("createBook success path invokes host guard exactly once (not nested twice)", async () => {
    const guard = vi.fn();
    const { pipeline, architectInvoke } = makePipeline({ guard });
    await expect(pipeline.createBook({})).resolves.toBeDefined();
    expect(architectInvoke).toHaveBeenCalledTimes(1);
    expect(guard).toHaveBeenCalledTimes(1);
  });

  it("dispatchStandalone rejects before planner invoke when host blocked", async () => {
    const { pipeline, plannerInvoke } = makePipeline({
      guard: () => {
        throw blockedError();
      },
    });
    await expect(
      pipeline.dispatchStandalone({
        agent: "planner",
        input: { chapterNumber: 1 },
      } as never),
    ).rejects.toThrow(/generation blocked/i);
    expect(plannerInvoke).not.toHaveBeenCalled();
  });

  it("streamArchitect rejects before invokeStreaming when host blocked", async () => {
    const { pipeline, architectStreaming } = makePipeline({
      guard: () => {
        throw blockedError();
      },
    });
    await expect(
      pipeline.streamArchitect({}, {}, undefined),
    ).rejects.toThrow(/generation blocked/i);
    expect(architectStreaming).not.toHaveBeenCalled();
  });

  it("generateSynopsis resolves and invokes the independent synopsis agent", async () => {
    const { pipeline, synopsisInvoke, architectInvoke, architectStreaming } = makePipeline();
    const input = { bookTitle: "Synopsis only" };

    await expect(pipeline.generateSynopsis(input)).resolves.toEqual(synopsisV3Result);

    expect(synopsisInvoke).toHaveBeenCalledWith(
      input,
      expect.objectContaining({
        bookId: "book-g",
        chapter: 0,
        route: expect.objectContaining({
          provider: "copy-provider",
          model: "copy-model",
        }),
      }),
    );
    expect(architectInvoke).not.toHaveBeenCalled();
    expect(architectStreaming).not.toHaveBeenCalled();
  });

  it("generateSynopsis fails closed when the registered agent returns V2", async () => {
    const { pipeline, synopsisInvoke } = makePipeline();
    synopsisInvoke.mockResolvedValueOnce({
      schemaVersion: 2,
      candidates: [],
    });

    await expect(pipeline.generateSynopsis({ bookTitle: "legacy" })).rejects.toThrow();
  });

  it("generateSynopsis rejects before synopsis invoke when host blocked", async () => {
    const { pipeline, synopsisInvoke } = makePipeline({
      guard: () => {
        throw blockedError();
      },
    });

    await expect(pipeline.generateSynopsis({})).rejects.toThrow(
      /generation blocked/i,
    );
    expect(synopsisInvoke).not.toHaveBeenCalled();
  });

  it("invokeAgent path (foundation reviewer) rejects before handler when host blocked", async () => {
    const { pipeline, reviewerInvoke } = makePipeline({
      guard: () => {
        throw blockedError();
      },
    });
    await expect(
      pipeline.invokeFoundationReviewer({
        storyFrame: "story",
        volumeMap: "volume",
        roles: "roles",
        bookRules: "rules",
        pendingHooks: "hooks",
      }),
    ).rejects.toThrow(/generation blocked/i);
    expect(reviewerInvoke).not.toHaveBeenCalled();
  });

  it("same Pipeline instance re-reads live host guard each entry (not snapshotted)", async () => {
    let blocked = false;
    const guard = vi.fn(() => {
      if (blocked) throw blockedError();
    });
    const { pipeline, architectStreaming } = makePipeline({ guard });

    await expect(pipeline.streamArchitect({}, {})).resolves.toBeDefined();
    expect(architectStreaming).toHaveBeenCalledTimes(1);

    const callsAfterAllow = guard.mock.calls.length;
    blocked = true;
    await expect(pipeline.streamArchitect({}, {})).rejects.toThrow(
      /generation blocked/i,
    );
    expect(guard.mock.calls.length).toBeGreaterThan(callsAfterAllow);
    // No additional streaming while blocked.
    expect(architectStreaming).toHaveBeenCalledTimes(1);

    blocked = false;
    await expect(pipeline.streamArchitect({}, {})).resolves.toBeDefined();
    expect(architectStreaming).toHaveBeenCalledTimes(2);
  });

  it("absent host guard: invalid-phase error precedes live-toggle Codex block", () => {
    let codexBlocked = false;
    const codexStore = fakeCodexStore(() => codexBlocked);
    const { pipeline } = makePipeline({ codexStore });

    // Enter a non-idle phase without host guard.
    expect(() => pipeline.skipPlanning(1)).not.toThrow();
    expect(pipeline.phase()).toBe("awaiting_compose");
    expect(pipeline.chapter()).toBe(1);

    // Codex becomes blocked — but phase error must win (Codex is after phase).
    codexBlocked = true;
    expect(() => pipeline.beginChapter(2)).toThrow(
      /only allowed at idle\/completed\/failed/,
    );
    // Still parked in awaiting_compose; chapter unchanged (no reset on invalid phase).
    expect(pipeline.phase()).toBe("awaiting_compose");
    expect(pipeline.chapter()).toBe(1);
  });

  it("absent host guard: completed phase still resets before Codex block", () => {
    let codexBlocked = false;
    const codexStore = fakeCodexStore(() => codexBlocked);
    const { pipeline } = makePipeline({ codexStore });
    // Force completed (not a legal idle→completed transition via transitionTo).
    const sm = (
      pipeline as unknown as {
        sm: { forceTo: (p: string, opts?: { chapter?: number }) => void };
      }
    ).sm;
    sm.forceTo("completed", { chapter: 2 });
    expect(pipeline.phase()).toBe("completed");
    expect(pipeline.chapter()).toBe(2);

    codexBlocked = true;
    // reset() runs (side effect of completed branch), then Codex throws.
    expect(() => pipeline.beginChapter(5)).toThrow(/generation blocked/i);
    // After reset from completed, phase is idle; chapter not set (Codex blocked before setChapter).
    expect(pipeline.phase()).toBe("idle");
    // reset() does not clear chapter number — only forceTo/setChapter change it.
    // Prove reset side effect happened: phase left completed.
    expect(pipeline.phase()).not.toBe("completed");
  });
});
