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
          "缺少冻结的 continuityPatchContext",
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
          "当前章证据原文未匹配基准稿",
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
  const changedParagraphs = locality.status === "passed"
    ? changedMutableParagraphs(before, after, locality.mutableSpans)
    : [];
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
        unresolvedIssue(issue, "missing_current_chapter_anchor", "未找到当前章定位窗口"),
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
          "目标窗口未修改",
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
          "改动未包含上下文实体词",
        ),
      );
    }
  }

  const tripwire = structuralTripwire({
    afterText: input.afterText,
    changedParagraphs,
    beforeCount: before.length,
    afterCount: after.length,
  });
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
      : { status: "failed", detail: "未定位到补丁窗口但章节文本发生变化" };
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
        detail: `窗口外段落被改动：定位窗口 ${window.issueIds.join(",")} 前方稳定段落变化`,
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
          detail: `窗口外段落被改动：定位窗口 ${window.issueIds.join(",")} 后方稳定段落变化或缺失`,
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
        detail: `窗口外段落被改动：定位窗口 ${window.issueIds.join(",")} 后方稳定结尾缺失`,
      };
    }
    const afterSuffixStart = after.length - stableAfterWindow.length;
    if (!paragraphsEqual(stableAfterWindow, after.slice(afterSuffixStart))) {
      return {
        status: "failed",
        detail: `窗口外段落被改动：定位窗口 ${window.issueIds.join(",")} 后方稳定结尾变化`,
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

function changedMutableParagraphs(
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
  spans: ReadonlyArray<MutableSpan>,
): string[] {
  const seen = new Set<string>();
  const changed: string[] = [];
  for (const span of spans) {
    const beforeWindow = before
      .slice(span.beforeStartParagraph, span.beforeEndParagraph + 1)
      .join("\n");
    const afterWindow = after
      .slice(span.afterStartParagraph, span.afterEndParagraph + 1)
      .join("\n");
    if (beforeWindow === afterWindow) continue;
    for (const paragraph of after.slice(span.afterStartParagraph, span.afterEndParagraph + 1)) {
      if (seen.has(paragraph)) continue;
      seen.add(paragraph);
      changed.push(paragraph);
    }
  }
  return changed;
}

function structuralTripwire(input: {
  readonly afterText: string;
  readonly changedParagraphs: ReadonlyArray<string>;
  readonly beforeCount: number;
  readonly afterCount: number;
}): string | undefined {
  const { afterText, changedParagraphs, beforeCount, afterCount } = input;
  if (!afterText.trim()) return "触发结构闸：改后正文为空";
  if (/===\s*(MODE_CONFIRMED|FIXED_ISSUES|NOTES)\s*===/i.test(afterText)) {
    return "触发结构闸：输出泄漏非正文区块标记";
  }
  if (/```/.test(afterText)) return "触发结构闸：Markdown 围栏泄漏到正文";
  const changedText = changedParagraphs.join("\n");
  if (/——/.test(changedText)) return "触发结构闸：新增或改动段落含禁用破折号";
  if (/不是[^。\n]{0,24}(而是|，是)/.test(changedText)) {
    return "触发结构闸：新增或改动段落含禁用对比句式";
  }
  if (afterCount < Math.max(1, Math.ceil(beforeCount * 0.85))) {
    return "触发结构闸：段落数低于允许下限";
  }
  if (afterCount > Math.max(1, Math.floor(beforeCount * 1.3))) {
    return "触发结构闸：段落数高于允许上限";
  }
  const paragraphs = splitParagraphs(afterText);
  const seen = new Set<string>();
  for (const paragraph of paragraphs) {
    if (paragraph.length >= 16 && seen.has(paragraph)) {
      return "触发结构闸：出现重复段落";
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
