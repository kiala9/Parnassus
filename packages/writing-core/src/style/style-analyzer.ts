/**
 * StyleAnalyzer — compute a StyleFingerprint from prose.
 *
 * Decisions (intentionally simple — this isn't ML, it's a tripwire):
 *   - Sentence split: any run not containing 。！？!?, then trimmed.
 *   - Paragraph split: blank-line separated.
 *   - "Bigram" = adjacent CJK or alpha char pair, ignoring whitespace /
 *     punctuation / quotes. Useful as a poor-man's word-frequency proxy
 *     since CJK doesn't word-tokenize naturally.
 *   - Dialogue: chars inside 「」 / 『』 / " " / ' '.
 *   - AI-tells: count of literal occurrences of 仿佛/不禁/宛如/竟/猛地/不由.
 *
 * Anything more sophisticated belongs in P4 as an optional skill.
 */

import type { StyleFingerprint } from "@muses/writing-contracts";

const AI_TELL_WORDS = ["仿佛", "不禁", "宛如", "竟", "猛地", "不由"] as const;

const SENTENCE_DELIMITER_RE = /[。！？!?]+/;
const DIALOGUE_PAIRS: ReadonlyArray<[string, string]> = [
  ["「", "」"],
  ["『", "』"],
  ["“", "”"], // " "
  ["‘", "’"], // ' '
];

const NON_BIGRAM_CHARS_RE = /[\s。！？，、；：、""''「」『』（）()，.!?,;:"'`~@#$%^&*+=\-_/\\|<>{}\[\]0-9]/u;

export interface AnalyzerOptions {
  /** Number of top bigrams to report. Default 20. */
  readonly topBigrams?: number;
}

export function analyzeStyle(
  text: string,
  chapter: number,
  options: AnalyzerOptions = {},
): StyleFingerprint {
  const topN = options.topBigrams ?? 20;
  const trimmed = text.trim();
  const totalChars = trimmed.length;

  // ---- paragraphs ----
  const paragraphs = trimmed
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const totalParagraphs = paragraphs.length;
  const avgParagraphChars = totalParagraphs > 0
    ? paragraphs.reduce((acc, p) => acc + p.length, 0) / totalParagraphs
    : 0;

  // ---- sentences ----
  const sentences = trimmed
    .split(SENTENCE_DELIMITER_RE)
    .map((s) => s.trim())
    .filter(Boolean);
  const totalSentences = sentences.length;
  const lengths = sentences.map((s) => s.length);
  const meanChars = totalSentences > 0
    ? lengths.reduce((a, b) => a + b, 0) / totalSentences
    : 0;
  const variance = totalSentences > 0
    ? lengths.reduce((a, len) => a + (len - meanChars) ** 2, 0) /
      totalSentences
    : 0;
  const stdChars = Math.sqrt(variance);
  const histogram = { short: 0, medium: 0, long: 0, huge: 0 };
  for (const len of lengths) {
    if (len <= 10) histogram.short++;
    else if (len <= 25) histogram.medium++;
    else if (len <= 50) histogram.long++;
    else histogram.huge++;
  }

  // ---- dialogue ----
  let dialogueChars = 0;
  for (const [open, close] of DIALOGUE_PAIRS) {
    let cursor = 0;
    while (true) {
      const openAt = trimmed.indexOf(open, cursor);
      if (openAt < 0) break;
      const closeAt = trimmed.indexOf(close, openAt + 1);
      if (closeAt < 0) break;
      dialogueChars += closeAt - openAt + 1;
      cursor = closeAt + 1;
    }
  }
  const dialogueRatio = totalChars > 0
    ? Math.min(1, dialogueChars / totalChars)
    : 0;

  // ---- AI tells ----
  let tellCount = 0;
  for (const word of AI_TELL_WORDS) {
    let cursor = 0;
    while (true) {
      const at = trimmed.indexOf(word, cursor);
      if (at < 0) break;
      tellCount++;
      cursor = at + word.length;
    }
  }
  const aiTellsPer1k = totalChars > 0 ? (tellCount * 1000) / totalChars : 0;

  // ---- bigrams ----
  const bigramCounts = new Map<string, number>();
  for (let i = 0; i < trimmed.length - 1; i++) {
    const a = trimmed.charAt(i);
    const b = trimmed.charAt(i + 1);
    if (NON_BIGRAM_CHARS_RE.test(a) || NON_BIGRAM_CHARS_RE.test(b)) continue;
    const bg = a + b;
    bigramCounts.set(bg, (bigramCounts.get(bg) ?? 0) + 1);
  }
  const topBigrams = [...bigramCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([bigram, count]) => ({
      bigram,
      ratePer1k: totalChars > 0 ? (count * 1000) / totalChars : 0,
    }));

  return {
    chapter,
    totalChars,
    totalSentences,
    totalParagraphs,
    sentenceLength: {
      count: totalSentences,
      meanChars,
      stdChars,
      histogram,
    },
    topBigrams,
    dialogueRatio,
    aiTellsPer1k,
    avgParagraphChars,
  };
}

/**
 * Average a list of fingerprints into a single baseline fingerprint.
 * Used after the first N chapters to freeze the style baseline.
 */
export function aggregateFingerprints(
  fingerprints: ReadonlyArray<StyleFingerprint>,
): StyleFingerprint {
  if (fingerprints.length === 0) {
    throw new Error("aggregateFingerprints: empty input");
  }
  const n = fingerprints.length;
  const mean = (sel: (f: StyleFingerprint) => number): number =>
    fingerprints.reduce((acc, f) => acc + sel(f), 0) / n;

  // Aggregate bigrams: union, average rates over fingerprints that had it.
  const bigramRates = new Map<string, number[]>();
  for (const fp of fingerprints) {
    for (const { bigram, ratePer1k } of fp.topBigrams) {
      const arr = bigramRates.get(bigram) ?? [];
      arr.push(ratePer1k);
      bigramRates.set(bigram, arr);
    }
  }
  const topBigrams = [...bigramRates.entries()]
    .map(([bigram, rates]) => ({
      bigram,
      ratePer1k: rates.reduce((a, b) => a + b, 0) / rates.length,
    }))
    .sort((a, b) => b.ratePer1k - a.ratePer1k)
    .slice(0, fingerprints[0]?.topBigrams.length ?? 20);

  const histogram = {
    short: Math.round(mean((f) => f.sentenceLength.histogram.short)),
    medium: Math.round(mean((f) => f.sentenceLength.histogram.medium)),
    long: Math.round(mean((f) => f.sentenceLength.histogram.long)),
    huge: Math.round(mean((f) => f.sentenceLength.histogram.huge)),
  };

  return {
    chapter: 0, // 0 marks "aggregate / baseline"
    totalChars: Math.round(mean((f) => f.totalChars)),
    totalSentences: Math.round(mean((f) => f.totalSentences)),
    totalParagraphs: Math.round(mean((f) => f.totalParagraphs)),
    sentenceLength: {
      count: Math.round(mean((f) => f.sentenceLength.count)),
      meanChars: mean((f) => f.sentenceLength.meanChars),
      stdChars: mean((f) => f.sentenceLength.stdChars),
      histogram,
    },
    topBigrams,
    dialogueRatio: mean((f) => f.dialogueRatio),
    aiTellsPer1k: mean((f) => f.aiTellsPer1k),
    avgParagraphChars: mean((f) => f.avgParagraphChars),
  };
}
