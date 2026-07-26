import { describe, expect, it } from "vitest";
import {
  encodeStoryFrameDocumentV2,
  parseStoryFrameDocumentV2,
  parseVolumeMapDocument,
  serializeVolumeMapDocument,
} from "@muses/writing-formats";
import { runTool } from "../index.js";
import { submitStoryFrameTool, submitVolumeMapTool } from "./index.js";

const volume = (id: string) => ({
  id,
  title: "卷名",
  theme: "主题",
  emotionalArc: "升",
  objective: "目标",
  keyResults: ["a", "b", "c"],
  bridgePromise: "桥",
  irreversibleEvent: "不可逆",
});

const fiveVolumes = ["V001", "V002", "V003", "V004", "V005"].map(volume);
const sixPrinciples = ["p1", "p2", "p3", "p4", "p5", "p6"];

describe("submit_volume_map", () => {
  it("产出的 canonical 文本能被 codec 逐字节接受，且往返不丢字段", () => {
    const input = { volumes: fiveVolumes, pacingPrinciples: sixPrinciples };
    const outcome = runTool(submitVolumeMapTool, input);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const canonical = outcome.value as string;

    const reparsed = parseVolumeMapDocument(canonical);
    expect(reparsed.document).toEqual(input);
    expect(serializeVolumeMapDocument(reparsed.document)).toBe(canonical);
  });

  it("卷数不等于 5 时给出可执行的 fix", () => {
    const outcome = runTool(submitVolumeMapTool, {
      volumes: fiveVolumes.slice(0, 4),
      pacingPrinciples: sixPrinciples,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("volumes");
    expect(outcome.errors[0]!.expected).toContain("5");
    expect(outcome.errors[0]!.fix.length).toBeGreaterThan(0);
  });

  it("卷 id 乱序时点名到具体下标", () => {
    const outcome = runTool(submitVolumeMapTool, {
      volumes: [volume("V001"), volume("V003"), volume("V002"), volume("V004"), volume("V005")],
      pacingPrinciples: sixPrinciples,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("volumes[1].id");
  });

  it("某卷 KR 不是 3 条时点名到那一卷", () => {
    const broken = [...fiveVolumes];
    broken[2] = { ...volume("V003"), keyResults: ["only-one"] };
    const outcome = runTool(submitVolumeMapTool, {
      volumes: broken,
      pacingPrinciples: sixPrinciples,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("volumes[2].keyResults");
  });

  it("节奏原则不是 6 条时报错", () => {
    const outcome = runTool(submitVolumeMapTool, {
      volumes: fiveVolumes,
      pacingPrinciples: sixPrinciples.slice(0, 5),
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("pacingPrinciples");
  });
});

describe("submit_story_frame", () => {
  const storyFrame = {
    schemaVersion: 2 as const,
    cards: [
      {
        id: "theme_tone" as const,
        theme: "成长",
        tone: "冷峻",
        emotionalPromise: "破局",
        protagonistDirection: "直面",
      },
      {
        id: "conflict_stakes" as const,
        coreConflict: "灭门",
        stakes: "身家",
        protagonistEntryId: "codex:character:shen",
        opponentEntryIds: ["codex:character:wang", "codex:character:li"],
      },
      { id: "stage_layers" as const, frontstage: "江湖", backstage: "朝堂" },
      { id: "ending_objective" as const, finalImage: "雪", objective: "真相公开" },
    ] as const,
  };

  it("产出的 canonical sentinel-v2 文本往返不丢字段", () => {
    const outcome = runTool(submitStoryFrameTool, storyFrame);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const canonical = outcome.value as string;
    expect(canonical).toContain("---END_STORY_FRAME---");
    const reparsed = parseStoryFrameDocumentV2(canonical);
    expect(reparsed.document).toEqual(storyFrame);
    expect(encodeStoryFrameDocumentV2(reparsed.document)).toBe(canonical);
  });

  it("对手 id 少于 2 个时报错", () => {
    const broken = {
      ...storyFrame,
      cards: storyFrame.cards.map((card) =>
        card.id === "conflict_stakes"
          ? { ...card, opponentEntryIds: ["codex:character:wang"] }
          : card,
      ),
    };
    const outcome = runTool(submitStoryFrameTool, broken);
    expect(outcome.ok).toBe(false);
  });

  it("缺 schemaVersion 时被 schema 拒收", () => {
    const { schemaVersion: _omitted, ...withoutVersion } = storyFrame;
    expect(runTool(submitStoryFrameTool, withoutVersion).ok).toBe(false);
  });
});
