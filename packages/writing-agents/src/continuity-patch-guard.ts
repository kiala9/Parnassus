import type {
  AuditIssue,
  ContinuityPatchGuardResult,
  ContinuityPatchUnresolvedReason,
} from "@muses/writing-contracts";

export interface PatchWindow {
  readonly issueId: string;
  readonly startParagraph: number;
  readonly endParagraph: number;
}

export interface LocatedContinuityPatchWindows {
  readonly windows: ReadonlyArray<PatchWindow>;
  readonly unresolved: ContinuityPatchGuardResult["unresolved"];
}

interface MutableSpan {
  readonly issueId: string;
  readonly beforeStartParagraph: number;
  readonly beforeEndParagraph: number;
  readonly afterStartParagraph: number;
  readonly afterEndParagraph: number;
}

type LocalityAnalysis =
  | {
      readonly status: "passed";
      readonly mutableSpans: ReadonlyArray<MutableSpan>;
    }
  | {
      readonly status: "failed";
      readonly detail: string;
    };

export function locateContinuityPatchWindows(
  baselineText: string,
  issues: ReadonlyArray<AuditIssue>,
): LocatedContinuityPatchWindows {
  const paragraphs = splitParagraphs(baselineText);
  const windows: PatchWindow[] = [];
  const unresolved: ContinuityPatchGuardResult["unresolved"] = [];

  for (const issue of issues) {
    const ctx = issue.continuityPatchContext;
    if (!ctx) {
      unresolved.push(
        unresolvedIssue(
          issue,
          "missing_frozen_context",
          "continuityPatchContext is missing",
        ),
      );
      continue;
    }

    const quotes = ctx.evidence
      .filter(
        (evidence): evidence is typeof evidence & { readonly quote: string } =>
          evidence.source === "chapter" && typeof evidence.quote === "string",
      )
      .map((evidence) => evidence.quote);
    const hit = firstParagraphContainingAny(paragraphs, quotes);
    if (hit === -1) {
      unresolved.push(
        unresolvedIssue(
          issue,
          "missing_current_chapter_anchor",
          "No chapter evidence quote matched the baseline text",
        ),
      );
      continue;
    }

    windows.push({ issueId: issue.id, startParagraph: hit, endParagraph: hit });
  }

  return { windows, unresolved };
}

export function evaluateContinuityPatchGuard(input: {
  readonly beforeText: string;
  readonly afterText: string;
  readonly issues: ReadonlyArray<AuditIssue>;
  readonly located: LocatedContinuityPatchWindows;
}): ContinuityPatchGuardResult {
  const unresolved: ContinuityPatchGuardResult["unresolved"] = [
    ...input.located.unresolved,
  ];
  const before = splitParagraphs(input.beforeText);
  const after = splitParagraphs(input.afterText);
  const locality = analyzeAnchoredLocality(before, after, input.located.windows);
  if (locality.status === "failed") {
    // Bundle-level locality failures are attached to the first issue as a
    // representative owner so the gate has a stable issue id to display.
    const issue = input.issues[0];
    if (issue) {
      unresolved.push(unresolvedIssue(issue, "out_of_window_change", locality.detail));
    }
  }

  for (const issue of input.issues) {
    if (unresolved.some((entry) => entry.issueId === issue.id)) continue;
    const span = locality.status === "passed"
      ? locality.mutableSpans.find((candidate) => candidate.issueId === issue.id)
      : undefined;
    if (!span) {
      unresolved.push(
        unresolvedIssue(issue, "missing_current_chapter_anchor", "No located patch window exists"),
      );
      continue;
    }

    const beforeWindow = before
      .slice(span.beforeStartParagraph, span.beforeEndParagraph + 1)
      .join("\n");
    const afterWindow = after
      .slice(span.afterStartParagraph, span.afterEndParagraph + 1)
      .join("\n");
    if (beforeWindow === afterWindow) {
      unresolved.push(
        unresolvedIssue(
          issue,
          "target_not_touched",
          "No diff hunk overlaps the located continuity window",
        ),
      );
      continue;
    }

    const token = issue.continuityPatchContext?.tokenHints.find(
      (hint) => hint.length >= 2 && afterWindow.includes(hint),
    );
    if (!token) {
      unresolved.push(
        unresolvedIssue(
          issue,
          "token_hint_missing",
          "Changed target window did not mention any continuity context token",
        ),
      );
    }
  }

  const tripwire = structuralTripwire(input.afterText, before.length, after.length);
  if (tripwire) {
    // Bundle-level structural failures are attached to the first issue as a
    // representative owner so the gate has a stable issue id to display.
    const issue = input.issues[0];
    if (issue) {
      unresolved.push(unresolvedIssue(issue, "structural_tripwire", tripwire));
    }
  }

  const uniqueUnresolved = dedupeUnresolved(unresolved);
  if (uniqueUnresolved.length > 0) {
    return {
      status: "unresolved",
      attempts: 1,
      passedIssueIds: [],
      unresolved: uniqueUnresolved,
    };
  }

  return {
    status: "passed",
    attempts: 1,
    passedIssueIds: input.issues.map((issue) => issue.id),
    unresolved: [],
  };
}

