import { foldPlanningCatalogCodePointV0 } from "./unicode-case-fold-v0.js";
import {
  PLANNING_CATALOG_UNICODE_NFKC_VERSION_V0,
  planningCatalogCanonicalCombiningClassMapV0,
  planningCatalogCanonicalCompositionMapV0,
  planningCatalogForbiddenRangesV0,
  planningCatalogNfkcDecompositionMapV0,
  planningCatalogSeparatorRangesV0,
} from "./unicode-normalization-data-v0.js";

export { PLANNING_CATALOG_UNICODE_NFKC_VERSION_V0 } from "./unicode-normalization-data-v0.js";
export {
  PLANNING_CATALOG_UNICODE_NFKC_COMPOSITION_COUNT_V0,
  PLANNING_CATALOG_UNICODE_NFKC_DECOMPOSITION_COUNT_V0,
} from "./unicode-normalization-data-v0.js";

export const PLANNING_CATALOG_NORMALIZATION_POLICY_VERSION_V0 =
  "unicode-15.1.0-nfkc-default-casefold-v1" as const;
export const PLANNING_CATALOG_NORMALIZATION_MAX_INPUT_CODE_POINTS_V0 = 1_000_000;
export const PLANNING_CATALOG_NORMALIZATION_MAX_OUTPUT_UTF8_BYTES_V0 = 4_000_000;
export const PLANNING_CATALOG_NORMALIZATION_MAX_WORK_UNITS_V0 = 8_000_000;

export class PlanningCatalogNormalizationLimitV0Error extends RangeError {
  readonly code = "CONTEXT_WORK_LIMIT" as const;
}

export interface PlanningCatalogNormalizationLimitsV0 {
  readonly maxInputCodePoints?: number;
  readonly maxOutputUtf8Bytes?: number;
  readonly maxWorkUnits?: number;
}

function inPinnedRanges(codePoint: number, ranges: readonly (readonly [number, number])[]): boolean {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const [start, end] = ranges[middle]!;
    if (codePoint < start) high = middle - 1;
    else if (codePoint > end) low = middle + 1;
    else return true;
  }
  return false;
}

export function isPlanningCatalogForbiddenCodePointV0(codePoint: number): boolean {
  return inPinnedRanges(codePoint, planningCatalogForbiddenRangesV0);
}

export function isPlanningCatalogSeparatorCodePointV0(codePoint: number): boolean {
  return inPinnedRanges(codePoint, planningCatalogSeparatorRangesV0);
}

function utf8Bytes(codePoint: number): number {
  return codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
}

interface NormalizationBudgetV0 {
  readonly maxOutputUtf8Bytes: number;
  readonly maxWorkUnits: number;
  workUnits: number;
}

function chargeWork(budget: NormalizationBudgetV0, amount = 1): void {
  budget.workUnits += amount;
  if (budget.workUnits > budget.maxWorkUnits) {
    throw new PlanningCatalogNormalizationLimitV0Error(
      `Unicode ${PLANNING_CATALOG_UNICODE_NFKC_VERSION_V0} normalization exceeds ${budget.maxWorkUnits} work units`,
    );
  }
}

const HANGUL_S_BASE = 0xac00;
const HANGUL_L_BASE = 0x1100;
const HANGUL_V_BASE = 0x1161;
const HANGUL_T_BASE = 0x11a7;
const HANGUL_L_COUNT = 19;
const HANGUL_V_COUNT = 21;
const HANGUL_T_COUNT = 28;
const HANGUL_N_COUNT = HANGUL_V_COUNT * HANGUL_T_COUNT;
const HANGUL_S_COUNT = HANGUL_L_COUNT * HANGUL_N_COUNT;

function hangulDecomposition(codePoint: number): readonly number[] | undefined {
  const syllableIndex = codePoint - HANGUL_S_BASE;
  if (syllableIndex < 0 || syllableIndex >= HANGUL_S_COUNT) return undefined;
  const leading = HANGUL_L_BASE + Math.floor(syllableIndex / HANGUL_N_COUNT);
  const vowel = HANGUL_V_BASE + Math.floor((syllableIndex % HANGUL_N_COUNT) / HANGUL_T_COUNT);
  const trailingIndex = syllableIndex % HANGUL_T_COUNT;
  return trailingIndex === 0
    ? [leading, vowel]
    : [leading, vowel, HANGUL_T_BASE + trailingIndex];
}

