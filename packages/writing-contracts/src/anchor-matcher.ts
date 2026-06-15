/**
 * computeAnchor — locate an auditor's `evidence` quote inside the chapter
 * prose so the editor can inline the comment card at the offending line.
 *
 * Strategy (deterministic):
 *   1. exact substring → matchQuality 'exact'
 *   2. whitespace-normalized substring → matchQuality 'fuzzy'
 *   3. neither → matchQuality 'none' (issue still surfaces, unplaced)
 * Ties resolve to the FIRST occurrence. Pure: same inputs → same output.
 *
 * Lives in writing-contracts (not writing-core) because the renderer must call
 * it to re-resolve anchors against the live editor buffer, and the renderer
 * cannot import @muses/writing-core (its barrel pulls node:crypto via util/id,
 * which Vite externalizes for the browser → runtime crash). This package is
 * browser-safe (no node builtins); writing-core re-exports computeAnchor for
 * its node-side consumers, so there is a single source of truth.
 */
import type { AuditAnchor } from "./audit.js";

/** 1-based line number containing the char offset `idx` in `text`. */
function lineOfOffset(text: string, idx: number): number {
  let line = 1;
  for (let i = 0; i < idx && i < text.length; i++) {
    if (text[i] === "\n") line++;
  }
  return line;
}

export function computeAnchor(
  evidence: string | undefined,
  prose: string,
): AuditAnchor {
  const quote = (evidence ?? "").trim();
  if (quote.length === 0) return { matchQuality: "none" };

  // 1. exact
  const exactIdx = prose.indexOf(quote);
  if (exactIdx >= 0) {
    return {
      matchQuality: "exact",
      line: lineOfOffset(prose, exactIdx),
      charStart: exactIdx,
      charEnd: exactIdx + quote.length,
    };
  }

  // 2. fuzzy — strip all whitespace from both, map the hit back to an offset
  //    in the original prose by walking non-whitespace chars.
  const needle = quote.replace(/\s+/g, "");
  if (needle.length === 0) return { matchQuality: "none" };

  // Build prose-without-ws and a parallel map: compactIndex → originalIndex.
  const map: number[] = [];
  let compact = "";
  for (let i = 0; i < prose.length; i++) {
    const ch = prose[i]!;
    if (!/\s/.test(ch)) {
      compact += ch;
      map.push(i);
    }
  }
  const hit = compact.indexOf(needle);
  if (hit >= 0) {
    const originalStart = map[hit]!;
    const originalEnd = map[Math.min(hit + needle.length - 1, map.length - 1)]! + 1;
    return {
      matchQuality: "fuzzy",
      line: lineOfOffset(prose, originalStart),
      charStart: originalStart,
      charEnd: originalEnd,
    };
  }

  return { matchQuality: "none" };
}

export type StructuredAnchorSection =
  | "storyFrame"
  | "volumeMap"
  | "roles"
  | "bookRules"
  | "pendingHooks"
  | (string & {});

interface StructuredSearchRange {
  readonly from: number;
  readonly to: number;
  readonly blockFrom?: number;
  readonly blockTo?: number;
}

export function computeStructuredSectionAnchor(
  evidence: string | undefined,
  sectionText: string,
  section: StructuredAnchorSection,
  existingAnchor?: AuditAnchor,
): AuditAnchor {
  if (section === "roles") {
    return computeAnchorInRanges(evidence, sectionText, findRoleContentRanges(sectionText), existingAnchor);
  }
  if (section === "bookRules") {
    return computeAnchorInRanges(evidence, sectionText, findBookRulesBodyRanges(sectionText), existingAnchor);
  }
  return computeAnchor(evidence, sectionText);
}

function computeAnchorInRanges(
  evidence: string | undefined,
  sectionText: string,
  ranges: readonly StructuredSearchRange[],
  existingAnchor?: AuditAnchor,
): AuditAnchor {
  if (ranges.length === 0) return computeAnchor(evidence, sectionText);

  const hinted = anchorFromExistingIfValid(evidence, sectionText, ranges, existingAnchor);
  if (hinted.matchQuality !== "none") return hinted;

  const hintedStart = existingAnchor?.charStart;
  if (typeof hintedStart === "number") {
    const sameBlock = ranges.find((range) => (
      range.blockFrom !== undefined &&
      range.blockTo !== undefined &&
      hintedStart >= range.blockFrom &&
      hintedStart < range.blockTo
    ));
    if (sameBlock) {
      const anchor = computeAnchorInRange(evidence, sectionText, sameBlock);
      if (anchor.matchQuality !== "none") return anchor;
    }
  }

  for (const range of ranges) {
    const anchor = computeAnchorInRange(evidence, sectionText, range);
    if (anchor.matchQuality !== "none") return anchor;
  }

  return computeAnchor(evidence, sectionText);
}

