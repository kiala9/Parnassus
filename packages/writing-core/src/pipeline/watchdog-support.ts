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
