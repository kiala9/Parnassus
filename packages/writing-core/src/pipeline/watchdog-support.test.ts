import { describe, expect, it } from "vitest";
import type { FeedDogMemo, StatePatchProposal } from "@muses/writing-contracts";
import {
  buildWatchdogClips,
  changedRegionAnchor,
  renderExtractionSlice,
  stampFeedDogMemo,
  synthesizeSmallCaMemoDraft,
} from "./watchdog-support.js";

function memo(anchors: string[], entities: string[] = ["腰牌"]): FeedDogMemo {
  return {
    memoId: "m-1",
    roundIndex: 2,
    kind: "modified",
    entities,
    spans: anchors.map((anchorText) => ({ anchorText })),
  };
}

describe("stampFeedDogMemo", () => {
  it("stamps memoId + roundIndex onto a draft", () => {
    const stamped = stampFeedDogMemo(
      { kind: "created", entities: ["林秋"], spans: [{ anchorText: "锚" }] },
      3,
    );
    expect(stamped.roundIndex).toBe(3);
    expect(stamped.memoId).toMatch(/^fdm/);
  });
});

describe("buildWatchdogClips", () => {
  const text = "开头铺垫。".repeat(30) + "他把腰牌塞回了灰袍人手里。" + "后续段落。".repeat(30);

  it("cuts a ±120-char excerpt around a locatable anchor", () => {
    const clips = buildWatchdogClips([memo(["他把腰牌塞回了灰袍人手里"])], text);
    expect(clips).toHaveLength(1);
    expect(clips[0]?.excerpt).toContain("他把腰牌塞回了灰袍人手里");
    expect(clips[0]!.excerpt!.length).toBeLessThanOrEqual(120 * 2 + 12);
  });

  it("unlocatable anchors yield excerpt-less tombstone clips; duplicates dedup", () => {
    const clips = buildWatchdogClips(
      [memo(["已删除的句子"]), memo(["已删除的句子"])],
      text,
    );
    expect(clips).toHaveLength(1);
    expect(clips[0]?.excerpt).toBeUndefined();
  });
});

describe("renderExtractionSlice", () => {
  const proposal = {
    proposalId: "p-1",
    chapter: 7,
    jsonDelta: {
      chapter: 7,
      summaryAppends: [{ chapter: 7, events: "腰牌易手与夜探" }],
      summaryConsolidations: [],
      temporalFactOps: {
        upsert: [
          {
            id: "tf-1", subject: "腰牌", predicate: "持有者", object: "赵四",
            validFrom: 7, validUntil: null, sourceChapter: 7,
            provenance: "extracted", confidence: 0.8, status: "canonical",
          },
          {
            id: "tf-2", subject: "林秋", predicate: "位置", object: "藏经楼",
            validFrom: 7, validUntil: null, sourceChapter: 7,
            provenance: "extracted", confidence: 0.8, status: "canonical",
          },
        ],
        retract: ["tf-old"],
        expire: [],
      },
      hookOps: {
        upsert: [{ id: "H1", description: "腰牌下落", status: "progressing" }],
        mention: [], resolve: [], defer: [],
      },
      characterOps: { upsert: [{ name: "林秋" }], remove: [] },
      notes: [],
    },
  } as unknown as StatePatchProposal;

  it("includes only entity-implicated entries + retract ids + chapter summary", () => {
    const slice = renderExtractionSlice(proposal, [memo([], ["腰牌"])]);
    expect(slice).toContain("tf-1");
    expect(slice).not.toContain("tf-2"); // 林秋 fact not implicated by 腰牌
    expect(slice).toContain("tf-old");
    expect(slice).toContain("H1");
    expect(slice).toContain("本章摘要");
  });

  it("multiple entities widen the slice", () => {
    const slice = renderExtractionSlice(proposal, [memo([], ["腰牌", "林秋"])]);
    expect(slice).toContain("tf-2");
    expect(slice).toContain("character 林秋");
  });
});

// Ch28 field bug (2026-06-12): the reviser bridged a missing_transition by
// inserting a movement paragraph but declared no entityImpact — zero memos,
// extraction facts unchanged, deterministic 小CA re-flagged the same warning
// every round. These helpers power the handler's forced-feed backstop: a
// selected smallCa issue whose subject got no memo this round is fed to the
// dog from the warning itself + the round's changed text region.
describe("changedRegionAnchor", () => {
  it("anchors at the head of the changed region of the revised text", () => {
    const parent = "甲段。乙段。丙段。";
    const revised = "甲段。乙段。新桥段：林秋移步石门。丙段。";
    const anchor = changedRegionAnchor(parent, revised);
    expect(anchor).toBeDefined();
    expect(anchor!.startsWith("新桥段")).toBe(true);
    expect(revised.includes(anchor!)).toBe(true); // locatable in live text
  });

  it("caps the anchor at 60 chars", () => {
    const parent = "开头。结尾。";
    const inserted = "插".repeat(200);
    const anchor = changedRegionAnchor(parent, `开头。${inserted}结尾。`);
    expect(anchor!.length).toBeLessThanOrEqual(60);
  });

  it("returns undefined when nothing changed or on pure deletion", () => {
    expect(changedRegionAnchor("同文。", "同文。")).toBeUndefined();
    expect(changedRegionAnchor("甲段。被删的话。乙段。", "甲段。乙段。")).toBeUndefined();
  });
});

describe("synthesizeSmallCaMemoDraft", () => {
  const warning = {
    id: "scw-1",
    kind: "missing_transition",
    severity: "warn",
    subject: "林秋",
    predicateFamily: "location",
    oldFactIds: ["tf-a"],
    newFactIds: ["tf-b"],
    chapters: [27, 28],
    explanation: "缺少从廊柱到石门的过渡",
    suggestedAction: "补移动桥段",
  } as never;

  it("builds a modified-kind draft anchored at the changed region", () => {
    const draft = synthesizeSmallCaMemoDraft(warning, "新桥段：林秋移步石门。");
    expect(draft.kind).toBe("modified");
    expect(draft.entities).toEqual(["林秋"]);
    expect(draft.spans).toHaveLength(1);
    expect(draft.spans[0]!.anchorText).toBe("新桥段：林秋移步石门。");
    expect(draft.note).toContain("missing_transition");
    expect(draft.note).toContain("缺少从廊柱到石门的过渡");
    expect(draft.note).toContain("兜底");
  });

  it("falls back to the subject as anchor when no changed region exists", () => {
    const draft = synthesizeSmallCaMemoDraft(warning, undefined);
    expect(draft.spans[0]!.anchorText).toBe("林秋");
  });
});