function anchorFromExistingIfValid(
  evidence: string | undefined,
  sectionText: string,
  ranges: readonly StructuredSearchRange[],
  existingAnchor: AuditAnchor | undefined,
): AuditAnchor {
  if (!existingAnchor) return { matchQuality: "none" };
  const start = existingAnchor?.charStart;
  const end = existingAnchor?.charEnd;
  if (
    typeof start !== "number" ||
    typeof end !== "number" ||
    start < 0 ||
    end < start ||
    end > sectionText.length
  ) {
    return { matchQuality: "none" };
  }
  const containingRange = ranges.find((range) => start >= range.from && end <= range.to);
  if (!containingRange || !anchoredSliceMatchesEvidence(sectionText.slice(start, end), evidence)) {
    return { matchQuality: "none" };
  }
  return {
    ...existingAnchor,
    line: lineOfOffset(sectionText, start),
    charStart: start,
    charEnd: end,
    matchQuality: existingAnchor.matchQuality === "none" ? "exact" : existingAnchor.matchQuality,
  };
}

function computeAnchorInRange(
  evidence: string | undefined,
  sectionText: string,
  range: StructuredSearchRange,
): AuditAnchor {
  const local = computeAnchor(evidence, sectionText.slice(range.from, range.to));
  if (
    local.matchQuality === "none" ||
    local.charStart === undefined ||
    local.charEnd === undefined
  ) {
    return { matchQuality: "none" };
  }
  const charStart = range.from + local.charStart;
  const charEnd = range.from + local.charEnd;
  return {
    ...local,
    line: lineOfOffset(sectionText, charStart),
    charStart,
    charEnd,
  };
}

function anchoredSliceMatchesEvidence(slice: string, evidence: string | undefined): boolean {
  const quote = (evidence ?? "").trim();
  if (quote.length === 0) return false;
  return slice === quote || slice.replace(/\s+/g, "") === quote.replace(/\s+/g, "");
}

function findRoleContentRanges(sectionText: string): StructuredSearchRange[] {
  const roleMatches = [...sectionText.matchAll(/^---\s*ROLE\s*---\s*$/gim)];
  const ranges: StructuredSearchRange[] = [];
  for (let index = 0; index < roleMatches.length; index++) {
    const roleMatch = roleMatches[index]!;
    const blockFrom = roleMatch.index;
    const afterRoleDelimiter = blockFrom + roleMatch[0].length;
    const nextRole = roleMatches[index + 1];
    const blockTo = nextRole?.index ?? sectionText.length;
    const blockAfterRole = sectionText.slice(afterRoleDelimiter, blockTo);
    const contentMatch = blockAfterRole.match(/^---\s*CONTENT\s*---\s*$/im);
    if (!contentMatch || contentMatch.index === undefined) continue;
    const from = afterRoleDelimiter + contentMatch.index + contentMatch[0].length;
    if (from < blockTo) {
      ranges.push({ from, to: blockTo, blockFrom, blockTo });
    }
  }
  return ranges;
}

function findBookRulesBodyRanges(sectionText: string): StructuredSearchRange[] {
  const cleaned = cleanSectionContent(sectionText);
  const lines = cleaned.split("\n");
  let cursor = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed && /^(?:[-*+]\s|#{1,6}\s|>\s|\d+\.\s)/.test(trimmed)) {
      const leading = line.length - line.trimStart().length;
      const from = cursor + leading;
      if (from < cleaned.length) {
        return [{ from, to: cleaned.length, blockFrom: 0, blockTo: cleaned.length }];
      }
      return [];
    }
    cursor += line.length + 1;
  }
  return [];
}

function cleanSectionContent(text: string): string {
  return text.replace(/\n?\s*---+\s*END\s+OF\s+OUTPUT\s*---+\s*$/i, "").trimEnd();
}
