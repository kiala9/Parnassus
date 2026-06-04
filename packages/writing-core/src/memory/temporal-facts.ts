/**
 * PM-1 temporal-fact query helpers. Pure functions over the append-only
 * ledger; foundation for PM-2 retrieval + auditor continuity checks.
 */

import type { TemporalFact } from "@muses/writing-contracts";

/**
 * Facts holding at `chapter`: validFrom <= chapter and (validUntil null OR
 * validUntil >= chapter). Both interval ends are inclusive; null = open.
 */
export function factsValidAt(
  facts: readonly TemporalFact[],
  chapter: number,
): TemporalFact[] {
  return facts.filter(
    (f) =>
      f.validFrom <= chapter &&
      (f.validUntil === null || f.validUntil >= chapter),
  );
}

/** All facts whose subject exactly matches `subject`. */
export function factsAbout(
  facts: readonly TemporalFact[],
  subject: string,
): TemporalFact[] {
  return facts.filter((f) => f.subject === subject);
}
