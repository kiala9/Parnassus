import {
  HookDocumentV1Schema,
  VolumeMapDocumentV1Schema,
} from "@muses/writing-contracts";
import { describe, expect, it } from "vitest";
import {
  parseHookDocument,
  serializeHookDocument,
} from "./hook-codec.js";
import {
  parseVolumeMapDocument,
  serializeVolumeMapDocument,
} from "./volume-map-codec.js";

const validHook = {
  id: "H001",
  description: "梦中白影的预警过于准确",
  type: "manipulation",
  status: "planted" as const,
  startChapter: 0,
  lastAdvancedChapter: 0,
  expectedPayoff: "主角识破情报与动机可以分离",
  payoffTiming: "mid-arc" as const,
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

describe("schema ↔ codec 同源", () => {
  it("codec 产出的 canonical 文本，parse 回来必然通过 schema", () => {
    const hooks = [
      validHook,
      { ...validHook, id: "H002", coreHook: false },
      { ...validHook, id: "H003" },
    ];
    const canonical = serializeHookDocument(hooks);
    const reparsed = parseHookDocument(canonical);
    for (const hook of reparsed.document) {
      expect(HookDocumentV1Schema.safeParse(hook).success).toBe(true);
    }
  });

  it("schema 通过的 volume map，serialize→parse 逐字节稳定", () => {
    const document = {
      volumes: ["V001", "V002", "V003", "V004", "V005"].map((id) => ({
        ...validVolume,
        id,
      })),
      pacingPrinciples: ["p1", "p2", "p3", "p4", "p5", "p6"],
    };
    expect(VolumeMapDocumentV1Schema.safeParse(document).success).toBe(true);
    const once = serializeVolumeMapDocument(document);
    const twice = serializeVolumeMapDocument(parseVolumeMapDocument(once).document);
    expect(twice).toBe(once);
  });
});
