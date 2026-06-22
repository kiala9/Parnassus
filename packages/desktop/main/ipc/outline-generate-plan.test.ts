import { createEmptyOutlineDocument, createNode } from "@muses/writing-core";
import type { OutlineDocument, OutlineNode, RuntimeState } from "@muses/writing-contracts";
import { describe, expect, it, vi } from "vitest";

import { registerGeneratePlanHandler } from "./pipeline-handlers.js";

const electronState = vi.hoisted(() => ({
  ipcMain: {
    handle: vi.fn(),
  },
  browserWindow: {
    getAllWindows: vi.fn((): unknown[] => []),
    getFocusedWindow: vi.fn((): unknown | null => null),
  },
}));

vi.mock("electron", () => ({
  ipcMain: electronState.ipcMain,
  BrowserWindow: electronState.browserWindow,
}));

vi.mock("../book/book-manager", () => ({
  bookManager: {
    getCurrent: vi.fn(() => null),
    markRunInFlight: vi.fn(),
    isRunInFlight: vi.fn(() => false),
  },
}));

vi.mock("../providers/provider-store", () => ({
  providerStore: {
    getActive: vi.fn(() => null),
    listWithKeys: vi.fn(() => []),
  },
}));

function makeNodeInput(
  type: OutlineNode["type"],
  title: string,
  pipelineChapter?: number,
): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
  return {
    type,
    version: 0,
    title,
    synopsis: {
      synopsisTemplate: type === "volume" ? "volume-default" : "chapter-default",
      summary: "",
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: "human_draft",
    },
    contentStatus: "planned",
    provenance: { source: "human" },
    children: [],
    wordCount: 0,
    ...(pipelineChapter !== undefined ? { pipelineChapter } : {}),
  };
}

function docWithChapter(chapter: number, version = 10): OutlineDocument {
  const doc = createEmptyOutlineDocument("book-1", "Test Book");
  const withChapter = createNode(doc, doc.rootId, makeNodeInput("chapter", `第${chapter}章`, chapter));
  return { ...withChapter, version };
}

function runtimeState(): RuntimeState {
  return {
    bookBible: { storyFrame: "frame" },
    worldClock: { currentChapter: 1 },
    characters: [],
    hooks: [],
    secrets: [],
    summaries: [],
    codexSeeded: false,
  } as unknown as RuntimeState;
}

function makeHandler(deps: ReturnType<typeof makeDeps>) {
  return registerGeneratePlanHandler(deps as never);
}

async function flushMicrotasks(count = 10): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await Promise.resolve();
  }
}

function makeDeps(overrides: Record<string, unknown> = {}) {
  const doc = docWithChapter(2, 10);
  const dispatchStandalone = vi.fn().mockResolvedValue({
    frontmatter: {
      chapter: 2,
      goal: "g",
      isGoldenOpening: false,
      threadRefs: [],
      wordBudget: 4200,
    },
    body: "memo",
    rawResponse: "",
  });
  return {
    current: {
      summary: { bookId: "book-1", chapterWordCount: 5200 },
      pipeline: {
        runtimeState,
        dispatchStandalone,
      },
      codexStore: { list: () => [] },
    },
    loadDoc: vi.fn().mockResolvedValue(doc),
    persist: vi.fn(async (nextDoc: OutlineDocument) => nextDoc),
    needsBookBible: () => false,
    ...overrides,
  };
}