function splitParagraphs(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  return trimmed.split(/\n\s*\n/g).map((paragraph) => paragraph.trim());
}

function firstParagraphContainingAny(
  paragraphs: ReadonlyArray<string>,
  quotes: ReadonlyArray<string>,
): number {
  for (let i = 0; i < paragraphs.length; i += 1) {
    if (quotes.some((quote) => quote.length > 0 && paragraphs[i]?.includes(quote))) {
      return i;
    }
  }
  return -1;
}

function analyzeAnchoredLocality(
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
  windows: ReadonlyArray<PatchWindow>,
): LocalityAnalysis {
  const merged = mergeWindows(windows);
  if (merged.length === 0) {
    return paragraphsEqual(before, after)
      ? { status: "passed", mutableSpans: [] }
      : { status: "failed", detail: "No patch windows were located but chapter text changed" };
  }

  let beforeCursor = 0;
  let afterCursor = 0;
  const mutableSpans: MutableSpan[] = [];

  for (let windowIndex = 0; windowIndex < merged.length; windowIndex += 1) {
    const window = merged[windowIndex];
    if (!window) continue;
    const stableBeforeWindow = before.slice(beforeCursor, window.startParagraph);
    const afterStableBeforeWindow = after.slice(
      afterCursor,
      afterCursor + stableBeforeWindow.length,
    );
    if (!paragraphsEqual(stableBeforeWindow, afterStableBeforeWindow)) {
      return {
        status: "failed",
        detail: `Stable paragraph region before window ${window.issueIds.join(",")} changed outside the allowed patch window`,
      };
    }
    afterCursor += stableBeforeWindow.length;

    const nextWindow = merged[windowIndex + 1];
    if (nextWindow) {
      const stableBetweenWindows = before.slice(
        window.endParagraph + 1,
        nextWindow.startParagraph,
      );
      const stableStart = findParagraphSequence(after, stableBetweenWindows, afterCursor);
      if (stableStart === -1) {
        return {
          status: "failed",
          detail: `Stable paragraph region after window ${window.issueIds.join(",")} was changed or removed`,
        };
      }
      for (const issueId of window.issueIds) {
        mutableSpans.push({
          issueId,
          beforeStartParagraph: window.startParagraph,
          beforeEndParagraph: window.endParagraph,
          afterStartParagraph: afterCursor,
          afterEndParagraph: Math.max(afterCursor, stableStart) - 1,
        });
      }
      beforeCursor = nextWindow.startParagraph;
      afterCursor = stableStart + stableBetweenWindows.length;
      continue;
    }

    const stableAfterWindow = before.slice(window.endParagraph + 1);
    if (after.length < afterCursor + stableAfterWindow.length) {
      return {
        status: "failed",
        detail: `Chapter became too short to preserve suffix after window ${window.issueIds.join(",")}`,
      };
    }
    const afterSuffixStart = after.length - stableAfterWindow.length;
    if (!paragraphsEqual(stableAfterWindow, after.slice(afterSuffixStart))) {
      return {
        status: "failed",
        detail: `Stable suffix after window ${window.issueIds.join(",")} changed outside the allowed patch window`,
      };
    }
    for (const issueId of window.issueIds) {
      mutableSpans.push({
        issueId,
        beforeStartParagraph: window.startParagraph,
        beforeEndParagraph: window.endParagraph,
        afterStartParagraph: afterCursor,
        afterEndParagraph: afterSuffixStart - 1,
      });
    }
    beforeCursor = before.length;
    afterCursor = after.length;
  }

  return { status: "passed", mutableSpans };
}

