import { createEmptyOutlineDocument, createNode, PipelineAbortError } from "@muses/writing-core";
import type { GoldenThreeScore, OutlineDocument, OutlineNode, RuntimeState } from "@muses/writing-contracts";
import { describe, expect, it, vi } from "vitest";

import { abortGeneratePlan, registerGeneratePlanHandler } from "./pipeline-handlers.js";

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

const SCORE: GoldenThreeScore = {
  attentionHook: 8,
  infoGranularity: 7,
  refractionFocus: 6,
  emotionalImpact: 9,
  presenceImmersion: 5,
  settingMaterialization: 7,
  subtractionPrinciple: 6,
  genrePromiseDelivery: 8,
  protagonistAppeal: 9,
  suspenseDensity: 7,
  totalScore: 72,
  scoredAt: "2026-06-18T00:00:00Z",
  scoredBy: "auditor-agent",
};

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

function docWithUnnumberedChapter(title: string, version = 10): { doc: OutlineDocument; nodeId: string } {
  const doc = createEmptyOutlineDocument("book-1", "Test Book");
  const withChapter = createNode(doc, doc.rootId, makeNodeInput("chapter", title));
  const root = withChapter.nodes[withChapter.rootId];
  const nodeId = root?.children[0];
  if (!nodeId) {
    throw new Error("missing test chapter");
  }
  return { doc: { ...withChapter, version }, nodeId };
}

function chapterByPipelineChapter(doc: OutlineDocument, chapter: number): OutlineNode {
  const node = Object.values(doc.nodes).find((candidate) => candidate.pipelineChapter === chapter);
  if (!node) {
    throw new Error(`missing pipeline chapter ${chapter}`);
  }
  return node;
}

function makePlanInput(node: OutlineNode, wordBudget = 4200) {
  return {
    nodeId: node.id,
    memo: "memo",
    goal: "g",
    threadRefs: [],
    status: "approved" as const,
    source: "planner" as const,
    derivedFromNodeVersion: node.version,
    resolvedCodexSnapshot: {},
    usedContext: {
      bibleSections: [],
      codexEntryIds: [],
      neighborNodes: [],
      chapterSummaries: [],
    },
    wordBudget,
  };
}

