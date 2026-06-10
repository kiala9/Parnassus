import {
  ContinuityPatchContextSchema,
  type AuditIssue,
  type ContinuityPatchContext,
  type ContinuityPatchGuardResult,
  type ContinuityPatchUnresolvedReason,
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
      readonly issueSpans: ReadonlyArray<MutableSpan>;
    }
  | {
      readonly status: "failed";
      readonly detail: string;
    };

const TOKEN_HINT_WINDOW_LIMIT = 3;

export function locateContinuityPatchWindows(
  baselineText: string,
  issues: ReadonlyArray<AuditIssue>,
): LocatedContinuityPatchWindows {
  const paragraphs = splitParagraphs(baselineText);
  const windows: PatchWindow[] = [];
  const unresolved: ContinuityPatchGuardResult["unresolved"] = [];

  for (const issue of issues) {
    const ctx = continuityPatchContextForIssue(issue);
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

    const quotes = currentChapterQuotes(ctx);
    const hits = paragraphIndicesContainingAny(paragraphs, quotes);
    if (hits.length > 0) {
      windows.push(...mergeAnchorHits(issue.id, hits));
      continue;
    }

    const tokenWindows = tokenHintAnchorWindows(issue.id, ctx, paragraphs);
    if (tokenWindows.length > 0) {
      windows.push(...tokenWindows);
      continue;
    }

    if (ctx.kind === "missing_transition" && paragraphs.length > 0) {
      windows.push({
        issueId: issue.id,
        startParagraph: 0,
        endParagraph: Math.min(2, paragraphs.length - 1),
      });
      continue;
    }

    unresolved.push(
      unresolvedIssue(
        issue,
        "missing_current_chapter_anchor",
        "当前章证据原文未匹配基准稿",
      ),
    );
    continue;
  }

  return { windows, unresolved };
}

