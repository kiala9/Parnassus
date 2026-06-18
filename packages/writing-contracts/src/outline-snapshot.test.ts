import { describe, expect, it } from "vitest";

import { OutlineNodeSchema } from "./outline.js";
import {
  NodeSnapshotRecordSchema,
  OutlineContentRefSchema,
} from "./outline-snapshot.js";

describe("OutlineContentRef", () => {
  it("requires positive chapterNumber + contentVersion", () => {
    expect(OutlineContentRefSchema.safeParse({ chapterNumber: 1, contentVersion: 1 }).success).toBe(true);
    expect(OutlineContentRefSchema.safeParse({ chapterNumber: 0, contentVersion: 1 }).success).toBe(false);
    expect(OutlineContentRefSchema.safeParse({ chapterNumber: 1, contentVersion: 0 }).success).toBe(false);
  });
});

describe("NodeSnapshotRecord", () => {
  const node = OutlineNodeSchema.parse({
    id: "n1",
    type: "chapter",
    version: 2,
    title: "第一章",
    synopsis: {
      synopsisTemplate: "chapter-default",
      summary: "主角入场",
      beats: [],
      constraints: { mustInclude: [], mustAvoid: [] },
      reviewState: "human_draft",
    },
    contentStatus: "completed",
    provenance: { source: "human" },
    children: [],
    pipelineChapter: 1,
    wordCount: 1200,
    openingScore: {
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
    },
    selfCheck: {
      coreSummary: "主角入场",
      infoPoints: ["世界观"],
      plantedHooks: ["信物"],
      resolvedHooks: [],
      chapterRole: "setup",
      checkedAtVersion: 2,
      checkedBy: "extractor-agent",
    },
    createdAt: "2026-06-18T00:00:00Z",
    updatedAt: "2026-06-18T00:00:01Z",
  });
  const base = {
    id: "s1",
    ownerKind: "node" as const,
    ownerId: "n1",
    version: 1,
    label: "完成第1章",
    trigger: "auto" as const,
    takenAt: "2026-06-18T00:00:00Z",
    payload: {
      node,
      capturedNodeVersion: 2,
      contentRef: { chapterNumber: 1, contentVersion: 1 },
    },
  };

  it("parses a full node snapshot record + default protected=false", () => {
    const record = NodeSnapshotRecordSchema.parse(base);
    expect(record.payload.contentRef?.contentVersion).toBe(1);
    expect(record.protected).toBe(false);
  });

  it("allows null contentRef", () => {
    expect(NodeSnapshotRecordSchema.safeParse({
      ...base,
      payload: { ...base.payload, contentRef: null },
    }).success).toBe(true);
  });

  it("rejects version<=0 / bad ownerKind", () => {
    expect(NodeSnapshotRecordSchema.safeParse({ ...base, version: 0 }).success).toBe(false);
    expect(NodeSnapshotRecordSchema.safeParse({ ...base, ownerKind: "bible" }).success).toBe(false);
  });

  it("preserves selfCheck.checkedBy enum in payload.node (no string-loosening)", () => {
    const record = NodeSnapshotRecordSchema.parse(base);
    expect(record.payload.node.selfCheck?.checkedBy).toBe("extractor-agent");
    expect(NodeSnapshotRecordSchema.safeParse({
      ...base,
      payload: {
        ...base.payload,
        node: {
          ...node,
          selfCheck: {
            ...node.selfCheck,
            checkedBy: "robot",
          },
        },
      },
    }).success).toBe(false);
  });
});