function mergeWindows(windows: ReadonlyArray<PatchWindow>): Array<{
  readonly issueIds: string[];
  readonly startParagraph: number;
  endParagraph: number;
}> {
  const sorted = [...windows].sort(
    (a, b) => a.startParagraph - b.startParagraph || a.endParagraph - b.endParagraph,
  );
  const merged: Array<{
    issueIds: string[];
    startParagraph: number;
    endParagraph: number;
  }> = [];
  for (const window of sorted) {
    const previous = merged.at(-1);
    if (previous && window.startParagraph <= previous.endParagraph + 1) {
      previous.issueIds.push(window.issueId);
      previous.endParagraph = Math.max(previous.endParagraph, window.endParagraph);
      continue;
    }
    merged.push({
      issueIds: [window.issueId],
      startParagraph: window.startParagraph,
      endParagraph: window.endParagraph,
    });
  }
  return merged;
}

function findParagraphSequence(
  paragraphs: ReadonlyArray<string>,
  sequence: ReadonlyArray<string>,
  fromIndex: number,
): number {
  if (sequence.length === 0) return fromIndex;
  const lastStart = paragraphs.length - sequence.length;
  for (let index = fromIndex; index <= lastStart; index += 1) {
    if (paragraphsEqual(sequence, paragraphs.slice(index, index + sequence.length))) {
      return index;
    }
  }
  return -1;
}

function paragraphsEqual(left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean {
  return left.length === right.length
    && left.every((paragraph, index) => paragraph === right[index]);
}

function structuralTripwire(
  afterText: string,
  beforeCount: number,
  afterCount: number,
): string | undefined {
  if (!afterText.trim()) return "Revised text is empty";
  if (/===\s*(MODE_CONFIRMED|FIXED_ISSUES|NOTES)\s*===/i.test(afterText)) {
    return "Leaked non-prose section marker";
  }
  if (/```/.test(afterText)) return "Markdown fence leaked into prose";
  if (/——/.test(afterText)) return "Forbidden dash appeared";
  if (/不是[^。\n]{0,24}(而是|，是)/.test(afterText)) {
    return "Forbidden contrast pattern appeared";
  }
  if (afterCount < Math.max(1, Math.floor(beforeCount * 0.6))) {
    return "Paragraph count dropped too far";
  }
  const paragraphs = splitParagraphs(afterText);
  const seen = new Set<string>();
  for (const paragraph of paragraphs) {
    if (paragraph.length >= 16 && seen.has(paragraph)) {
      return "Duplicated paragraph appeared";
    }
    seen.add(paragraph);
  }
  return undefined;
}

function unresolvedIssue(
  issue: AuditIssue,
  reason: ContinuityPatchUnresolvedReason,
  detail: string,
): ContinuityPatchGuardResult["unresolved"][number] {
  return {
    issueId: issue.id,
    ...(issue.continuityPatchContext?.sourceIssueId
      ? { sourceIssueId: issue.continuityPatchContext.sourceIssueId }
      : {}),
    reason,
    detail,
  };
}

function dedupeUnresolved(
  entries: ReadonlyArray<ContinuityPatchGuardResult["unresolved"][number]>,
): ContinuityPatchGuardResult["unresolved"] {
  const seen = new Set<string>();
  const out: ContinuityPatchGuardResult["unresolved"] = [];
  for (const entry of entries) {
    const key = `${entry.issueId}:${entry.reason}:${entry.detail}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}