export function evaluateContinuityPatchGuard(input: {
  readonly beforeText: string;
  readonly afterText: string;
  readonly issues: ReadonlyArray<AuditIssue>;
  readonly located: LocatedContinuityPatchWindows;
  readonly allowAnchorReplacement?: boolean;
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
    const ctx = continuityPatchContextForIssue(issue);
    if (!ctx) {
      unresolved.push(
        unresolvedIssue(issue, "missing_frozen_context", "缺少冻结的 continuityPatchContext"),
      );
      continue;
    }
    const spans = locality.status === "passed"
      ? locality.issueSpans.filter((candidate) => candidate.issueId === issue.id)
      : undefined;
    if (!spans || spans.length === 0) {
      unresolved.push(
        unresolvedIssue(issue, "missing_current_chapter_anchor", "未找到当前章定位窗口"),
      );
      continue;
    }

    const changedSpans = spans.filter((span) => windowChanged(before, after, span));
    if (changedSpans.length === 0) {
      unresolved.push(
        unresolvedIssue(
          issue,
          "target_not_touched",
          "目标窗口未修改",
        ),
      );
      continue;
    }

    const changedAfterText = changedSpans
      .map((span) => tokenEvidenceTextForSpan({ before, after, span, ctx }))
      .join("\n");
    const token = ctx.tokenHints.find(
      (hint) => hint.length >= 2 && changedAfterText.includes(hint),
    );
    if (!token) {
      unresolved.push(
        unresolvedIssue(
          issue,
          "token_hint_missing",
          "改动未包含上下文实体词",
        ),
      );
      continue;
    }

    if (!input.allowAnchorReplacement) {
      const missingAnchor = firstMissingAnchorQuote({ before, after, spans: changedSpans, ctx });
      if (missingAnchor) {
        unresolved.push(
          unresolvedIssue(
            issue,
            "structural_tripwire",
            `触发结构闸：锚点段被整段替换（${missingAnchor}）`,
          ),
        );
      }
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

function continuityPatchContextForIssue(
  issue: AuditIssue,
): ContinuityPatchContext | undefined {
  const parsed = ContinuityPatchContextSchema.safeParse(issue.continuityPatchContext);
  return parsed.success ? parsed.data : undefined;
}

function currentChapterQuotes(ctx: ContinuityPatchContext): string[] {
  return dedupeStrings(
    ctx.evidence
      .filter(
        (evidence): evidence is typeof evidence & { readonly quote: string } =>
          evidence.source === "chapter" && typeof evidence.quote === "string",
      )
      .map((evidence) => evidence.quote.trim())
      .filter((quote) => quote.length > 0),
  );
}

function paragraphIndicesContainingAny(
  paragraphs: ReadonlyArray<string>,
  quotes: ReadonlyArray<string>,
): number[] {
  const hits: number[] = [];
  for (let i = 0; i < paragraphs.length; i += 1) {
    if (quotes.some((quote) => quote.length > 0 && paragraphs[i]?.includes(quote))) {
      hits.push(i);
    }
  }
  return hits;
}

function tokenHintAnchorWindows(
  issueId: string,
  ctx: ContinuityPatchContext,
  paragraphs: ReadonlyArray<string>,
): PatchWindow[] {
  // Old delegated contexts may still contain pre-F4 n-gram noise; re-delegation
  // rebuilds clean entity hints. Keep this fallback deterministic and bounded
  // so noisy hints cannot open the whole chapter.
  const tokens = dedupeStrings(ctx.tokenHints.map((hint) => hint.trim()))
    .filter((hint) => hint.length >= 2)
    .sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
  const hits: number[] = [];
  const seenHits = new Set<number>();
  for (const token of tokens) {
    for (const hit of paragraphIndicesContainingAny(paragraphs, [token])) {
      if (seenHits.has(hit)) continue;
      seenHits.add(hit);
      hits.push(hit);
    }
    const windows = mergeAnchorHits(issueId, hits);
    if (windows.length >= TOKEN_HINT_WINDOW_LIMIT) {
      return windows.slice(0, TOKEN_HINT_WINDOW_LIMIT);
    }
  }
  return mergeAnchorHits(issueId, hits).slice(0, TOKEN_HINT_WINDOW_LIMIT);
}

function mergeAnchorHits(issueId: string, hits: ReadonlyArray<number>): PatchWindow[] {
  const sorted = [...new Set(hits)].sort((a, b) => a - b);
  const windows: PatchWindow[] = [];
  for (const hit of sorted) {
    const previous = windows.at(-1);
    if (previous && hit <= previous.endParagraph + 2) {
      windows[windows.length - 1] = {
        issueId,
        startParagraph: previous.startParagraph,
        endParagraph: hit,
      };
      continue;
    }
    windows.push({ issueId, startParagraph: hit, endParagraph: hit });
  }
  return windows;
}

function analyzeAnchoredLocality(
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
  windows: ReadonlyArray<PatchWindow>,
): LocalityAnalysis {
  const merged = mergeWindows(windows);
  if (merged.length === 0) {
    return paragraphsEqual(before, after)
      ? { status: "passed", mutableSpans: [], issueSpans: [] }
      : { status: "failed", detail: "未定位到补丁窗口但章节文本发生变化" };
  }

  let beforeCursor = 0;
  let afterCursor = 0;
  const mutableSpans: MutableSpan[] = [];
  const issueSpans: MutableSpan[] = [];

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
      const envelopeSpan: MutableSpan = {
        issueId: window.issueIds.join(","),
        beforeStartParagraph: window.startParagraph,
        beforeEndParagraph: window.endParagraph,
        afterStartParagraph: afterCursor,
        afterEndParagraph: Math.max(afterCursor, stableStart) - 1,
      };
      mutableSpans.push(envelopeSpan);
      issueSpans.push(...issueSpansForMergedWindow(before, after, window.windows, envelopeSpan));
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
    const envelopeSpan: MutableSpan = {
      issueId: window.issueIds.join(","),
      beforeStartParagraph: window.startParagraph,
      beforeEndParagraph: window.endParagraph,
      afterStartParagraph: afterCursor,
      afterEndParagraph: afterSuffixStart - 1,
    };
    mutableSpans.push(envelopeSpan);
    issueSpans.push(...issueSpansForMergedWindow(before, after, window.windows, envelopeSpan));
    beforeCursor = before.length;
    afterCursor = after.length;
  }

  return { status: "passed", mutableSpans, issueSpans };
}

function mergeWindows(windows: ReadonlyArray<PatchWindow>): Array<{
  readonly issueIds: string[];
  readonly windows: PatchWindow[];
  readonly startParagraph: number;
  endParagraph: number;
}> {
  const sorted = [...windows].sort(
    (a, b) => a.startParagraph - b.startParagraph || a.endParagraph - b.endParagraph,
  );
  const merged: Array<{
    issueIds: string[];
    windows: PatchWindow[];
    startParagraph: number;
    endParagraph: number;
  }> = [];
  for (const window of sorted) {
    const previous = merged.at(-1);
    if (previous && window.startParagraph <= previous.endParagraph + 1) {
      if (!previous.issueIds.includes(window.issueId)) {
        previous.issueIds.push(window.issueId);
      }
      previous.windows.push(window);
      previous.endParagraph = Math.max(previous.endParagraph, window.endParagraph);
      continue;
    }
    merged.push({
      issueIds: [window.issueId],
      windows: [window],
      startParagraph: window.startParagraph,
      endParagraph: window.endParagraph,
    });
  }
  return merged;
}

function issueSpansForMergedWindow(
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
  windows: ReadonlyArray<PatchWindow>,
  envelopeSpan: MutableSpan,
): MutableSpan[] {
  const sorted = [...windows].sort(
    (a, b) => a.startParagraph - b.startParagraph || a.endParagraph - b.endParagraph,
  );
  const preservedStarts = preservedSubwindowStarts(before, after, sorted, envelopeSpan);
  const spans: MutableSpan[] = [];
  let previousAfterEnd = envelopeSpan.afterStartParagraph - 1;

  for (let index = 0; index < sorted.length; index += 1) {
    const window = sorted[index];
    if (!window) continue;
    const preservedStart = preservedStarts[index];
    const windowLength = window.endParagraph - window.startParagraph + 1;
    const nextPreservedStart = preservedStarts
      .slice(index + 1)
      .find((candidate): candidate is number => candidate !== undefined);

    let afterStart: number;
    let afterEnd: number;
    if (preservedStart !== undefined) {
      afterStart = index === 0
        ? envelopeSpan.afterStartParagraph
        : preservedStart;
      const preservedEnd = preservedStart + windowLength - 1;
      afterEnd = index === sorted.length - 1
        ? envelopeSpan.afterEndParagraph
        : preservedEnd;
    } else {
      afterStart = index === 0
        ? envelopeSpan.afterStartParagraph
        : previousAfterEnd + 1;
      afterEnd = nextPreservedStart !== undefined
        ? nextPreservedStart - 1
        : envelopeSpan.afterEndParagraph;
    }

    spans.push({
      issueId: window.issueId,
      beforeStartParagraph: window.startParagraph,
      beforeEndParagraph: window.endParagraph,
      afterStartParagraph: afterStart,
      afterEndParagraph: afterEnd,
    });
    previousAfterEnd = afterEnd;
  }

  return spans;
}

function preservedSubwindowStarts(
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
  windows: ReadonlyArray<PatchWindow>,
  envelopeSpan: MutableSpan,
): Array<number | undefined> {
  const starts: Array<number | undefined> = [];
  let cursor = envelopeSpan.afterStartParagraph;
  for (const window of windows) {
    const sequence = before.slice(window.startParagraph, window.endParagraph + 1);
    const start = findParagraphSequenceWithin(
      after,
      sequence,
      cursor,
      envelopeSpan.afterEndParagraph,
    );
    starts.push(start);
    if (start !== undefined) {
      cursor = start + sequence.length;
    }
  }
  return starts;
}

function findParagraphSequenceWithin(
  paragraphs: ReadonlyArray<string>,
  sequence: ReadonlyArray<string>,
  fromIndex: number,
  throughIndex: number,
): number | undefined {
  if (sequence.length === 0) return fromIndex;
  const lastStart = Math.min(throughIndex - sequence.length + 1, paragraphs.length - sequence.length);
  for (let index = fromIndex; index <= lastStart; index += 1) {
    if (paragraphsEqual(sequence, paragraphs.slice(index, index + sequence.length))) {
      return index;
    }
  }
  return undefined;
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

function windowChanged(
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
  span: MutableSpan,
): boolean {
  const beforeWindow = before
    .slice(span.beforeStartParagraph, span.beforeEndParagraph + 1)
    .join("\n");
  const afterWindow = after
    .slice(span.afterStartParagraph, span.afterEndParagraph + 1)
    .join("\n");
  return beforeWindow !== afterWindow;
}

function tokenEvidenceTextForSpan(input: {
  readonly before: ReadonlyArray<string>;
  readonly after: ReadonlyArray<string>;
  readonly span: MutableSpan;
  readonly ctx: ContinuityPatchContext;
}): string {
  const beforeWindow = input.before.slice(
    input.span.beforeStartParagraph,
    input.span.beforeEndParagraph + 1,
  );
  const afterWindow = input.after.slice(
    input.span.afterStartParagraph,
    input.span.afterEndParagraph + 1,
  );
  const preservedAfterIndices = preservedAfterParagraphIndices(beforeWindow, afterWindow);
  const quotes = currentChapterQuotes(input.ctx);
  return afterWindow
    .map((paragraph, index) =>
      preservedAfterIndices.has(index)
        ? ""
        : stripAnchorQuotes(paragraph, quotes)
    )
    .filter((paragraph) => paragraph.trim().length > 0)
    .join("\n");
}

function preservedAfterParagraphIndices(
  beforeWindow: ReadonlyArray<string>,
  afterWindow: ReadonlyArray<string>,
): Set<number> {
  const dp = Array.from({ length: beforeWindow.length + 1 }, () =>
    Array<number>(afterWindow.length + 1).fill(0)
  );
  for (let i = beforeWindow.length - 1; i >= 0; i -= 1) {
    for (let j = afterWindow.length - 1; j >= 0; j -= 1) {
      dp[i]![j] = beforeWindow[i] === afterWindow[j]
        ? 1 + dp[i + 1]![j + 1]!
        : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  const preserved = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < beforeWindow.length && j < afterWindow.length) {
    if (beforeWindow[i] === afterWindow[j]) {
      preserved.add(j);
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return preserved;
}

function stripAnchorQuotes(text: string, quotes: ReadonlyArray<string>): string {
  let out = text;
  for (const quote of quotes) {
    if (!quote) continue;
    out = out.split(quote).join("");
  }
  return out;
}

function firstMissingAnchorQuote(input: {
  readonly before: ReadonlyArray<string>;
  readonly after: ReadonlyArray<string>;
  readonly spans: ReadonlyArray<MutableSpan>;
  readonly ctx: ContinuityPatchContext;
}): string | undefined {
  const quotes = currentChapterQuotes(input.ctx);
  for (const span of input.spans) {
    const beforeWindow = input.before
      .slice(span.beforeStartParagraph, span.beforeEndParagraph + 1)
      .join("\n");
    const afterWindow = input.after
      .slice(span.afterStartParagraph, span.afterEndParagraph + 1)
      .join("\n");
    const anchoredQuotes = quotes.filter((quote) => beforeWindow.includes(quote));
    const missing = anchoredQuotes.find((quote) => !afterWindow.includes(quote));
    if (missing) return missing;
  }
  return undefined;
}

export function evaluateStructuralTripwire(input: {
  readonly beforeText: string;
  readonly afterText: string;
  readonly changedParagraphs: ReadonlyArray<string>;
}): string | undefined {
  return structuralTripwire({
    afterText: input.afterText,
    changedParagraphs: input.changedParagraphs,
    beforeCount: splitParagraphs(input.beforeText).length,
    afterCount: splitParagraphs(input.afterText).length,
  });
}

export function changedParagraphsForStructuralTripwire(input: {
  readonly beforeText: string;
  readonly afterText: string;
}): ReadonlyArray<string> {
  const before = splitParagraphs(input.beforeText);
  const after = splitParagraphs(input.afterText);
  return changedParagraphsByStableAnchors(before, after);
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

function changedParagraphsByStableAnchors(
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
): string[] {
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const end = suffix === 0 ? after.length : after.length - suffix;
  const seen = new Set<string>();
  const changed: string[] = [];
  for (const paragraph of after.slice(prefix, end)) {
    if (seen.has(paragraph)) continue;
    seen.add(paragraph);
    changed.push(paragraph);
  }
  return changed;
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

function dedupeStrings(values: ReadonlyArray<string>): string[] {
  return [...new Set(values)];
}