function compatibilityDecompose(
  input: readonly number[],
  budget: NormalizationBudgetV0,
): number[] {
  const output: number[] = [];
  let outputBytes = 0;
  const stack: number[] = [];
  for (let inputIndex = 0; inputIndex < input.length; inputIndex += 1) {
    stack.push(input[inputIndex]!);
    while (stack.length > 0) {
      chargeWork(budget);
      const codePoint = stack.pop()!;
      const decomposition = hangulDecomposition(codePoint)
        ?? planningCatalogNfkcDecompositionMapV0.get(codePoint);
      if (decomposition !== undefined) {
        for (let index = decomposition.length - 1; index >= 0; index -= 1) {
          stack.push(decomposition[index]!);
        }
        continue;
      }
      outputBytes += utf8Bytes(codePoint);
      if (outputBytes > budget.maxOutputUtf8Bytes) {
        throw new PlanningCatalogNormalizationLimitV0Error(
          `Unicode ${PLANNING_CATALOG_UNICODE_NFKC_VERSION_V0} decomposition exceeds ${budget.maxOutputUtf8Bytes} output UTF-8 bytes`,
        );
      }
      output.push(codePoint);
    }
  }
  return output;
}

function canonicalOrder(input: readonly number[], budget: NormalizationBudgetV0): number[] {
  const output: number[] = [];
  const buckets = new Map<number, number[]>();
  const usedCanonicalClasses: number[] = [];
  let starter: number | undefined;
  const flush = () => {
    if (starter !== undefined) output.push(starter);
    usedCanonicalClasses.sort((left, right) => left - right);
    for (const canonicalClass of usedCanonicalClasses) {
      output.push(...buckets.get(canonicalClass)!);
    }
    buckets.clear();
    usedCanonicalClasses.length = 0;
  };
  for (const codePoint of input) {
    chargeWork(budget);
    const canonicalClass = planningCatalogCanonicalCombiningClassMapV0.get(codePoint) ?? 0;
    if (canonicalClass === 0) {
      flush();
      starter = codePoint;
    } else {
      const bucket = buckets.get(canonicalClass);
      if (bucket === undefined) {
        buckets.set(canonicalClass, [codePoint]);
        usedCanonicalClasses.push(canonicalClass);
      } else {
        bucket.push(codePoint);
      }
    }
  }
  flush();
  return output;
}

function hangulComposition(starter: number, codePoint: number): number | undefined {
  const leadingIndex = starter - HANGUL_L_BASE;
  if (leadingIndex >= 0 && leadingIndex < HANGUL_L_COUNT) {
    const vowelIndex = codePoint - HANGUL_V_BASE;
    if (vowelIndex >= 0 && vowelIndex < HANGUL_V_COUNT) {
      return HANGUL_S_BASE + (leadingIndex * HANGUL_V_COUNT + vowelIndex) * HANGUL_T_COUNT;
    }
  }
  const syllableIndex = starter - HANGUL_S_BASE;
  const trailingIndex = codePoint - HANGUL_T_BASE;
  if (
    syllableIndex >= 0
    && syllableIndex < HANGUL_S_COUNT
    && syllableIndex % HANGUL_T_COUNT === 0
    && trailingIndex > 0
    && trailingIndex < HANGUL_T_COUNT
  ) {
    return starter + trailingIndex;
  }
  return undefined;
}

function canonicalCompose(input: readonly number[], budget: NormalizationBudgetV0): number[] {
  if (input.length === 0) return [];
  const output = [input[0]!];
  let starterPosition = 0;
  let starter = input[0]!;
  let lastCanonicalClass = planningCatalogCanonicalCombiningClassMapV0.get(starter) ?? 0;
  for (let index = 1; index < input.length; index += 1) {
    chargeWork(budget);
    const codePoint = input[index]!;
    const canonicalClass = planningCatalogCanonicalCombiningClassMapV0.get(codePoint) ?? 0;
    const composite = hangulComposition(starter, codePoint)
      ?? planningCatalogCanonicalCompositionMapV0.get(`${starter.toString(16)}.${codePoint.toString(16)}`);
    if (composite !== undefined && (lastCanonicalClass === 0 || lastCanonicalClass < canonicalClass)) {
      output[starterPosition] = composite;
      starter = composite;
      continue;
    }
    if (canonicalClass === 0) {
      starterPosition = output.length;
      starter = codePoint;
    }
    lastCanonicalClass = canonicalClass;
    output.push(codePoint);
  }
  return output;
}