function abortError(): Error {
  return new DOMException("aborted", "AbortError");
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
  const setOutlineDocument = vi.fn();
  return {
    current: {
      summary: { bookId: "book-1", chapterWordCount: 5200 },
      pipeline: {
        runtimeState,
        setOutlineDocument,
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
    const doc = await deps.loadDoc("book-1") as OutlineDocument;
    const node = chapterByPipelineChapter(doc, 2);

    const res = await handler({ bookId: "book-1", nodeId: node.id, chapter: 2, baseVersion: 10 });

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

    const res = await handler({ bookId: "book-1", nodeId: "node-1", chapter: 2, baseVersion: 10 });

    expect(res.outcome).toBe("no-active-book");
  });

  it("passes the active book chapterWordCount to the planner input", async () => {
    const deps = makeDeps();
    const handler = makeHandler(deps);
    const doc = await deps.loadDoc("book-1") as OutlineDocument;
    const node = chapterByPipelineChapter(doc, 2);

    await handler({ bookId: "book-1", nodeId: node.id, chapter: 2, baseVersion: 10 });

    expect(deps.current.pipeline.dispatchStandalone).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ wordBudget: 5200 }),
      }),
    );
  });

  it("pins loaded outline onto the same pipeline before dispatchStandalone", async () => {
    const deps = makeDeps();
    const handler = makeHandler(deps);
    const doc = await deps.loadDoc("book-1") as OutlineDocument;
    const node = chapterByPipelineChapter(doc, 2);
    const callOrder: string[] = [];
    deps.current.pipeline.setOutlineDocument = vi.fn((pinned: OutlineDocument | undefined) => {
      callOrder.push("setOutlineDocument");
      expect(pinned).toBe(doc);
    });
    deps.current.pipeline.dispatchStandalone = vi.fn(async () => {
      callOrder.push("dispatchStandalone");
      return {
        frontmatter: {
          chapter: 2,
          goal: "g",
          isGoldenOpening: false,
          threadRefs: [],
          wordBudget: 4200,
        },
        body: "memo",
        rawResponse: "",
      };
    });

    await handler({ bookId: "book-1", nodeId: node.id, chapter: 2, baseVersion: 10 });

    expect(deps.current.pipeline.setOutlineDocument).toHaveBeenCalledTimes(1);
    expect(deps.current.pipeline.setOutlineDocument).toHaveBeenCalledWith(doc);
    expect(callOrder).toEqual(["setOutlineDocument", "dispatchStandalone"]);
  });

  it("rejects when book bible is missing", async () => {
    const deps = makeDeps({ needsBookBible: () => true });
    const handler = makeHandler(deps);
    const doc = await deps.loadDoc("book-1") as OutlineDocument;
    const node = chapterByPipelineChapter(doc, 2);

    const res = await handler({ bookId: "book-1", nodeId: node.id, chapter: 2, baseVersion: 10 });

    expect(res.outcome).toBe("needs-book-bible");
    expect(deps.persist).not.toHaveBeenCalled();
  });

  it("rejects when planner returns a mismatched chapter", async () => {
    const deps = makeDeps();
    const doc = await deps.loadDoc("book-1") as OutlineDocument;
    const node = chapterByPipelineChapter(doc, 2);
    deps.current.pipeline.dispatchStandalone = vi.fn().mockResolvedValue({
      frontmatter: { chapter: 99, goal: "g", isGoldenOpening: false, threadRefs: [], wordBudget: 4200 },
      body: "memo",
      rawResponse: "",
    });
    const handler = makeHandler(deps);

    const res = await handler({ bookId: "book-1", nodeId: node.id, chapter: 2, baseVersion: 10 });

    expect(res.outcome).toBe("chapter-mismatch");
    expect(deps.persist).not.toHaveBeenCalled();
  });

  it("aborts an in-flight planner through the dispatchStandalone signal", async () => {
    const deps = makeDeps();
    const doc = await deps.loadDoc("book-1") as OutlineDocument;
    const node = chapterByPipelineChapter(doc, 2);
    deps.current.pipeline.dispatchStandalone = vi.fn((req: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        req.signal?.addEventListener("abort", () => reject(abortError()), { once: true });
      }));
    const handler = makeHandler(deps);

    const pending = handler({ bookId: "book-1", nodeId: node.id, chapter: 2, baseVersion: 10 });
    await vi.waitFor(() => {
      const signal = (deps.current.pipeline.dispatchStandalone.mock.calls[0]?.[0] as { signal?: AbortSignal } | undefined)?.signal;
      expect(signal).toBeDefined();
    });
    expect(abortGeneratePlan("book-1")).toEqual({ ok: true });

    await expect(pending).resolves.toEqual({ outcome: "aborted" });
    expect(deps.persist).not.toHaveBeenCalled();
  });

  it("returns aborted for PipelineAbortError from the planner", async () => {
    const deps = makeDeps();
    const doc = await deps.loadDoc("book-1") as OutlineDocument;
    const node = chapterByPipelineChapter(doc, 2);
    deps.current.pipeline.dispatchStandalone = vi.fn().mockRejectedValue(new PipelineAbortError());
    const handler = makeHandler(deps);

    const res = await handler({ bookId: "book-1", nodeId: node.id, chapter: 2, baseVersion: 10 });

    expect(res).toEqual({ outcome: "aborted" });
    expect(deps.persist).not.toHaveBeenCalled();
  });

  it("returns stale-base without persisting when doc version moved during LLM", async () => {
    const doc0 = docWithChapter(2, 10);
    const doc1 = docWithChapter(2, 11);
    const deps = makeDeps({
      loadDoc: vi.fn().mockResolvedValueOnce(doc0).mockResolvedValueOnce(doc1),
    });
    const handler = makeHandler(deps);
    const node = chapterByPipelineChapter(doc0, 2);

    const res = await handler({ bookId: "book-1", nodeId: node.id, chapter: 2, baseVersion: 10 });

    expect(res.outcome).toBe("stale-base");
    if (res.outcome === "stale-base") {
      expect(res.currentVersion).toBe(11);
      expect(res.plan.wordBudget).toBe(4200);
    }
    expect(deps.persist).not.toHaveBeenCalled();
  });

  it("backfills a high-confidence missing pipelineChapter and applies a fresh plan", async () => {
    const { doc, nodeId } = docWithUnnumberedChapter("第2章 镜中门", 10);
    const deps = makeDeps({ loadDoc: vi.fn().mockResolvedValue(doc) });
    const handler = makeHandler(deps);

    const res = await handler({ bookId: "book-1", nodeId, baseVersion: 10 });

    expect(res.outcome).toBe("applied");
    if (res.outcome === "applied") {
      const node = res.doc.nodes[nodeId];
      if (!node) {
        throw new Error("missing applied node");
      }
      expect(node.pipelineChapter).toBe(2);
      const plan = node.activePlanId ? res.doc.plans[node.activePlanId] : undefined;
      expect(plan?.nodeId).toBe(nodeId);
      expect(plan?.derivedFromNodeVersion).toBe(node.version);
    }
    expect(deps.persist).toHaveBeenCalledTimes(1);
  });

  it("returns needs-pipeline-chapter when probe cannot infer a chapter number", async () => {
    const { doc, nodeId } = docWithUnnumberedChapter("楔子", 10);
    const deps = makeDeps({ loadDoc: vi.fn().mockResolvedValue(doc) });
    const handler = makeHandler(deps);

    const res = await handler({ bookId: "book-1", nodeId, baseVersion: 10 });

    expect(res.outcome).toBe("needs-pipeline-chapter");
    expect(deps.current.pipeline.dispatchStandalone).not.toHaveBeenCalled();
    expect(deps.persist).not.toHaveBeenCalled();
  });

  it("returns chapter-conflict when the inferred target is already occupied", async () => {
    let doc = docWithChapter(2, 10);
    const withDuplicate = createNode(doc, doc.rootId, makeNodeInput("chapter", "第2章 重复"));
    const nodeId = withDuplicate.nodes[withDuplicate.rootId]?.children.at(-1);
    if (!nodeId) {
      throw new Error("missing duplicate node");
    }
    doc = { ...withDuplicate, version: 10 };
    const deps = makeDeps({ loadDoc: vi.fn().mockResolvedValue(doc) });
    const handler = makeHandler(deps);

    const res = await handler({ bookId: "book-1", nodeId, baseVersion: 10 });

    expect(res.outcome).toBe("chapter-conflict");
    expect(deps.current.pipeline.dispatchStandalone).not.toHaveBeenCalled();
    expect(deps.persist).not.toHaveBeenCalled();
  });

  it("maps backfill validation failures to chapter-conflict", async () => {
    const { doc, nodeId } = docWithUnnumberedChapter("第4章 带评分", 10);
    const node = doc.nodes[nodeId];
    if (!node) {
      throw new Error("missing scored node");
    }
    const invalidForBackfill: OutlineDocument = {
      ...doc,
      nodes: {
        ...doc.nodes,
        [nodeId]: {
          ...node,
          openingScore: SCORE,
        },
      },
    };
    const deps = makeDeps({ loadDoc: vi.fn().mockResolvedValue(invalidForBackfill) });
    const handler = makeHandler(deps);

    const res = await handler({ bookId: "book-1", nodeId, baseVersion: 10 });

    expect(res.outcome).toBe("chapter-conflict");
    expect(deps.persist).not.toHaveBeenCalled();
  });

  it("revalidates and backfills when retrying a stale generated plan", async () => {
    const initial = docWithUnnumberedChapter("第2章 镜中门", 10);
    const moved: OutlineDocument = { ...initial.doc, version: 11 };
    const deps = makeDeps({
      loadDoc: vi.fn()
        .mockResolvedValueOnce(initial.doc)
        .mockResolvedValueOnce(moved)
        .mockResolvedValue(moved),
    });
    const handler = makeHandler(deps);

    const stale = await handler({ bookId: "book-1", nodeId: initial.nodeId, baseVersion: 10 });
    expect(stale.outcome).toBe("stale-base");
    if (stale.outcome !== "stale-base") {
      throw new Error("expected stale-base");
    }

    const retry = await handler({
      bookId: "book-1",
      nodeId: initial.nodeId,
      baseVersion: 11,
      pregenerated: stale.plan,
    });

    expect(retry.outcome).toBe("applied");
    if (retry.outcome === "applied") {
      const node = retry.doc.nodes[initial.nodeId];
      if (!node) {
        throw new Error("missing retry node");
      }
      expect(node.pipelineChapter).toBe(2);
      const activePlanId = node.activePlanId;
      expect(activePlanId ? retry.doc.plans[activePlanId]?.nodeId : undefined).toBe(initial.nodeId);
    }
    expect(deps.persist).toHaveBeenCalledTimes(1);
  });

  it("consumes queued abort requests before a queued same-book generate starts", async () => {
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
    const node = chapterByPipelineChapter(currentDoc, 2);
    const handler = makeHandler(deps);

    const first = handler({ bookId: "book-1", nodeId: node.id, chapter: 2, baseVersion: 10 });
    await vi.waitFor(() => expect(deps.persist).toHaveBeenCalledTimes(1));
    const second = handler({ bookId: "book-1", nodeId: node.id, chapter: 2, baseVersion: 10 });
    expect(abortGeneratePlan("book-1")).toEqual({ ok: true });
    releaseFirstPersist?.();

    await expect(first).resolves.toMatchObject({ outcome: "applied" });
    await expect(second).resolves.toEqual({ outcome: "aborted" });
    expect(deps.current.pipeline.dispatchStandalone).toHaveBeenCalledTimes(1);
    expect(deps.persist).toHaveBeenCalledTimes(1);
  });

  it("does not let an idle abort request cancel the next generate", async () => {
    const deps = makeDeps();
    const doc = await deps.loadDoc("book-1") as OutlineDocument;
    const node = chapterByPipelineChapter(doc, 2);
    const handler = makeHandler(deps);

    expect(abortGeneratePlan("book-1")).toEqual({ ok: false });
    const res = await handler({ bookId: "book-1", nodeId: node.id, chapter: 2, baseVersion: 10 });

    expect(res.outcome).toBe("applied");
    expect(deps.current.pipeline.dispatchStandalone).toHaveBeenCalledTimes(1);
    expect(deps.persist).toHaveBeenCalledTimes(1);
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
    const node = chapterByPipelineChapter(currentDoc, 2);

    const first = handler({ bookId: "book-1", nodeId: node.id, chapter: 2, baseVersion: 10 });
    await vi.waitFor(() => expect(deps.persist).toHaveBeenCalledTimes(1));
    const second = handler({ bookId: "book-1", nodeId: node.id, chapter: 2, baseVersion: 10 });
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
    const chapter = chapterByPipelineChapter(doc, 2);
    const pregenerated = makePlanInput(chapter);
    const handler = makeHandler(deps);

    const res = await handler({ bookId: "book-1", nodeId: chapter.id, chapter: 2, baseVersion: 10, pregenerated });

    expect(deps.current.pipeline.dispatchStandalone).not.toHaveBeenCalled();
    expect(res.outcome).toBe("applied");
  });

  it("rejects committing a pregenerated plan whose node was removed or replaced", async () => {
    const deps = makeDeps();
    const pregenerated = makePlanInput({
      ...chapterByPipelineChapter(await deps.loadDoc("book-1") as OutlineDocument, 2),
      id: "gone-node",
      version: 5,
    });
    const handler = makeHandler(deps);

    const res = await handler({ bookId: "book-1", nodeId: "gone-node", chapter: 2, baseVersion: 10, pregenerated });

    expect(res.outcome).toBe("chapter-mismatch");
    expect(deps.persist).not.toHaveBeenCalled();
  });
});
