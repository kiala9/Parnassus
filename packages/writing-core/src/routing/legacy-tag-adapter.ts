/**
 * Display/telemetry-only legacy chapterTag derivation.
 *
 * One-way: typed execution context / route signals → legacy tag string.
 * Routing, admission, validation, and acceptance must not import this module.
 */

import type {
  ChapterTag,
  NarrativeFunction,
  RevisionRef,
} from "@muses/writing-contracts";

/** Golden-opening chapters per legacy ChapterTag semantics (ch. 1–3). */
export const LEGACY_GOLDEN_OPENING_MAX_CHAPTER = 3;

export interface LegacyTagRouteSignalInput {
  readonly chapterNumber?: number;
  readonly narrativeFunctions?: readonly NarrativeFunction[];
  readonly openingContractRef?: RevisionRef;
  readonly openingContractId?: string;
  readonly isGoldenOpening?: boolean;
}

export interface LegacyTagDisplayInput extends LegacyTagRouteSignalInput {
  /** Read-only fallback for archives that predate typed route signals. */
  readonly storedLegacyTag?: string;
}

function isGoldenOpeningChapter(chapterNumber: number | undefined): boolean {
  return (
    chapterNumber !== undefined
    && chapterNumber >= 1
    && chapterNumber <= LEGACY_GOLDEN_OPENING_MAX_CHAPTER
  );
}

function hasOpeningDisplaySignal(input: LegacyTagRouteSignalInput): boolean {
  if (input.isGoldenOpening === true && isGoldenOpeningChapter(input.chapterNumber)) {
    return true;
  }
  if (
    isGoldenOpeningChapter(input.chapterNumber)
    && (input.openingContractRef !== undefined || input.openingContractId !== undefined)
  ) {
    return true;
  }
  return false;
}

function climaxSignals(functions: ReadonlySet<NarrativeFunction>): boolean {
  return (
    functions.has("REVERSAL")
    || (functions.has("ESCALATION") && functions.has("PAYOFF"))
    || (functions.has("REVEAL") && functions.has("PAYOFF"))
  );
}

function buildupSignals(functions: ReadonlySet<NarrativeFunction>): boolean {
  return (
    functions.has("HOOK")
    || functions.has("SETUP")
    || functions.has("ESCALATION")
    || functions.has("REVEAL")
    || functions.has("TRANSITION")
  );
}

/**
 * Derive a legacy chapterTag from typed route signals.
 * Returns undefined when no typed narrative-function signals are present.
 */
export function deriveLegacyChapterTagFromRouteSignals(
  input: LegacyTagRouteSignalInput,
): ChapterTag | undefined {
  if (hasOpeningDisplaySignal(input)) {
    return "opening";
  }

  const functions = input.narrativeFunctions ?? [];
  if (functions.length === 0) {
    return undefined;
  }

  const functionSet = new Set(functions);
  if (climaxSignals(functionSet)) {
    return "climax";
  }
  if (functionSet.has("PAYOFF") || functionSet.has("RECOVERY")) {
    return "aftermath";
  }
  if (functionSet.size === 1 && functionSet.has("TRANSITION")) {
    return "transit";
  }
  if (buildupSignals(functionSet)) {
    return "buildup";
  }
  return undefined;
}

/**
 * Resolve the display chapterTag, preferring typed derivation and falling back
 * to stored legacy metadata for old archives.
 */
export function resolveDisplayChapterTag(
  input: LegacyTagDisplayInput,
): string | undefined {
  const derived = deriveLegacyChapterTagFromRouteSignals(input);
  if (derived !== undefined) {
    return derived;
  }
  const stored = input.storedLegacyTag?.trim();
  return stored && stored.length > 0 ? stored : undefined;
}
