import type {
  AuditAnchor,
  BookBibleFormatSourceMap,
  BookBibleSemanticTarget,
} from "@muses/writing-contracts";
import { parseHookDocument } from "./hook-codec.js";
import { parseVolumeMapDocument } from "./volume-map-codec.js";
import { parseStoryFrameDocumentV2 } from "./story-frame-codec.js";
import { parseArchitectCodexEntries } from "./codex-entries-codec.js";
import { stableContentHash } from "./common.js";

export type SemanticSection =
  | "pendingHooks"
  | "volumeMap"
  | "storyFrame"
  | "codexEntries";

export interface SemanticResolveResult {
  readonly available: boolean;
  readonly target?: BookBibleSemanticTarget;
  readonly reason?: "no_range" | "no_source_map" | "no_match" | "ambiguous" | "section_unsupported";
}

function rangeFromAnchor(anchor: AuditAnchor): { from: number; to: number } | null {
  if (
    typeof anchor.charStart === "number"
    && typeof anchor.charEnd === "number"
    && anchor.charEnd >= anchor.charStart
  ) {
    return { from: anchor.charStart, to: anchor.charEnd };
  }
  return null;
}

function containsRange(
  entryFrom: number,
  entryTo: number,
  from: number,
  to: number,
): boolean {
  // Prefer containment of the evidence span; allow zero-width caret in entry.
  if (to === from) return from >= entryFrom && from <= entryTo;
  return from >= entryFrom && to <= entryTo;
}

/**
 * Deterministically map a Marker anchor into a unique BookBibleSemanticTarget
 * using a writing-formats source map for the section text.
 */
export function resolveSemanticTargetFromSourceMap(
  sourceMap: BookBibleFormatSourceMap,
  anchor: AuditAnchor,
): SemanticResolveResult {
  const range = rangeFromAnchor(anchor);
  if (!range) return { available: false, reason: "no_range" };
  if (sourceMap.entries.length === 0) return { available: false, reason: "no_source_map" };

  const matches = sourceMap.entries.filter((entry) =>
    containsRange(entry.range.from, entry.range.to, range.from, range.to)
  );
  if (matches.length === 0) return { available: false, reason: "no_match" };
  // Plan requires unique mapping: any multi-entry containment is ambiguous
  // (no narrowest-range heuristic).
  if (matches.length > 1) return { available: false, reason: "ambiguous" };
  return { available: true, target: matches[0]!.target };
}

/**
 * Build or reuse a source map for section text, then resolve the anchor.
 * If `knownMap` contentHash matches sectionText, reuse it; otherwise strict-parse.
 */
export function resolveBookBibleSemanticTarget(input: {
  readonly section: SemanticSection;
  readonly sectionText: string;
  readonly anchor: AuditAnchor;
  readonly knownMap?: BookBibleFormatSourceMap;
}): SemanticResolveResult {
  const { section, sectionText, anchor, knownMap } = input;
  if (
    section !== "pendingHooks"
    && section !== "volumeMap"
    && section !== "storyFrame"
    && section !== "codexEntries"
  ) {
    return { available: false, reason: "section_unsupported" };
  }

  let sourceMap = knownMap;
  const textHash = stableContentHash(sectionText);
  if (!sourceMap || sourceMap.contentHash !== textHash) {
    try {
      if (section === "pendingHooks") {
        sourceMap = parseHookDocument(sectionText).sourceMap;
      } else if (section === "volumeMap") {
        sourceMap = parseVolumeMapDocument(sectionText).sourceMap;
      } else if (section === "storyFrame") {
        sourceMap = parseStoryFrameDocumentV2(sectionText).sourceMap;
      } else {
        sourceMap = parseArchitectCodexEntries(sectionText).sourceMap;
      }
    } catch {
      return { available: false, reason: "no_source_map" };
    }
  }
  return resolveSemanticTargetFromSourceMap(sourceMap, anchor);
}
