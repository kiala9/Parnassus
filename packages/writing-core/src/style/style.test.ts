/**
 * Style fingerprint / comparator / baseline-store tests.
 *
 * Covers the user-facing promises:
 *  - analyzeStyle produces stable metrics for the same prose
 *  - the comparator does NOT flag near-identical prose
 *  - the comparator DOES flag obvious drift (paragraph length, AI tells)
 *  - baseline store freezes at exactly N chapters, persists to disk
 */

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { analyzeStyle, aggregateFingerprints } from "./style-analyzer.js";
import { compareStyle } from "./style-comparator.js";
import { StyleBaselineStore } from "./style-baseline-store.js";

const SAMPLE_PROSE = `林秋蹲在文书房窗外，夜风凉透瓦缝。

他翻了三本名册，找到那一页。父亲的名字写在末尾，被一个红点盖住。

「这是什么记号？」他低声自语。

撕下那一页，揣进怀里。`;

describe("analyzeStyle", () => {
  it("produces consistent metrics for the same prose", () => {
    const a = analyzeStyle(SAMPLE_PROSE, 1);
    const b = analyzeStyle(SAMPLE_PROSE, 1);
    expect(a).toEqual(b);
  });

  it("counts sentences split by [。！？]", () => {
    const fp = analyzeStyle(SAMPLE_PROSE, 1);
    expect(fp.totalSentences).toBeGreaterThan(0);
    expect(fp.sentenceLength.meanChars).toBeGreaterThan(0);
  });

  it("detects dialogue inside 「…」", () => {
    const fp = analyzeStyle(SAMPLE_PROSE, 1);
    expect(fp.dialogueRatio).toBeGreaterThan(0);
  });

  it("flags AI-tell words", () => {
    const heavyTells = "他仿佛感到不禁愤怒，宛如猛地觉醒，不由自主。";
    const fp = analyzeStyle(heavyTells, 1);
    expect(fp.aiTellsPer1k).toBeGreaterThan(50);
  });

  it("returns zeros gracefully for empty prose", () => {
    const fp = analyzeStyle("", 1);
    expect(fp.totalChars).toBe(0);
    expect(fp.sentenceLength.meanChars).toBe(0);
    expect(fp.dialogueRatio).toBe(0);
  });
});

describe("aggregateFingerprints", () => {
  it("averages numeric axes across inputs", () => {
    const a = analyzeStyle("短句。短句。", 1);
    const b = analyzeStyle("这是一个稍微长一些的句子，里面有一些细节。", 2);
    const agg = aggregateFingerprints([a, b]);
    expect(agg.chapter).toBe(0);
    expect(agg.totalSentences).toBeGreaterThan(0);
    expect(agg.sentenceLength.meanChars).toBeCloseTo(
      (a.sentenceLength.meanChars + b.sentenceLength.meanChars) / 2,
      1,
    );
  });

  it("throws on empty input", () => {
    expect(() => aggregateFingerprints([])).toThrow(/empty/i);
  });
});

describe("compareStyle", () => {
  it("does not flag near-identical prose", () => {
    const baseline = analyzeStyle(SAMPLE_PROSE, 1);
    const current = analyzeStyle(SAMPLE_PROSE, 2);
    const drift = compareStyle(baseline, current);
    expect(drift.score).toBe(0);
    expect(drift.axes).toHaveLength(0);
  });

  it("flags a sudden spike in AI-tell density", () => {
    const baseline = analyzeStyle(SAMPLE_PROSE, 1);
    const drifty = analyzeStyle(
      "他仿佛感到不禁愤怒，宛如猛地觉醒，不由自主。仿佛！不禁！宛如！",
      2,
    );
    const drift = compareStyle(baseline, drifty);
    expect(drift.axes.some((a) => a.dimension === "aiTellsPer1k")).toBe(true);
    expect(drift.score).toBeGreaterThan(0);
  });

  it("flags a paragraph-length shift", () => {
    const short = analyzeStyle(
      "短。\n\n短。\n\n短。\n\n短。",
      1,
    );
    const long = analyzeStyle(
      "这是一个非常长的段落，里面有大量的描写、铺陈和叙述者的内心独白，整段都没有换行没有停歇，连绵不绝犹如长河奔涌一气呵成绝不停止。",
      2,
    );
    const drift = compareStyle(short, long);
    expect(drift.axes.some((a) => a.dimension === "avgParagraphChars")).toBe(true);
  });
});

describe("StyleBaselineStore", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "muses-style-"));
  });

  afterEach(() => {
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  it("freezes after exactly N recordings and persists to disk", () => {
    const store = new StyleBaselineStore({
      bookId: "book-x",
      baselineSize: 3,
      rootDir: tmp,
    });
    expect(store.hasBaseline()).toBe(false);

    const r1 = store.recordChapter(1, SAMPLE_PROSE);
    expect(r1.baselineJustFrozen).toBe(false);
    expect(r1.drift).toBeUndefined();
    expect(store.hasBaseline()).toBe(false);

    const r2 = store.recordChapter(2, SAMPLE_PROSE);
    expect(r2.baselineJustFrozen).toBe(false);
    expect(store.hasBaseline()).toBe(false);

    const r3 = store.recordChapter(3, SAMPLE_PROSE);
    expect(r3.baselineJustFrozen).toBe(true);
    expect(r3.baseline?.sourceChapters).toEqual([1, 2, 3]);
    expect(store.hasBaseline()).toBe(true);
    expect(
      existsSync(path.join(tmp, ".swarm", "style", "baseline.json")),
    ).toBe(true);
  });

  it("returns drift for chapters recorded after the baseline is frozen", () => {
    const store = new StyleBaselineStore({
      bookId: "book-x",
      baselineSize: 2,
    });
    store.recordChapter(1, SAMPLE_PROSE);
    store.recordChapter(2, SAMPLE_PROSE);
    const r3 = store.recordChapter(
      3,
      "他仿佛、不禁、宛如、猛地、不由——这一切都仿佛、不禁、宛如、猛地、不由不可避免。",
    );
    expect(r3.drift).toBeDefined();
    expect(r3.drift!.axes.length).toBeGreaterThan(0);
  });

  it("hydrates the baseline from disk on construction", () => {
    const a = new StyleBaselineStore({
      bookId: "book-x",
      baselineSize: 1,
      rootDir: tmp,
    });
    a.recordChapter(1, SAMPLE_PROSE);
    expect(a.hasBaseline()).toBe(true);

    const b = new StyleBaselineStore({
      bookId: "book-x",
      baselineSize: 1,
      rootDir: tmp,
    });
    expect(b.hasBaseline()).toBe(true);
    expect(b.current()?.sourceChapters).toEqual([1]);
  });
});
