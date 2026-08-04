import { describe, expect, it } from "vitest";
import {
  encodeStoryFrameDocumentV2,
  parseHookDocument,
  parseStoryFrameDocumentV2,
  parseVolumeMapDocument,
  serializeVolumeMapDocument,
} from "@muses/writing-formats";
import { runTool } from "../index.js";
import {
  submitCodexEntriesTool,
  submitPendingHooksTool,
  submitStoryFrameTool,
  submitVolumeMapTool,
} from "./index.js";
import {
  fiveVolumes,
  hook,
  major,
  sixPrinciples,
  storyFrame,
  storyFrameSubmission,
  volume,
  healthyHooks,
  healthyEntries,
} from "./test-fixtures.js";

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

  it("卷名包含换行时 preflight 点名到具体字段", () => {
    const broken = [...fiveVolumes];
    broken[0] = { ...volume("V001"), title: "上篇\n下篇" };
    const outcome = runTool(submitVolumeMapTool, {
      volumes: broken,
      pacingPrinciples: sixPrinciples,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("volumes[0].title");
    expect(outcome.errors[0]!.fix).toContain("单行");
  });

  it("Key Result 包含换行时 preflight 点名到具体下标", () => {
    const broken = [...fiveVolumes];
    broken[1] = {
      ...volume("V002"),
      keyResults: ["第一行\n第二行", "b", "c"],
    };
    const outcome = runTool(submitVolumeMapTool, {
      volumes: broken,
      pacingPrinciples: sixPrinciples,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("volumes[1].keyResults[0]");
    expect(outcome.errors[0]!.fix).toContain("单行");
  });

  it("节奏原则包含换行时 preflight 点名到具体下标", () => {
    const outcome = runTool(submitVolumeMapTool, {
      volumes: fiveVolumes,
      pacingPrinciples: ["p1", "p2\ncontinued", "p3", "p4", "p5", "p6"],
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("pacingPrinciples[1]");
    expect(outcome.errors[0]!.fix).toContain("单行");
  });
});

describe("submit_story_frame", () => {
  it("accepts a Story Frame without asking Architect to write synopsis copy", () => {
    const outcome = runTool(submitStoryFrameTool, {
      storyFrameDocument: storyFrame,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value).toEqual({
      storyFrame: encodeStoryFrameDocumentV2(storyFrame),
    });
  });

  it("keeps the legacy synopsis gate and guidance truthful at the 160-character boundary", () => {
    const outcome = runTool(submitStoryFrameTool, {
      storyFrameDocument: storyFrame,
      synopsis: {
        text: "a".repeat(150),
        coverage: {
          titleExplanation: "aaaaaaaa",
          crisis: "aaaaaaaa",
          cheatMechanism: "aaaaaaaa",
          hook: "aaaaaaaa",
        },
      },
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({
        path: "synopsis.text",
        expected: "160-360 字的一段自然简介",
        got: "150 字",
      }),
    ]));
  });

  it("产出的 canonical sentinel-v2 文本往返不丢字段", () => {
    const outcome = runTool(submitStoryFrameTool, storyFrameSubmission);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const value = outcome.value as { synopsis: string; storyFrame: string };
    const canonical = value.storyFrame;
    expect(value.synopsis).toBe(storyFrameSubmission.synopsis.text);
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
    const outcome = runTool(submitStoryFrameTool, {
      ...storyFrameSubmission,
      storyFrameDocument: broken,
    });
    expect(outcome.ok).toBe(false);
  });

  it("缺 schemaVersion 时被 schema 拒收", () => {
    const { schemaVersion: _omitted, ...withoutVersion } = storyFrame;
    expect(runTool(submitStoryFrameTool, {
      ...storyFrameSubmission,
      storyFrameDocument: withoutVersion,
    }).ok).toBe(false);
  });

  it("四要素证据必须分别逐字来自简介正文", () => {
    const outcome = runTool(submitStoryFrameTool, {
      ...storyFrameSubmission,
      synopsis: {
        ...storyFrameSubmission.synopsis,
        coverage: {
          ...storyFrameSubmission.synopsis.coverage,
          crisis: "概括一下危机，但这句话并不存在于简介正文",
        },
      },
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({
        path: "synopsis.coverage.crisis",
        expected: expect.stringContaining("逐字出现在"),
      }),
    ]));
  });
});

describe("submit_pending_hooks", () => {
  it("产出的表能被 codec 接受", () => {
    const outcome = runTool(submitPendingHooksTool, { hooks: healthyHooks() });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(() => parseHookDocument(outcome.value as string)).not.toThrow();
  });

  it("少于 3 条时报错", () => {
    const outcome = runTool(submitPendingHooksTool, {
      hooks: [hook("H001"), hook("H002")],
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("hooks");
  });

  it("计数器非 0 时点名到那一行", () => {
    const outcome = runTool(submitPendingHooksTool, {
      hooks: [hook("H001"), hook("H002"), { ...hook("H003"), startChapter: 5 }],
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("hooks[2].startChapter");
  });

  it("id 重复时报错", () => {
    const outcome = runTool(submitPendingHooksTool, {
      hooks: [hook("H001"), hook("H001"), hook("H003")],
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("hooks[1].id");
  });
});

describe("submit_codex_entries", () => {
  it("拒收带自造字段的 voice（draft-10 的真实失败形态）", () => {
    const outcome = runTool(submitCodexEntriesTool, {
      entries: [{
        id: "codex:character:shen",
        kind: "character",
        name: "沈砚",
        data: {
          role: "protagonist",
          contrastDetail: "反差",
          motivation: { surface: "面", hidden: "隐" },
          weaknesses: ["弱"],
          blindSpots: ["盲"],
          quirkAllowlist: ["咬唇"],
          signatureTics: ["轻叩"],
          voice: { sentenceLength: "short", style: "冷" },
          growthArc: {
            initialFlaw: "f",
            currentStage: "denial",
            milestoneChapters: [],
          },
          behavioralConstraints: ["锁"],
          knownInfo: [],
          unknownInfo: [],
        },
      }],
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toContain("voice");
    expect(outcome.errors[0]!.fix).toContain("voice");
  });

  it("links[].targetId 悬空时点名到具体下标", () => {
    const outcome = runTool(submitCodexEntriesTool, {
      entries: [
        {
          ...major("codex:character:shen", "沈砚", "protagonist"),
          links: [{ targetId: "codex:character:ghost", role: "opposes" }],
        },
        major("codex:character:wang", "王长老", "antagonist"),
      ],
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("entries[0].links[0].targetId");
    expect(outcome.errors[0]!.got).toContain("codex:character:ghost");
    expect(outcome.errors[0]!.fix.length).toBeGreaterThan(0);
  });

  it("links 全部指向数组内 id 时通过", () => {
    const [shen, ...rest] = healthyEntries();
    const outcome = runTool(submitCodexEntriesTool, {
      entries: [
        { ...shen, links: [{ targetId: "codex:character:wang", role: "opposes" }] },
        ...rest,
      ],
    });
    expect(outcome.ok).toBe(true);
  });

  it("数组内 id 重复时报错", () => {
    const outcome = runTool(submitCodexEntriesTool, {
      entries: [
        major("codex:character:shen", "沈砚", "protagonist"),
        major("codex:character:shen", "另一个沈砚", "ally"),
      ],
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.errors[0]!.path).toBe("entries[1].id");
  });
});

describe("生成期深度下限（7d：下限即目标，模型会精准贴地板）", () => {
  it("hooks 恰好 3 条时收下但点名太薄", () => {
    const outcome = runTool(submitPendingHooksTool, {
      hooks: [hook("H001"), hook("H002", false), hook("H003", false)],
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    const thin = outcome.errors.find((e) => e.path === "hooks");
    expect(thin).toBeDefined();
    expect(thin!.expected).toContain("8");
    expect(thin!.fix.length).toBeGreaterThan(0);
  });

  it("hooks 达到 8 条时通过", () => {
    const hooks = Array.from({ length: 8 }, (_, i) =>
      hook(`H${String(i + 1).padStart(3, "0")}`, i === 0),
    );
    expect(runTool(submitPendingHooksTool, { hooks }).ok).toBe(true);
  });

  it("codex 条目太少时点名并给出分 kind 的目标", () => {
    const outcome = runTool(submitCodexEntriesTool, {
      entries: [
        major("codex:character:shen", "沈砚", "protagonist"),
        major("codex:character:wang", "王长老", "antagonist"),
      ],
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    const thin = outcome.errors.find((e) => e.path === "entries");
    expect(thin).toBeDefined();
    expect(thin!.fix).toMatch(/角色|world_rule/);
  });

  it("story frame 的核心字段太短时逐个点名", () => {
    const outcome = runTool(submitStoryFrameTool, {
      synopsis: storyFrameSubmission.synopsis,
      storyFrameDocument: {
        schemaVersion: 2,
        cards: [
          { id: "theme_tone", theme: "成长", tone: "冷峻", emotionalPromise: "破局", protagonistDirection: "直面" },
          {
            id: "conflict_stakes",
            coreConflict: "灭门",
            stakes: "身家",
            protagonistEntryId: "codex:character:shen",
            opponentEntryIds: ["codex:character:wang", "codex:character:li"],
          },
          { id: "stage_layers", frontstage: "江湖", backstage: "朝堂" },
          { id: "ending_objective", finalImage: "雪", objective: "真相公开" },
        ],
      },
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    const paths = outcome.errors.map((e) => e.path);
    expect(paths).toContain("storyFrameDocument.cards[0].theme");
    expect(paths).toContain("storyFrameDocument.cards[1].coreConflict");
    expect(outcome.errors[0]!.fix).toMatch(/60/);
  });
});
