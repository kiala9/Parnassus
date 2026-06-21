import type { EditAnchor, EditSegment } from "@muses/writing-contracts";

export type AnchorConflictReason =
  | "missing-anchor"
  | "ambiguous-anchor"
  | "overlapping-range";

export interface TextRange {
  start: number;
  end: number;
}

export type LocateResult =
  | { ok: true; range: TextRange }
  | { ok: false; reason: Exclude<AnchorConflictReason, "overlapping-range"> };

export interface ComposedSegmentResult {
  id: string;
  status: "pending" | "applied" | "conflict";
  reason?: AnchorConflictReason;
  rangeBefore?: TextRange;
  rangeAfter?: TextRange;
  appliedAt?: string;
}

export interface ComposeAnchoredSegmentsResult {
  finalText: string;
  changed: boolean;
  items: ComposedSegmentResult[];
}

export function locateAnchoredSegment(text: string, anchor: EditAnchor): LocateResult {
  const candidates = collectCandidateRanges(text, anchor);
  if (candidates.length === 0) {
    return { ok: false, reason: "missing-anchor" };
  }
  if (candidates.length > 1) {
    return { ok: false, reason: "ambiguous-anchor" };
  }
  return { ok: true, range: candidates[0]! };
}

export function composeAnchoredSegments(input: {
  baseText: string;
  segments: readonly EditSegment[];
  activeIds: readonly string[];
  now?: () => string;
}): ComposeAnchoredSegmentsResult {
  const activeIds = new Set(input.activeIds);
  const located = input.segments.map((segment) => {
    if (!activeIds.has(segment.id)) {
      return {
        segment,
        result: {
          id: segment.id,
          status: segment.status === "applied" ? "applied" : "pending",
        } satisfies ComposedSegmentResult,
      };
    }

    const locate = locateAnchoredSegment(input.baseText, segment.anchor);
    if (!locate.ok) {
      return {
        segment,
        result: {
          id: segment.id,
          status: "conflict",
          reason: locate.reason,
        } satisfies ComposedSegmentResult,
      };
    }

    return {
      segment,
      result: {
        id: segment.id,
        status: "pending",
        rangeBefore: locate.range,
      } satisfies ComposedSegmentResult,
    };
  });

  const activeLocated = located
    .filter((entry) => activeIds.has(entry.segment.id) && entry.result.rangeBefore !== undefined)
    .sort((a, b) => {
      const ar = a.result.rangeBefore!;
      const br = b.result.rangeBefore!;
      return ar.start - br.start || ar.end - br.end || a.segment.id.localeCompare(b.segment.id);
    });

  const resultById = new Map<string, ComposedSegmentResult>(
    located.map((entry) => [entry.segment.id, entry.result]),
  );

  const parts: string[] = [];
  let cursor = 0;
  let delta = 0;
  let appliedCount = 0;
  const appliedAt = input.now?.();

  for (const entry of activeLocated) {
    const range = entry.result.rangeBefore!;
    if (range.start < cursor) {
      resultById.set(entry.segment.id, {
        id: entry.segment.id,
        status: "conflict",
        reason: "overlapping-range",
        rangeBefore: range,
      });
      continue;
    }

    parts.push(input.baseText.slice(cursor, range.start));
    parts.push(entry.segment.newText);

    const rangeAfterStart = range.start + delta;
    const rangeAfter = {
      start: rangeAfterStart,
      end: rangeAfterStart + entry.segment.newText.length,
    };
    resultById.set(entry.segment.id, {
      id: entry.segment.id,
      status: "applied",
      rangeBefore: range,
      rangeAfter,
      ...(appliedAt !== undefined ? { appliedAt } : {}),
    });

    cursor = range.end;
    delta += entry.segment.newText.length - (range.end - range.start);
    appliedCount += 1;
  }

  if (appliedCount === 0) {
    return {
      finalText: input.baseText,
      changed: false,
      items: input.segments.map((segment) => resultById.get(segment.id)!),
    };
  }

  parts.push(input.baseText.slice(cursor));
  const finalText = parts.join("");
  return {
    finalText,
    changed: finalText !== input.baseText,
    items: input.segments.map((segment) => resultById.get(segment.id)!),
  };
}

function collectCandidateRanges(text: string, anchor: EditAnchor): TextRange[] {
  if (anchor.oldText.length === 0) {
    const ranges: TextRange[] = [];
    for (let pos = 0; pos <= text.length; pos += 1) {
      if (
        text.slice(0, pos).endsWith(anchor.before) &&
        text.slice(pos).startsWith(anchor.after)
      ) {
        ranges.push({ start: pos, end: pos });
      }
    }
    return ranges;
  }

  const ranges: TextRange[] = [];
  let searchFrom = 0;
  while (searchFrom <= text.length) {
    const start = text.indexOf(anchor.oldText, searchFrom);
    if (start === -1) break;
    const end = start + anchor.oldText.length;
    if (
      text.slice(0, start).endsWith(anchor.before) &&
      text.slice(end).startsWith(anchor.after)
    ) {
      ranges.push({ start, end });
    }
    searchFrom = start + 1;
  }
  return ranges;
}
