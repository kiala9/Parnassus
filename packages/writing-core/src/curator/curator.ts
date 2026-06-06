import {
  type ContinuityAuditCacheEntry,
  type ContinuityAuditReview,
  type PredicateKeywordProposal,
  type PredicateKeywordProposalExample,
  type PredicateKeywordProposalFamily,
  type PredicateKeywordProposalPolarity,
  type PredicateKeywordProposalScope,
} from "@muses/writing-contracts";

const MIN_PATTERN_FREQUENCY = 2;
const CONFIDENCE_TARGET_FREQUENCY = 3;

/** @deprecated Task 3.4 will introduce a replacement source once the new Predicate Curator is implemented. */
export type CuratorPatternSource = "predicate_signal_gap_issue";

export interface CuratorPattern {
  readonly source: CuratorPatternSource;
  readonly family: PredicateKeywordProposalFamily;
  readonly keyword: string;
  readonly polarity: PredicateKeywordProposalPolarity;
  readonly scope: PredicateKeywordProposalScope;
  readonly frequency: number;
  readonly examples: readonly PredicateKeywordProposalExample[];
  readonly createdAt: string;
}

export interface CuratorObservation {
  readonly source: CuratorPatternSource;
  readonly family: PredicateKeywordProposalFamily;
  readonly keyword: string;
  readonly polarity: PredicateKeywordProposalPolarity;
  readonly scope: PredicateKeywordProposalScope;
  readonly example: PredicateKeywordProposalExample;
  readonly createdAt: string;
}

interface MutableGroup {
  source: CuratorPatternSource;
  family: PredicateKeywordProposalFamily;
  keyword: string;
  polarity: PredicateKeywordProposalPolarity;
  scope: PredicateKeywordProposalScope;
  examples: PredicateKeywordProposalExample[];
  createdAt: string;
}

export function groupCuratorObservations(
  observations: readonly CuratorObservation[],
): CuratorPattern[] {
  const groups = new Map<string, MutableGroup>();

  for (const observation of observations) {
    const key = [
      observation.family,
      observation.keyword,
      observation.polarity,
      observation.scope,
    ].join("\u0000");
    const existing = groups.get(key);
    if (existing) {
      existing.examples.push(observation.example);
      if (observation.createdAt < existing.createdAt) {
        existing.createdAt = observation.createdAt;
      }
    } else {
      groups.set(key, {
        source: observation.source,
        family: observation.family,
        keyword: observation.keyword,
        polarity: observation.polarity,
        scope: observation.scope,
        examples: [observation.example],
        createdAt: observation.createdAt,
      });
    }
  }

  const recurring = [...groups.values()].filter(
    (group) => group.examples.length >= MIN_PATTERN_FREQUENCY,
  );
  return recurring.map((group) => ({
    source: group.source,
    family: group.family,
    keyword: group.keyword,
    polarity: group.polarity,
    scope: group.scope,
    frequency: group.examples.length,
    examples: group.examples,
    createdAt: group.createdAt,
  }));
}

export const Curator = {
  parse(
    reviews: readonly ContinuityAuditReview[],
    cache: readonly ContinuityAuditCacheEntry[],
  ): CuratorPattern[] {
    void cache;
    return groupCuratorObservations(observationsFromReviews(reviews));
  },

  generateProposals(patterns: readonly CuratorPattern[]): PredicateKeywordProposal[] {
    return patterns.map((pattern) => ({
      id: proposalId(pattern),
      family: pattern.family,
      keyword: pattern.keyword,
      matchMode: "includes",
      polarity: pattern.polarity,
      scope: pattern.scope,
      confidence: Math.min(1, pattern.frequency / CONFIDENCE_TARGET_FREQUENCY),
      examples: [...pattern.examples],
      status: "proposed",
      curatorNote: noteFor(pattern),
      createdAt: pattern.createdAt,
    }));
  },
} as const;

// Task 3.4 will redesign the curator source. predicate_signal_gap was removed
// from the CA issue kind enum (Task 1.1), so this function no longer has any
// valid issues to extract observations from.
function observationsFromReviews(
  _reviews: readonly ContinuityAuditReview[],
): CuratorObservation[] {
  return [];
}

function proposalId(pattern: CuratorPattern): string {
  return `pkp-${pattern.family}-${slug(pattern.keyword)}`;
}

function slug(value: string): string {
  const ascii = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (ascii.length > 0) return ascii;
  return [...value].map((ch) => ch.codePointAt(0)?.toString(16) ?? "0").join("-");
}

function noteFor(pattern: CuratorPattern): string {
  void pattern.source;
  return `Detected ${pattern.frequency} recurring issues.`;
}
