/**
 * Component 5 v4 (spec §7.1) — deterministic glue between the feed-dog
 * queue and the reconciler-watchdog agent. All pure: memo stamping, clip
 * location in the revised draft, and the pre-cut extraction slice (only
 * the entries a memo's entities/anchors implicate — never the full
 * extraction data, never a truth dump).
 */

import type {
  FeedDogMemo,
  StatePatchProposal,
  StoryConflictWarning,
} from "@muses/writing-contracts";
import { genId } from "../util/id.js";
import type { FeedDogMemoDraft } from "./feed-dog-queue.js";

/** Structural twin of writing-agents' WatchdogClip (core cannot depend on
 *  agents; TS structural typing keeps them interchangeable). */
export interface WatchdogClipData {
  readonly anchorText: string;
  readonly excerpt?: string;
}

export function stampFeedDogMemo(
  draft: FeedDogMemoDraft,
  roundIndex: number,
): FeedDogMemo {
  return { ...draft, memoId: genId("fdm"), roundIndex };
}

const CLIP_RADIUS_CHARS = 120;
const SYNTH_ANCHOR_MAX_CHARS = 60;

/**
 * Head of the changed region of `revisedText` vs `parentText` (common
 * prefix/suffix stripped), capped at 60 chars — a locate-by-text anchor
 * into the live draft. undefined when the texts are identical or the
 * change was a pure deletion (nothing new to anchor on).
 */
export function changedRegionAnchor(
  parentText: string,
  revisedText: string,
): string | undefined {
  if (parentText === revisedText) return undefined;
  let prefix = 0;
  const maxPrefix = Math.min(parentText.length, revisedText.length);
  while (prefix < maxPrefix && parentText[prefix] === revisedText[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < maxPrefix - prefix
    && parentText[parentText.length - 1 - suffix] === revisedText[revisedText.length - 1 - suffix]
  ) suffix += 1;
  const changed = revisedText.slice(prefix, revisedText.length - suffix);
  if (changed.length === 0) return undefined; // pure deletion
  return changed.slice(0, SYNTH_ANCHOR_MAX_CHARS);
}

/**
 * Ch28 field bug (2026-06-12) backstop — the trust asymmetry's blind spot:
 * a reviser round that FIXES a fact-level 小CA issue (e.g. bridging a
 * missing_transition) may not self-declare any entityImpact, so the dog
 * starves, extraction never updates, and the deterministic 小CA re-check
 * re-flags the same warning forever. When the round's selected issues
 * include a 小CA warning whose subject got no memo, the handler feeds the
 * dog from the warning itself: subject as entity, the round's changed text
 * region (fallback: the subject) as anchor.
 */
export function synthesizeSmallCaMemoDraft(
  warning: StoryConflictWarning,
  changedAnchor: string | undefined,
): FeedDogMemoDraft {
  const note =
    `小CA 兜底申报（reviser 本轮针对该 issue 修订了正文但未自检申报）：`
    + `[${warning.kind}] ${warning.explanation}`
    + (warning.suggestedAction ? `；建议动作：${warning.suggestedAction}` : "")
    + `。请核对相关事实是否需要增补/修订（如补过渡事实、更替旧事实）。`;
  return {
    kind: "modified",
    entities: [warning.subject],
    spans: [{
      anchorText: changedAnchor ?? warning.subject,
      note: changedAnchor !== undefined
        ? "本轮正文变更区起始处"
        : "本轮变更区不可定位（可能为纯删除），以主体名定位",
    }],
    note,
  };
}

/**
 * Locate each memo anchor in the revised draft and cut a ±120-char excerpt.
 * Unlocatable anchors (tombstones — the source text was deleted) yield a
 * clip without an excerpt; the watchdog works off the declaration alone.
 */
export function buildWatchdogClips(
  memos: ReadonlyArray<FeedDogMemo>,
  revisedText: string,
): WatchdogClipData[] {
  const seen = new Set<string>();
  const clips: WatchdogClipData[] = [];
  for (const memo of memos) {
    for (const span of memo.spans) {
      if (seen.has(span.anchorText)) continue;
      seen.add(span.anchorText);
      const idx = revisedText.indexOf(span.anchorText);
      if (idx < 0) {
        clips.push({ anchorText: span.anchorText });
        continue;
      }
      const start = Math.max(0, idx - CLIP_RADIUS_CHARS);
      const end = Math.min(
        revisedText.length,
        idx + span.anchorText.length + CLIP_RADIUS_CHARS,
      );
      clips.push({ anchorText: span.anchorText, excerpt: revisedText.slice(start, end) });
    }
  }
  return clips;
}

/**
 * Render the extraction-scratch entries the memos implicate: facts whose
 * subject/object/evidence mention a memo entity, hooks whose description
 * does, characters by name, plus this chapter's summary entry. Substring
 * matching is deliberately loose — over-inclusion costs a few hundred
 * tokens, under-inclusion blinds the watchdog (it may only reference ids
 * present in the slice).
 */
export function renderExtractionSlice(
  proposal: StatePatchProposal,
  memos: ReadonlyArray<FeedDogMemo>,
): string {
  const entities = [...new Set(memos.flatMap((m) => m.entities))];
  const mentions = (text: string | undefined): boolean =>
    text !== undefined && entities.some((e) => text.includes(e));

  const delta = proposal.jsonDelta;
  const lines: string[] = [];

  const facts = delta.temporalFactOps?.upsert ?? [];
  for (const f of facts) {
    if (!mentions(f.subject) && !mentions(f.object) && !mentions(f.evidenceQuote)) continue;
    lines.push(
      `- fact ${f.id}: ${f.subject} ${f.predicate} ${f.object}`
      + ` (validFrom ${f.validFrom}, source ${f.sourceChapter})`
      + (f.evidenceQuote ? ` 证据:「${f.evidenceQuote}」` : ""),
    );
  }
  const retracted = delta.temporalFactOps?.retract ?? [];
  if (retracted.length > 0) {
    lines.push(`- 已点名更替的旧事实 id: ${retracted.join(", ")}`);
  }
  for (const h of delta.hookOps?.upsert ?? []) {
    if (!mentions(h.description) && !mentions(h.id)) continue;
    lines.push(`- hook ${h.id}: ${h.description} (status ${h.status})`);
  }
  for (const c of delta.characterOps?.upsert ?? []) {
    if (!mentions(c.name)) continue;
    lines.push(`- character ${c.name}: ${c.currentState ?? ""} @${c.currentLocation ?? ""}`);
  }
  const summary = delta.summaryAppends.find((s) => s.chapter === delta.chapter);
  if (summary) {
    lines.push(`- 本章摘要(events): ${summary.events}`);
  }
  return lines.join("\n");
}
