import {
  addPlan,
  createEmptyOutlineDocument,
  createNode,
  setActivePlan,
  updatePlanStatus,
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

  // 用旧计划 (explicit reuse): a plan already consumed by a previous
  // completion (e.g. the chapter was completed, then deleted from the
  // book repo) must still be honored when the user confirmed reuse in
  // the pre-launch gate — otherwise the run silently falls back to the
  // planner despite the user's choice.
  it("promotes a consumed plan when usePlan is explicitly set", () => {
    const doc = makeDocWithApprovedPlan(2);
    const planId = Object.values(doc.nodes).find((n) => n.pipelineChapter === 2)!.activePlanId!;
    const consumed = updatePlanStatus(doc, planId, "consumed");

    const result = detectStagedSource(
      { chapter: 2, usePlan: true },
      runtimeWith([]),
      consumed,
    );

    expect(result.source).toBe("persisted");
    expect(result.outlinePlan?.planId).toBe(planId);
  });

  it("does not promote a consumed plan without usePlan", () => {
    const doc = makeDocWithApprovedPlan(2);
    const planId = Object.values(doc.nodes).find((n) => n.pipelineChapter === 2)!.activePlanId!;
    const consumed = updatePlanStatus(doc, planId, "consumed");

    const result = detectStagedSource({ chapter: 2 }, runtimeWith([]), consumed);

    expect(result.source).toBe("none");
  });

  it("ignorePlan wins even when usePlan is also set", () => {
    const doc = makeDocWithApprovedPlan(2);

    const result = detectStagedSource(
      { chapter: 2, ignorePlan: true, usePlan: true },
      runtimeWith([]),
      doc,
    );

    expect(result.source).toBe("none");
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
