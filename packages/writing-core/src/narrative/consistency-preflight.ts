import type {
  RuntimeState,
  StoryConflictWarning,
  TemporalFact,
} from "@muses/writing-contracts";
import { attendNarrative } from "./attention.js";
import { classifyPredicateFamily } from "./predicate-family.js";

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
      if (oldFact.object === newFact.object) continue;

      const oldFamily = classifyPredicateFamily(oldFact.predicate);
      if (oldFamily !== newFamily) continue;

      conflictingNewFactIds.add(newFact.id);
      warnings.push({
        id: warningId(oldFact, newFact),
        kind: "exclusive_state_overlap",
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
          `${newFact.subject} 同一 ${newFamily} 状态冲突: `
          + `旧=${oldFact.object}(第${oldFact.sourceChapter}章) `
          + `vs 新=${newFact.object}(第${newFact.sourceChapter}章).`,
        suggestedAction: "人工裁决：接受新事实(旧 expire)/标旧 superseded/标新 candidate/改本章",
      });
    }
  }

  return { warnings, conflictingNewFactIds };
}
