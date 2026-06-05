import type {
  RuntimeState,
  StoryConflictWarning,
  TemporalFact,
} from "@muses/writing-contracts";
import { attendNarrative } from "./attention.js";
import { classifyPredicateFamily, isTransitionPredicate, type PredicateFamily } from "./predicate-family.js";

export interface ConsistencyPreflightResult {
  warnings: StoryConflictWarning[];
  conflictingNewFactIds: Set<string>;
}

function isLiveAt(fact: TemporalFact, atChapter: number): boolean {
  return fact.validFrom <= atChapter && (fact.validUntil === null || fact.validUntil >= atChapter);
}

function sortedUniqueChapters(...chapters: number[]): number[] {
  return [...new Set(chapters)].sort((a, b) => a - b);
}

function warningId(oldFact: TemporalFact, newFact: TemporalFact): string {
  return `scw-${oldFact.id}-${newFact.id}`;
}

function hasTransitionBetween(
  subject: string,
  oldFact: TemporalFact,
  newFact: TemporalFact,
  state: RuntimeState,
): boolean {
  return state.temporalFacts.some((fact) =>
    fact.subject === subject
    && isTransitionPredicate(fact.predicate)
    && fact.status !== "deprecated"
    && fact.status !== "superseded"
    && fact.validFrom > oldFact.validFrom
    && fact.validFrom <= newFact.sourceChapter
  );
}

function isExclusiveStateChange(
  family: PredicateFamily,
  oldFact: TemporalFact,
  newFact: TemporalFact,
): boolean {
  if (family === "relationship_stance") {
    return oldFact.object !== newFact.object || oldFact.predicate !== newFact.predicate;
  }
  return oldFact.object !== newFact.object;
}

function describeFact(fact: TemporalFact): string {
  return `${fact.predicate}${fact.object}`;
}

export function consistencyPreflight(
  newFacts: ReadonlyArray<TemporalFact>,
  state: RuntimeState,
  atChapter: number,
): ConsistencyPreflightResult {
  const warnings: StoryConflictWarning[] = [];
  const conflictingNewFactIds = new Set<string>();

  for (const newFact of newFacts) {
    const newFamily = classifyPredicateFamily(newFact.predicate);
    if (newFamily === undefined) continue;

    const recalled = attendNarrative(
      {
        subject: newFact.subject,
        // NOTE[P7-2-DEFER]: v0 recall remains subject-only; broader
        // non-character/object-targeted recall is deferred.
        purpose: "audit_consistency",
        temporalScope: "live_plus_expired",
        atChapter,
        limit: 20,
      },
      state,
    ).slice(0, 20);

    for (const token of recalled) {
      const oldFact = token.fact;
      if (oldFact.id === newFact.id) continue;
      if (oldFact.subject !== newFact.subject) continue;
      if (!isLiveAt(oldFact, atChapter)) continue;

      const oldFamily = classifyPredicateFamily(oldFact.predicate);
      if (oldFamily !== newFamily) continue;
      if (!isExclusiveStateChange(newFamily, oldFact, newFact)) continue;
      if (hasTransitionBetween(newFact.subject, oldFact, newFact, state)) continue;

      conflictingNewFactIds.add(newFact.id);
      warnings.push({
        id: warningId(oldFact, newFact),
        // Keep `exclusive_state_overlap` in the contract for future hard
        // mutual-exclusion cases; ordinary bridgeable state changes are P7-2
        // `missing_transition` warnings when no transition event is present.
        kind: "missing_transition",
        severity: "warn",
        subject: newFact.subject,
        predicateFamily: newFamily,
        oldFactIds: [oldFact.id],
        newFactIds: [newFact.id],
        chapters: sortedUniqueChapters(oldFact.sourceChapter, newFact.sourceChapter),
        oldObject: oldFact.object,
        newObject: newFact.object,
        ...((oldFact.evidenceQuote !== undefined || newFact.evidenceQuote !== undefined)
          ? {
              evidence: {
                ...(oldFact.evidenceQuote !== undefined ? { old: oldFact.evidenceQuote } : {}),
                ...(newFact.evidenceQuote !== undefined ? { new: newFact.evidenceQuote } : {}),
              },
            }
          : {}),
        explanation:
          `${newFact.subject} 从 ${describeFact(oldFact)}(第${oldFact.sourceChapter}章) `
          + `变为 ${describeFact(newFact)}(第${newFact.sourceChapter}章)，缺少过渡桥段。`,
        suggestedAction: "补一段桥段交代该变化，或人工裁决(接受新事实/标旧 superseded/标新 candidate)",
      });
    }
  }

  return { warnings, conflictingNewFactIds };
}
