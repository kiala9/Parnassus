import {
  addPlan,
  createEmptyOutlineDocument,
  createNode,
  setActivePlan,
} from "@muses/writing-core";
import type { OutlineDocument, OutlineNode, RuntimeState, StagedOutline } from "@muses/writing-contracts";
import { describe, expect, it, vi } from "vitest";

import { detectStagedSource } from "./pipeline-handlers.js";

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

function makeDocWithApprovedPlan(chapterNumber: number): OutlineDocument {
  const empty = createEmptyOutlineDocument("book-1", "Test Book");
  const withChapter = createNode(
    empty,
    empty.rootId,
    makeNodeInput("chapter", `第${chapterNumber}章`, chapterNumber),
  );
  const chapter = Object.values(withChapter.nodes).find((node) => node.pipelineChapter === chapterNumber);
  if (!chapter) throw new Error("missing chapter");
  const withPlan = addPlan(withChapter, chapter.id, {
    nodeId: chapter.id,
    memo: "persisted memo",
    goal: "persisted goal",
    threadRefs: [],
    status: "approved",
    source: "planner",
    derivedFromNodeVersion: chapter.version,
    resolvedCodexSnapshot: {},
    usedContext: {
      bibleSections: [],
      codexEntryIds: [],
      neighborNodes: [],
      chapterSummaries: [],
    },
    wordBudget: 4200,
  });
  const planId = Object.keys(withPlan.plans).find((id) => !(id in withChapter.plans));
  if (!planId) throw new Error("missing plan");
  return setActivePlan(withPlan, chapter.id, planId);
}

function runtimeWith(stagedOutlines: StagedOutline[]): RuntimeState {
  return { stagedOutlines } as unknown as RuntimeState;
}

describe("detectStagedSource", () => {
  it("skips persisted plan promotion when ignorePlan is true", () => {
    const doc = makeDocWithApprovedPlan(2);
    const result = detectStagedSource(
      { chapter: 2, ignorePlan: true },
      runtimeWith([]),
      doc,
    );

    expect(result.source).toBe("none");
    expect(result.outlinePlan).toBeUndefined();
  });

  it("promotes persisted approved plan and keeps outlinePlan for upsert when ignorePlan is absent", () => {
    const doc = makeDocWithApprovedPlan(2);
    const result = detectStagedSource(
      { chapter: 2 },
      runtimeWith([]),
      doc,
    );

    expect(result.source).toBe("persisted");
    expect(result.outlinePlan).toBeDefined();
    expect(result.staged).toBeDefined();
    expect(result.staged?.wordBudget).toBe(4200);
  });

  it("ignorePlan does not clear an in-memory staged run", () => {
    const runtimeStaged = {
      chapter: 2,
      memo: "runtime memo",
      goal: "runtime goal",
      isGoldenOpening: false,
      threadRefs: [],
      status: "staged",
      wordBudget: 3600,
      stagedAtChapter: 1,
      stagedAt: "2026-06-22T00:00:00.000Z",
    } satisfies StagedOutline;
    const result = detectStagedSource(
      { chapter: 2, ignorePlan: true },
      runtimeWith([runtimeStaged]),
      makeDocWithApprovedPlan(2),
    );

    expect(result.source).toBe("runtime");
    expect(result.staged).toBe(runtimeStaged);
    expect(result.outlinePlan).toBeUndefined();
  });
});
