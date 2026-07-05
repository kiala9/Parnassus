import type {
  RuntimeState,
  StoryConflictWarning,
  TemporalFact,
} from "@muses/writing-contracts";
import { classifyPredicateFamily, transitionFamilyOf, type PredicateFamily } from "./predicate-family.js";

export interface ConsistencyPreflightResult {
  warnings: StoryConflictWarning[];
  conflictingNewFactIds: Set<string>;
}

function isLiveAt(fact: TemporalFact, atChapter: number): boolean {
  return fact.validFrom <= atChapter && (fact.validUntil === null || fact.validUntil >= atChapter);
}

function isLiveStatus(fact: TemporalFact): boolean {
  return fact.status !== "deprecated" && fact.status !== "superseded";
}

function sortedUniqueChapters(...chapters: number[]): number[] {
  return [...new Set(chapters)].sort((a, b) => a - b);
}

function warningId(oldFact: TemporalFact, newFact: TemporalFact): string {
  return `scw-${oldFact.id}-${newFact.id}`;
}

function hasTransitionBetween(
  family: PredicateFamily,
  subject: string,
  oldFact: TemporalFact,
  newFact: TemporalFact,
  state: RuntimeState,
  // Also consider transitions narrated + extracted in the CURRENT chapter (this
  // run's batch), not just the committed ledger. An on-page move ("林秋跨进内院")
  // is extracted at the SAME sourceChapter as the new state fact, so it lives in
  // newFacts (not yet applied to state.temporalFacts) and must be able to bridge
  // its own state change. The window (sourceChapter <= newFact.sourceChapter)
  // already admits a same-chapter bridge; state facts in the batch never match
  // (transitionFamilyOf is undefined for 位于-style predicates).
  newFacts: ReadonlyArray<TemporalFact>,
): boolean {
  const pool = [...(state.temporalFacts ?? []), ...newFacts];
  return pool.some((fact) =>
    fact.subject === subject
    && isLiveStatus(fact)
    && transitionFamilyOf(fact.predicate) === family
    && (family !== "relationship_stance" || fact.object === newFact.object)
    && fact.sourceChapter > oldFact.sourceChapter
    && fact.sourceChapter <= newFact.sourceChapter
  );
}

// Exported for applyDelta's ledger-hygiene supersede — the same set of
// families where a subject can only hold one live value at a time.
export const EXCLUSIVE_FAMILIES = new Set<PredicateFamily>([
  "location",
  "alive_state",
  "relationship_stance",
]);

const DEAD_STATE_KEYWORDS = ["死", "死亡", "身亡", "丧生", "丧命", "毙命", "咽气"] as const;
const ALIVE_STATE_KEYWORDS = ["活着", "存活", "苟活", "复活", "还活着"] as const;

function aliveStateOf(predicate: string): "alive" | "dead" | `unknown:${string}` {
  if (DEAD_STATE_KEYWORDS.some((keyword) => predicate.includes(keyword))) return "dead";
  if (ALIVE_STATE_KEYWORDS.some((keyword) => predicate.includes(keyword))) return "alive";
  return `unknown:${predicate}`;
}

function isExclusiveStateChange(
  family: PredicateFamily,
  oldFact: TemporalFact,
  newFact: TemporalFact,
): boolean {
  if (family === "relationship_stance") {
    return oldFact.predicate !== newFact.predicate;
  }
  if (family === "alive_state") {
    return aliveStateOf(oldFact.predicate) !== aliveStateOf(newFact.predicate);
  }
  return oldFact.object !== newFact.object;
}

function stateKey(fact: TemporalFact, family: PredicateFamily): string {
  if (family === "relationship_stance") return `${fact.subject}\u0000${family}\u0000${fact.object}`;
  return `${fact.subject}\u0000${family}`;
}

function isSamePolicyScope(
  oldFact: TemporalFact,
  newFact: TemporalFact,
  family: PredicateFamily,
): boolean {
  return family !== "relationship_stance" || oldFact.object === newFact.object;
}

function compareLatestFact(
  current: { fact: TemporalFact; index: number } | undefined,
  candidate: TemporalFact,
  candidateIndex: number,
): { fact: TemporalFact; index: number } {
  if (current === undefined) return { fact: candidate, index: candidateIndex };
  if (candidate.sourceChapter > current.fact.sourceChapter) return { fact: candidate, index: candidateIndex };
  if (candidate.sourceChapter === current.fact.sourceChapter && candidateIndex > current.index) {
    return { fact: candidate, index: candidateIndex };
  }
  return current;
}

function latestLiveSameFamilyFact(
  newFact: TemporalFact,
  family: PredicateFamily,
  state: RuntimeState,
  atChapter: number,
): TemporalFact | undefined {
  let latest: { fact: TemporalFact; index: number } | undefined;

  (state.temporalFacts ?? []).forEach((oldFact, index) => {
    if (oldFact.id === newFact.id) return;
    if (oldFact.subject !== newFact.subject) return;
    // Only EARLIER chapters are "prior state". A fact at the SAME sourceChapter is
    // a re-run/redo leftover (a first run has no same-chapter ledger fact yet), and
    // including it masks re-detection (latest == the new fact's own value → no
    // change). Strictly `<` keeps re-runs reproducible.
    if (oldFact.sourceChapter >= newFact.sourceChapter) return;
    if (!isLiveAt(oldFact, atChapter)) return;
    if (!isLiveStatus(oldFact)) return;
    if (classifyPredicateFamily(oldFact.predicate) !== family) return;
    if (!isSamePolicyScope(oldFact, newFact, family)) return;

    latest = compareLatestFact(latest, oldFact, index);
  });

  return latest?.fact;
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
  const warnedStateKeys = new Set<string>();

  for (const newFact of newFacts) {
    const newFamily = classifyPredicateFamily(newFact.predicate);
    if (newFamily === undefined) continue;
    if (!EXCLUSIVE_FAMILIES.has(newFamily)) continue;

    const key = stateKey(newFact, newFamily);
    if (warnedStateKeys.has(key)) continue;

    const oldFact = latestLiveSameFamilyFact(newFact, newFamily, state, atChapter);
    if (oldFact === undefined) continue;
    if (!isExclusiveStateChange(newFamily, oldFact, newFact)) continue;
    if (hasTransitionBetween(newFamily, newFact.subject, oldFact, newFact, state, newFacts)) continue;

    conflictingNewFactIds.add(newFact.id);
    warnedStateKeys.add(key);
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

  return { warnings, conflictingNewFactIds };
}
