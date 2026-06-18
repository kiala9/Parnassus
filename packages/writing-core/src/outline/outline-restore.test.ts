import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { GoldenThreeScore, OutlineDocument, OutlineNode, OutlineSnapshotPayload } from "@muses/writing-contracts";

import { ChapterContentVersionStore } from "../snapshot/chapter-content-version-store.js";
import { createEmptyOutlineDocument } from "./outline-defaults.js";
import {
  createNode,
  getChildren,
  getNode,
  setOpeningScore,
  setSelfCheck,
} from "./outline-manager.js";
import { OutlineSnapshotStore } from "./outline-snapshot-store.js";
import { restoreNodeSnapshot } from "./outline-restore.js";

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

const CHECK = {
  coreSummary: "旧版自检",
  infoPoints: ["世界观"],
  plantedHooks: ["信物"],
  resolvedHooks: [],
  chapterRole: "setup" as const,
  checkedAtVersion: 0,
  checkedBy: "extractor-agent" as const,
};

describe("restoreNodeSnapshot", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-restore-"));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  function chapterInput(
    title: string,
    pipelineChapter: number,
  ): Omit<OutlineNode, "id" | "createdAt" | "updatedAt"> {
    return {
      type: "chapter",
      version: 0,
      title,
      synopsis: {
        synopsisTemplate: "chapter-default",
        summary: "",
        beats: [],
        constraints: { mustInclude: [], mustAvoid: [] },
        reviewState: "human_draft",
      },
      contentStatus: "drafted",
      provenance: { source: "human" },
      children: [],
      wordCount: 0,
      pipelineChapter,
    };
  }

  function makeDoc(pipelineChapter = 1): { doc: OutlineDocument; nodeId: string } {
    let doc = createEmptyOutlineDocument("book-1", "Test Book");
    doc = createNode(doc, doc.rootId, chapterInput("当前标题", pipelineChapter));
    const nodeId = getChildren(doc, doc.rootId)[0].id;
    return { doc, nodeId };
  }

  function payloadFromNode(node: OutlineNode, contentVersion: number | null): OutlineSnapshotPayload {
    return {
      node,
      capturedNodeVersion: node.version,
      contentRef: contentVersion === null || node.pipelineChapter === undefined
        ? null
        : { chapterNumber: node.pipelineChapter, contentVersion },
    };
  }

  it("restores whitelisted node fields and chapter prose after creating a protected safety snapshot", () => {
    const store = OutlineSnapshotStore.load(tmp);
    const chapterSeam = new ChapterContentVersionStore({ rootDir: tmp });
    let { doc, nodeId } = makeDoc(1);
    doc = setOpeningScore(doc, nodeId, SCORE);
    doc = setSelfCheck(doc, nodeId, { ...CHECK, coreSummary: "当前自检" });
    const targetNode: OutlineNode = {
      ...getNode(doc, nodeId)!,
      title: "旧标题",
      synopsis: {
        ...getNode(doc, nodeId)!.synopsis,
        summary: "旧摘要",
        beats: [{
          id: "beat-1",
          kind: "hook",
          text: "旧钩子",
          codexLinkIds: [],
          provenance: { source: "human" },
        }],
        reviewState: "certified",
      },
      contentStatus: "completed",
      label: "旧标签",
      wordCount: 900,
      selfCheck: CHECK,
    };
    const v1 = chapterSeam.commitVersion(1, { text: "old prose" });
    chapterSeam.commitVersion(1, { text: "current prose" });
    const target = store.snapshot(nodeId, payloadFromNode(targetNode, v1.contentVersion), { label: "target", trigger: "manual" });
    const liveBefore = getNode(doc, nodeId)!;

    const result = restoreNodeSnapshot({
      document: doc,
      nodeId,
      targetVersion: target.version,
      expectedVersion: doc.version,
      store,
      chapterSeam,
      now: () => "2026-06-19T00:00:00.000Z",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.safetySnapshot.protected).toBe(true);
    expect(chapterSeam.readVersion(result.safetySnapshot.payload.contentRef!)?.text).toBe("current prose");
    expect(result.restoredContentVersion).toBe(3);
    expect(chapterSeam.readVersion({ chapterNumber: 1, contentVersion: 3 })?.text).toBe("old prose");
    expect(result.restoredNode).toMatchObject({
      id: nodeId,
      type: "chapter",
      children: liveBefore.children,
      pipelineChapter: 1,
      title: "旧标题",
      contentStatus: "completed",
      label: "旧标签",
      wordCount: 900,
    });
    expect(result.restoredNode.synopsis).toEqual(targetNode.synopsis);
    expect(result.restoredNode.version).toBe(liveBefore.version + 1);
    expect(result.restoredNode.selfCheck?.coreSummary).toBe("旧版自检");
  });

  it("preserves legal late-chapter selfCheck but clears illegal late-chapter openingScore", () => {
    const store = OutlineSnapshotStore.load(tmp);
    const chapterSeam = new ChapterContentVersionStore({ rootDir: tmp });
    const { doc, nodeId } = makeDoc(4);
    const targetNode: OutlineNode = {
      ...getNode(doc, nodeId)!,
      openingScore: SCORE,
      selfCheck: CHECK,
    };
    const target = store.snapshot(nodeId, payloadFromNode(targetNode, null), { label: "target", trigger: "manual" });

    const result = restoreNodeSnapshot({
      document: doc,
      nodeId,
      targetVersion: target.version,
      expectedVersion: doc.version,
      store,
      chapterSeam,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.restoredNode.openingScore).toBeUndefined();
    expect(result.restoredNode.selfCheck?.coreSummary).toBe("旧版自检");
  });

  it("returns failures without creating safety snapshots", () => {
    const store = OutlineSnapshotStore.load(tmp);
    const chapterSeam = new ChapterContentVersionStore({ rootDir: tmp });
    const { doc, nodeId } = makeDoc(1);
    const live = getNode(doc, nodeId)!;
    const missingContentTarget = store.snapshot(nodeId, {
      node: live,
      capturedNodeVersion: live.version,
      contentRef: { chapterNumber: 1, contentVersion: 999 },
    }, { label: "missing-content", trigger: "manual" });
    const structuralTarget = store.snapshot(nodeId, {
      node: live,
      capturedNodeVersion: live.version,
      contentRef: { chapterNumber: 2, contentVersion: 1 },
    }, { label: "structural", trigger: "manual" });

    expect(restoreNodeSnapshot({ document: doc, nodeId: "gone", targetVersion: 1, expectedVersion: doc.version, store, chapterSeam })).toMatchObject({ ok: false, reason: "node-gone" });
    expect(restoreNodeSnapshot({ document: doc, nodeId, targetVersion: 99, expectedVersion: doc.version, store, chapterSeam })).toMatchObject({ ok: false, reason: "snapshot-not-found" });
    expect(restoreNodeSnapshot({ document: doc, nodeId, targetVersion: missingContentTarget.version, expectedVersion: doc.version + 1, store, chapterSeam })).toMatchObject({ ok: false, reason: "version-conflict" });
    expect(restoreNodeSnapshot({ document: doc, nodeId, targetVersion: structuralTarget.version, expectedVersion: doc.version, store, chapterSeam })).toMatchObject({ ok: false, reason: "structural-conflict" });
    expect(restoreNodeSnapshot({ document: doc, nodeId, targetVersion: missingContentTarget.version, expectedVersion: doc.version, store, chapterSeam })).toMatchObject({ ok: false, reason: "content-version-missing" });
    expect(store.list(nodeId)).toHaveLength(2);
  });
});
