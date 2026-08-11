/**
 * Display/telemetry-only legacy chapterTag derivation.
 *
 * One-way: typed execution context / route signals → legacy tag string.
 * Routing, admission, validation, and acceptance must not import this module.
 */

import type {
  ChapterExecutionContext,
  ChapterTag,
  NarrativeFunction,
  RevisionRef,
} from "@muses/writing-contracts";

export interface LegacyTagRouteSignalInput {
  readonly narrativeFunctions?: readonly NarrativeFunction[];
  readonly openingContractRef?: RevisionRef;
  readonly openingContractId?: string;
  readonly isGoldenOpening?: boolean;
}

export interface LegacyTagDisplayInput extends LegacyTagRouteSignalInput {
  /** Read-only fallback for archives that predate typed route signals. */
  readonly storedLegacyTag?: string;
}

function hasOpeningContractSignal(input: LegacyTagRouteSignalInput): boolean {
  return (
    input.openingContractRef !== undefined
    || input.openingContractId !== undefined
    || input.isGoldenOpening === true
  );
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
  );
}

/**
 * Derive a legacy chapterTag from typed route signals.
 * Returns undefined when no typed narrative-function signals are present.
 */
export function deriveLegacyChapterTagFromRouteSignals(
  input: LegacyTagRouteSignalInput,
): ChapterTag | undefined {
  if (hasOpeningContractSignal(input)) {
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
  if (functionSet.has("TRANSITION")) {
    return "transit";
  }
  return "filler";
}

export function deriveLegacyChapterTagFromExecutionContext(
  context: Pick<
    ChapterExecutionContext,
    "narrativeFunctions" | "openingContractRef"
  > & { readonly isGoldenOpening?: boolean },
): ChapterTag | undefined {
  return deriveLegacyChapterTagFromRouteSignals({
    narrativeFunctions: context.narrativeFunctions,
    ...(context.openingContractRef === undefined
      ? {}
      : { openingContractRef: context.openingContractRef }),
    ...(context.isGoldenOpening === undefined
      ? {}
      : { isGoldenOpening: context.isGoldenOpening }),
  });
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
