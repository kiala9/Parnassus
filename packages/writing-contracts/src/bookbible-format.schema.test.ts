import { describe, expect, it } from "vitest";
import {
  HookDocumentV1Schema,
  VolumeMapDocumentV1Schema,
} from "./bookbible-format.js";

const validHook = {
  id: "H001",
  description: "梦中白影的预警过于准确",
  type: "manipulation",
  status: "planted",
  startChapter: 0,
  lastAdvancedChapter: 0,
  expectedPayoff: "主角识破情报与动机可以分离",
  payoffTiming: "mid-arc",
  coreHook: true,
  notes: "",
};

const validVolume = {
  id: "V001",
  title: "起",
  theme: "主题",
  emotionalArc: "升",
  objective: "目标",
  keyResults: ["a", "b", "c"],
  bridgePromise: "桥",
  irreversibleEvent: "不可逆",
};

describe("HookDocumentV1Schema", () => {
  it("accepts a canonical hook", () => {
    expect(HookDocumentV1Schema.safeParse(validHook).success).toBe(true);
  });

  it("rejects the id shapes the model actually produced (draft-10)", () => {
    for (const id of ["hook-001", "hook_001", "H1", "001"]) {
      expect(HookDocumentV1Schema.safeParse({ ...validHook, id }).success).toBe(false);
    }
  });

  it("rejects status values outside the codec set", () => {
    expect(HookDocumentV1Schema.safeParse({ ...validHook, status: "open" }).success).toBe(false);
  });

  it("rejects a non-boolean coreHook", () => {
    expect(HookDocumentV1Schema.safeParse({ ...validHook, coreHook: "yes" }).success).toBe(false);
  });

  it("rejects unknown keys", () => {
    expect(
      HookDocumentV1Schema.safeParse({ ...validHook, priority: "high" }).success,
    ).toBe(false);
  });
});

describe("VolumeMapDocumentV1Schema", () => {
  it("accepts a five-volume document", () => {
    const document = {
      volumes: ["V001", "V002", "V003", "V004", "V005"].map((id) => ({ ...validVolume, id })),
      pacingPrinciples: ["p1", "p2", "p3", "p4", "p5", "p6"],
    };
    expect(VolumeMapDocumentV1Schema.safeParse(document).success).toBe(true);
  });

  it("rejects empty narrative fields", () => {
    expect(
      VolumeMapDocumentV1Schema.safeParse({
        volumes: [{ ...validVolume, theme: "  " }],
        pacingPrinciples: ["p1"],
      }).success,
    ).toBe(false);
  });

  it("rejects unknown keys inside a volume", () => {
    expect(
      VolumeMapDocumentV1Schema.safeParse({
        volumes: [{ ...validVolume, mood: "dark" }],
        pacingPrinciples: ["p1"],
      }).success,
    ).toBe(false);
  });
});