function pinnedNfkc(input: readonly number[], budget: NormalizationBudgetV0): number[] {
  return canonicalCompose(canonicalOrder(compatibilityDecompose(input, budget), budget), budget);
}

function toCodePoints(value: string): number[] {
  return Array.from(value, (item) => item.codePointAt(0)!);
}

function toBoundedString(input: readonly number[], budget: NormalizationBudgetV0): string {
  const chunks: string[] = [];
  let chunk = "";
  let bytes = 0;
  for (const codePoint of input) {
    chargeWork(budget);
    bytes += utf8Bytes(codePoint);
    if (bytes > budget.maxOutputUtf8Bytes) {
      throw new PlanningCatalogNormalizationLimitV0Error(
        `Normalized Unicode ${PLANNING_CATALOG_UNICODE_NFKC_VERSION_V0} text exceeds ${budget.maxOutputUtf8Bytes} output UTF-8 bytes`,
      );
    }
    chunk += String.fromCodePoint(codePoint);
    if (chunk.length >= 4_096) {
      chunks.push(chunk);
      chunk = "";
    }
  }
  if (chunk.length > 0) chunks.push(chunk);
  return chunks.join("");
}

export function normalizePlanningCatalogSurfaceV0(
  value: string,
  limits: PlanningCatalogNormalizationLimitsV0 = {},
): string {
  const maxInputCodePoints = limits.maxInputCodePoints
    ?? PLANNING_CATALOG_NORMALIZATION_MAX_INPUT_CODE_POINTS_V0;
  const budget: NormalizationBudgetV0 = {
    maxOutputUtf8Bytes: limits.maxOutputUtf8Bytes
      ?? PLANNING_CATALOG_NORMALIZATION_MAX_OUTPUT_UTF8_BYTES_V0,
    maxWorkUnits: limits.maxWorkUnits ?? PLANNING_CATALOG_NORMALIZATION_MAX_WORK_UNITS_V0,
    workUnits: 0,
  };
  const raw: number[] = [];
  let inputCodePoints = 0;
  for (const item of value) {
    inputCodePoints += 1;
    chargeWork(budget);
    if (inputCodePoints > maxInputCodePoints) {
      throw new PlanningCatalogNormalizationLimitV0Error(
        `Unicode ${PLANNING_CATALOG_UNICODE_NFKC_VERSION_V0} normalization exceeds ${maxInputCodePoints} input code points`,
      );
    }
    const codePoint = item.codePointAt(0)!;
    if (!isPlanningCatalogForbiddenCodePointV0(codePoint)) raw.push(codePoint);
  }

  const compatible = pinnedNfkc(raw, budget);
  const folded: number[] = [];
  for (const codePoint of compatible) {
    chargeWork(budget);
    for (const item of foldPlanningCatalogCodePointV0(codePoint)) {
      const foldedCodePoint = item.codePointAt(0)!;
      if (!isPlanningCatalogForbiddenCodePointV0(foldedCodePoint)) folded.push(foldedCodePoint);
    }
  }
  const normalized = pinnedNfkc(folded, budget);
  const whitespaceCollapsed: number[] = [];
  let pendingSpace = false;
  for (const codePoint of normalized) {
    chargeWork(budget);
    if (isPlanningCatalogForbiddenCodePointV0(codePoint)) continue;
    if (isPlanningCatalogSeparatorCodePointV0(codePoint)) {
      pendingSpace = whitespaceCollapsed.length > 0;
      continue;
    }
    if (pendingSpace) whitespaceCollapsed.push(0x20);
    pendingSpace = false;
    whitespaceCollapsed.push(codePoint);
  }
  return toBoundedString(whitespaceCollapsed, budget);
}
