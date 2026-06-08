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