describe("outline:generate-plan handler", () => {
  it("applies the generated plan when version matches", async () => {
    const deps = makeDeps();
    const handler = makeHandler(deps);

    const res = await handler({ bookId: "book-1", chapter: 2, baseVersion: 10 });

    expect(res.outcome).toBe("applied");
    expect(deps.persist).toHaveBeenCalledTimes(1);
    if (res.outcome === "applied") {
      const chapter = Object.values(res.doc.nodes).find((node) => node.pipelineChapter === 2);
      const plan = chapter?.activePlanId ? res.doc.plans[chapter.activePlanId] : undefined;
      expect(plan?.wordBudget).toBe(4200);
      expect(plan?.status).toBe("approved");
      expect(plan?.derivedFromNodeVersion).toBe(chapter?.version);
    }
  });

  it("rejects when bookId is not the active book", async () => {
    const deps = makeDeps({ current: { summary: { bookId: "other-book" } } });
    const handler = makeHandler(deps);

    const res = await handler({ bookId: "book-1", chapter: 2, baseVersion: 10 });

    expect(res.outcome).toBe("no-active-book");
  });

  it("passes the active book chapterWordCount to the planner input", async () => {
    const deps = makeDeps();
    const handler = makeHandler(deps);

    await handler({ bookId: "book-1", chapter: 2, baseVersion: 10 });

    expect(deps.current.pipeline.dispatchStandalone).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ wordBudget: 5200 }),
      }),
    );
  });

  it("rejects when book bible is missing", async () => {
    const deps = makeDeps({ needsBookBible: () => true });
    const handler = makeHandler(deps);

    const res = await handler({ bookId: "book-1", chapter: 2, baseVersion: 10 });

    expect(res.outcome).toBe("needs-book-bible");
    expect(deps.persist).not.toHaveBeenCalled();
  });

  it("rejects when planner returns a mismatched chapter", async () => {
    const deps = makeDeps();
    deps.current.pipeline.dispatchStandalone = vi.fn().mockResolvedValue({
      frontmatter: { chapter: 99, goal: "g", isGoldenOpening: false, threadRefs: [], wordBudget: 4200 },
      body: "memo",
      rawResponse: "",
    });
    const handler = makeHandler(deps);

    const res = await handler({ bookId: "book-1", chapter: 2, baseVersion: 10 });

    expect(res.outcome).toBe("chapter-mismatch");
    expect(deps.persist).not.toHaveBeenCalled();
  });

  it("returns stale-base without persisting when doc version moved during LLM", async () => {
    const doc0 = docWithChapter(2, 10);
    const doc1 = docWithChapter(2, 11);
    const deps = makeDeps({
      loadDoc: vi.fn().mockResolvedValueOnce(doc0).mockResolvedValueOnce(doc1),
    });
    const handler = makeHandler(deps);

    const res = await handler({ bookId: "book-1", chapter: 2, baseVersion: 10 });

    expect(res.outcome).toBe("stale-base");
    if (res.outcome === "stale-base") {
      expect(res.currentVersion).toBe(11);
      expect(res.plan.wordBudget).toBe(4200);
    }
    expect(deps.persist).not.toHaveBeenCalled();
  });

  it("serializes concurrent same-book generatePlan commits so the second sees stale-base", async () => {
    let currentDoc = docWithChapter(2, 10);
    let releaseFirstPersist: (() => void) | undefined;
    const deps = makeDeps({
      loadDoc: vi.fn(async () => currentDoc),
      persist: vi.fn(async (nextDoc: OutlineDocument) => {
        if (!releaseFirstPersist) {
          await new Promise<void>((resolve) => {
            releaseFirstPersist = resolve;
          });
        }
        currentDoc = nextDoc;
        return nextDoc;
      }),
    });
    const handler = makeHandler(deps);

    const first = handler({ bookId: "book-1", chapter: 2, baseVersion: 10 });
    await vi.waitFor(() => expect(deps.persist).toHaveBeenCalledTimes(1));
    const second = handler({ bookId: "book-1", chapter: 2, baseVersion: 10 });
    await flushMicrotasks();
    expect(deps.current.pipeline.dispatchStandalone).toHaveBeenCalledTimes(1);
    releaseFirstPersist?.();

    const [firstRes, secondRes] = await Promise.all([first, second]);

    expect(firstRes.outcome).toBe("applied");
    expect(secondRes.outcome).toBe("stale-base");
    if (secondRes.outcome === "stale-base") {
      expect(secondRes.currentVersion).toBeGreaterThan(10);
    }
    expect(deps.persist).toHaveBeenCalledTimes(1);
  });

  it("commits a pregenerated plan without calling the planner", async () => {
    const deps = makeDeps();
    const doc = await deps.loadDoc("book-1") as OutlineDocument;
    const chapter = Object.values(doc.nodes).find((node) => node.pipelineChapter === 2);
    if (!chapter) throw new Error("missing test chapter");
    const pregenerated = {
      nodeId: chapter.id,
      memo: "memo",
      goal: "g",
      threadRefs: [],
      status: "approved" as const,
      source: "planner" as const,
      derivedFromNodeVersion: chapter.version,
      resolvedCodexSnapshot: {},
      usedContext: {
        bibleSections: [],
        codexEntryIds: [],
        neighborNodes: [],
        chapterSummaries: [],
      },
      wordBudget: 4200,
    };
    const handler = makeHandler(deps);

    const res = await handler({ bookId: "book-1", chapter: 2, baseVersion: 10, pregenerated });

    expect(deps.current.pipeline.dispatchStandalone).not.toHaveBeenCalled();
    expect(res.outcome).toBe("applied");
  });

  it("rejects committing a pregenerated plan whose node was removed or replaced", async () => {
    const deps = makeDeps();
    const pregenerated = {
      nodeId: "gone-node",
      memo: "memo",
      goal: "g",
      threadRefs: [],
      status: "approved" as const,
      source: "planner" as const,
      derivedFromNodeVersion: 5,
      resolvedCodexSnapshot: {},
      usedContext: {
        bibleSections: [],
        codexEntryIds: [],
        neighborNodes: [],
        chapterSummaries: [],
      },
    };
    const handler = makeHandler(deps);

    const res = await handler({ bookId: "book-1", chapter: 2, baseVersion: 10, pregenerated });

    expect(res.outcome).toBe("chapter-mismatch");
    expect(deps.persist).not.toHaveBeenCalled();
  });
});
