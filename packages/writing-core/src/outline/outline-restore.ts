import { OPENING_CHAPTER_MAX } from "@muses/writing-contracts";
import type { NodeSnapshotRecord, OutlineDocument, OutlineNode, OutlineSnapshotPayload } from "@muses/writing-contracts";

import type { ChapterArtifacts, ChapterContentVersionStore } from "../snapshot/chapter-content-version-store.js";
import {
  clearOpeningScore,
  clearSelfCheck,
  restoreSynopsis,
  setOpeningScore,
  setSelfCheck,
  stamp,
  updateNode,
  validate,
} from "./outline-manager.js";
import type { OutlineSnapshotStore } from "./outline-snapshot-store.js";

export type RestoreResult =
  | {
    ok: true;
    document: OutlineDocument;
    restoredNode: OutlineNode;
    safetySnapshot: NodeSnapshotRecord;
    restoredContentVersion?: number;
  }
  | {
    ok: false;
    reason: "snapshot-not-found" | "node-gone" | "version-conflict" | "structural-conflict" | "content-version-missing";
    detail: string;
  };

export interface RestoreNodeSnapshotArgs {
  document: OutlineDocument;
  nodeId: string;
  targetVersion: number;
  expectedVersion: number;
  store: OutlineSnapshotStore;
  chapterSeam: ChapterContentVersionStore;
  now?: () => string;
}

export function captureNodeSnapshot(
  node: OutlineNode,
  chapterSeam: ChapterContentVersionStore,
): OutlineSnapshotPayload {
  return {
    node,
    capturedNodeVersion: node.version,
    contentRef: node.type === "chapter" && node.pipelineChapter !== undefined
      ? chapterSeam.captureRef(node.pipelineChapter)
      : null,
  };
}

export function restoreNodeSnapshot(args: RestoreNodeSnapshotArgs): RestoreResult {
  const live = args.document.nodes[args.nodeId];
  if (!live) {
    return { ok: false, reason: "node-gone", detail: `Node not found: ${args.nodeId}` };
  }
  if (args.document.version !== args.expectedVersion) {
    return {
      ok: false,
      reason: "version-conflict",
      detail: `Expected outline version ${args.expectedVersion}, got ${args.document.version}`,
    };
  }

  const target = args.store.read(args.nodeId, args.targetVersion);
  if (!target) {
    return {
      ok: false,
      reason: "snapshot-not-found",
      detail: `Snapshot ${args.targetVersion} not found for node ${args.nodeId}`,
    };
  }

  const targetRef = target.payload.contentRef;
  if (targetRef !== null && targetRef.chapterNumber !== live.pipelineChapter) {
    return {
      ok: false,
      reason: "structural-conflict",
      detail: `Snapshot contentRef chapter ${targetRef.chapterNumber} does not match live pipelineChapter ${live.pipelineChapter}`,
    };
  }

  let targetArtifacts: ChapterArtifacts | null = null;
  if (targetRef !== null) {
    targetArtifacts = args.chapterSeam.readVersion(targetRef);
    if (!targetArtifacts) {
      return {
        ok: false,
        reason: "content-version-missing",
        detail: `Chapter ${targetRef.chapterNumber} content version ${targetRef.contentVersion} not found`,
      };
    }
  }

  const safetySnapshot = args.store.snapshot(
    args.nodeId,
    captureNodeSnapshot(live, args.chapterSeam),
    { label: "回退前自动存档", trigger: "auto", protected: true },
  );

  let nextDocument = updateNode(args.document, args.nodeId, {
    title: target.payload.node.title,
    contentStatus: target.payload.node.contentStatus,
    label: target.payload.node.label,
    wordCount: target.payload.node.wordCount,
  });
  nextDocument = restoreSynopsis(nextDocument, args.nodeId, target.payload.node.synopsis);

  const afterSynopsis = nextDocument.nodes[args.nodeId];
  if (!afterSynopsis) {
    return { ok: false, reason: "node-gone", detail: `Node disappeared during restore: ${args.nodeId}` };
  }
  if (afterSynopsis.type === "chapter" &&
    afterSynopsis.pipelineChapter !== undefined &&
    afterSynopsis.pipelineChapter <= OPENING_CHAPTER_MAX
  ) {
    nextDocument = target.payload.node.openingScore
      ? setOpeningScore(nextDocument, args.nodeId, target.payload.node.openingScore)
      : clearOpeningScore(nextDocument, args.nodeId);
  } else {
    nextDocument = clearOpeningScore(nextDocument, args.nodeId);
  }

  const afterOpening = nextDocument.nodes[args.nodeId];
  if (!afterOpening) {
    return { ok: false, reason: "node-gone", detail: `Node disappeared during restore: ${args.nodeId}` };
  }
  if (afterOpening.type === "chapter") {
    nextDocument = target.payload.node.selfCheck
      ? setSelfCheck(nextDocument, args.nodeId, target.payload.node.selfCheck)
      : clearSelfCheck(nextDocument, args.nodeId);
  } else {
    nextDocument = clearSelfCheck(nextDocument, args.nodeId);
  }

  let restoredContentVersion: number | undefined;
  if (live.type === "chapter" && live.pipelineChapter !== undefined && targetRef !== null && targetArtifacts) {
    restoredContentVersion = args.chapterSeam.commitVersion(live.pipelineChapter, targetArtifacts).contentVersion;
  }

  const updatedAt = args.now?.();
  nextDocument = validate(stamp(nextDocument, updatedAt));
  const restoredNode = nextDocument.nodes[args.nodeId];
  if (!restoredNode) {
    return { ok: false, reason: "node-gone", detail: `Node disappeared during restore: ${args.nodeId}` };
  }
  return restoredContentVersion === undefined
    ? { ok: true, document: nextDocument, restoredNode, safetySnapshot }
    : { ok: true, document: nextDocument, restoredNode, safetySnapshot, restoredContentVersion };
}
