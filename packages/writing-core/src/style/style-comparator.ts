/**
 * StyleComparator — compute drift between a new fingerprint and a frozen baseline.
 *
 * Drift is **read-only**: the output is a StyleDrift describing axes that
 * moved beyond a noise floor. The comparator never touches prose. Callers
 * (Pipeline.approve when a baseline exists) emit a `style.drift` event.
 *
 * Thresholds chosen by ear (no training data yet):
 *   - sentence-length mean: > 25% relative change → flag
 *   - dialogue ratio: > 0.10 absolute change → flag
 *   - AI-tell density: > 50% relative change OR > 0.5 abs change → flag
 *   - avg paragraph length: > 30% relative change → flag
 *   - top-bigram jaccard: < 0.4 → flag (i.e. less than 40% overlap)
 */

import type { StyleDrift, StyleFingerprint } from "@muses/writing-contracts";

export function compareStyle(
  baseline: StyleFingerprint,
  current: StyleFingerprint,
): StyleDrift {
  const axes: StyleDrift["axes"] = [];

  // ---- sentence length ----
  const slBase = baseline.sentenceLength.meanChars;
  const slNow = current.sentenceLength.meanChars;
  const slRel = slBase > 0 ? Math.abs(slNow - slBase) / slBase : 0;
  if (slRel > 0.25) {
    axes.push({
      dimension: "sentenceLength",
      delta: slNow - slBase,
      note: `Mean sentence length ${slNow.toFixed(1)} vs baseline ${slBase.toFixed(1)} (${(slRel * 100).toFixed(0)}% change).`,
    });
  }

  // ---- dialogue ratio ----
  const drDelta = current.dialogueRatio - baseline.dialogueRatio;
  if (Math.abs(drDelta) > 0.1) {
    axes.push({
      dimension: "dialogueRatio",
      delta: drDelta,
      note: `Dialogue ratio ${(current.dialogueRatio * 100).toFixed(0)}% vs baseline ${(baseline.dialogueRatio * 100).toFixed(0)}%.`,
    });
  }

  // ---- AI tells ----
  const tellBase = baseline.aiTellsPer1k;
  const tellNow = current.aiTellsPer1k;
  const tellRel = tellBase > 0 ? Math.abs(tellNow - tellBase) / tellBase : 0;
  if (Math.abs(tellNow - tellBase) > 0.5 || tellRel > 0.5) {
    axes.push({
      dimension: "aiTellsPer1k",
      delta: tellNow - tellBase,
      note: `AI-tell density ${tellNow.toFixed(2)}/1k vs baseline ${tellBase.toFixed(2)}/1k.`,
    });
  }

  // ---- avg paragraph length ----
  const pBase = baseline.avgParagraphChars;
  const pNow = current.avgParagraphChars;
  const pRel = pBase > 0 ? Math.abs(pNow - pBase) / pBase : 0;
  if (pRel > 0.3) {
    axes.push({
      dimension: "avgParagraphChars",
      delta: pNow - pBase,
      note: `Avg paragraph ${pNow.toFixed(0)} chars vs baseline ${pBase.toFixed(0)} (${(pRel * 100).toFixed(0)}% change).`,
    });
  }

  // ---- top-bigrams Jaccard ----
  const baseSet = new Set(baseline.topBigrams.map((b) => b.bigram));
  const nowSet = new Set(current.topBigrams.map((b) => b.bigram));
  const intersection = [...nowSet].filter((b) => baseSet.has(b)).length;
  const union = new Set([...baseSet, ...nowSet]).size;
  const jaccard = union > 0 ? intersection / union : 1;
  if (jaccard < 0.4) {
    axes.push({
      dimension: "topBigrams",
      delta: -(1 - jaccard),
      note: `Top bigram overlap with baseline only ${(jaccard * 100).toFixed(0)}%; vocabulary may have drifted.`,
    });
  }

  // Score = number of axes flagged, normalized by 5 max axes.
  const score = Math.min(1, axes.length / 5);
  return { score, axes };
}
