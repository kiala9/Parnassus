import { describe, expect, it } from "vitest";
import {
  parseHookDocument,
  parseVolumeMapDocument,
  resolveBookBibleSemanticTarget,
  resolveSemanticTargetFromSourceMap,
  serializeHookDocument,
  serializeVolumeMapDocument,
  stableContentHash,
} from "./index.js";

const HOOKS = serializeHookDocument([
  {
    id: "H001",
    description: "父亲名字旁的红点",
    type: "mystery",
    status: "planted",
    startChapter: 0,
    lastAdvancedChapter: 0,
    expectedPayoff: "查清父亲案卷",
    payoffTiming: "mid-arc",
    coreHook: true,
    notes: "",
  },
]);

const VOLUME = serializeVolumeMapDocument({
  volumes: [
    {
      id: "V001",
      title: "潮起",
      theme: "主题正文",
      emotionalArc: "弧",
      objective: "目标",
      keyResults: ["KR甲", "KR乙"],
      bridgePromise: "桥",
      irreversibleEvent: "不可逆",
    },
  ],
  pacingPrinciples: ["节奏甲", "节奏乙"],
});

describe("resolveBookBibleSemanticTarget", () => {
  it("maps a unique Hook field range to recordId+field", () => {
    const parsed = parseHookDocument(HOOKS);
    const desc = parsed.sourceMap.entries.find(
      (entry) =>
        entry.target.section === "pending_hooks"
        && entry.target.recordId === "H001"
        && entry.target.field === "description",
    )!;
    const result = resolveBookBibleSemanticTarget({
      section: "pendingHooks",
      sectionText: HOOKS,
      anchor: {
        matchQuality: "exact",
        charStart: desc.range.from,
        charEnd: desc.range.to,
      },
      knownMap: parsed.sourceMap,
    });
    expect(result).toEqual({
      available: true,
      target: { section: "pending_hooks", recordId: "H001", field: "description" },
    });
    expect(parsed.sourceMap.contentHash).toBe(stableContentHash(HOOKS));
  });

  it("maps unique volume theme and list item targets", () => {
    const parsed = parseVolumeMapDocument(VOLUME);
    const theme = parsed.sourceMap.entries.find(
      (entry) => "field" in entry.target && entry.target.field === "theme",
    )!;
    const kr0 = parsed.sourceMap.entries.find(
      (entry) => "list" in entry.target && entry.target.list === "keyResults" && entry.target.index === 0,
    )!;

    expect(
      resolveSemanticTargetFromSourceMap(parsed.sourceMap, {
        matchQuality: "exact",
        charStart: theme.range.from,
        charEnd: theme.range.to,
      }).target,
    ).toEqual({ section: "volume_map", volumeId: "V001", field: "theme" });

    expect(
      resolveSemanticTargetFromSourceMap(parsed.sourceMap, {
        matchQuality: "exact",
        charStart: kr0.range.from,
        charEnd: kr0.range.to,
      }).target,
    ).toEqual({ section: "volume_map", volumeId: "V001", list: "keyResults", index: 0 });
  });

  it("returns unavailable without char range or without matches", () => {
    const parsed = parseHookDocument(HOOKS);
    expect(
      resolveSemanticTargetFromSourceMap(parsed.sourceMap, { matchQuality: "none" }),
    ).toMatchObject({ available: false, reason: "no_range" });

    expect(
      resolveSemanticTargetFromSourceMap(parsed.sourceMap, {
        matchQuality: "exact",
        charStart: 0,
        charEnd: 1,
      }),
    ).toMatchObject({ available: false, reason: "no_match" });
  });

  it("re-parses when knownMap contentHash does not match current text", () => {
    const parsed = parseHookDocument(HOOKS);
    const desc = parsed.sourceMap.entries.find(
      (entry) =>
        entry.target.section === "pending_hooks" && entry.target.field === "description",
    )!;
    // stale map from different text
    const staleMap = { ...parsed.sourceMap, contentHash: "fnv1a64:deadbeef" };
    const result = resolveBookBibleSemanticTarget({
      section: "pendingHooks",
      sectionText: HOOKS,
      anchor: {
        matchQuality: "exact",
        charStart: desc.range.from,
        charEnd: desc.range.to,
      },
      knownMap: staleMap,
    });
    expect(result.available).toBe(true);
    expect(result.target).toEqual({
      section: "pending_hooks",
      recordId: "H001",
      field: "description",
    });
  });

  it("returns unavailable for unparseable section text", () => {
    const result = resolveBookBibleSemanticTarget({
      section: "pendingHooks",
      sectionText: "not a table",
      anchor: { matchQuality: "exact", charStart: 0, charEnd: 3 },
    });
    expect(result).toMatchObject({ available: false, reason: "no_source_map" });
  });

  it("returns ambiguous when multiple source-map entries contain the anchor (no narrowest pick)", () => {
    const parsed = parseHookDocument(HOOKS);
    // Parent-ish wide span + nested field both contain the same caret → ambiguous.
    const desc = parsed.sourceMap.entries.find(
      (entry) =>
        entry.target.section === "pending_hooks"
        && entry.target.recordId === "H001"
        && entry.target.field === "description",
    )!;
    const mid = Math.floor((desc.range.from + desc.range.to) / 2);
    const synthetic = {
      ...parsed.sourceMap,
      entries: [
        ...parsed.sourceMap.entries,
        {
          target: {
            section: "pending_hooks" as const,
            recordId: "H001",
            field: "notes" as const,
          },
          range: { from: desc.range.from - 5, to: desc.range.to + 5 },
        },
      ],
    };
    const result = resolveSemanticTargetFromSourceMap(synthetic, {
      matchQuality: "exact",
      charStart: mid,
      charEnd: mid,
    });
    expect(result).toEqual({ available: false, reason: "ambiguous" });
  });
});
