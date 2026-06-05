import {
  type ContinuityAuditCacheEntry,
  type ContinuityAuditIssue,
  type ContinuityAuditReview,
  type PredicateKeywordProposal,
  type PredicateKeywordProposalExample,
  type PredicateKeywordProposalFamily,
  type PredicateKeywordProposalPolarity,
  type PredicateKeywordProposalScope,
} from "@muses/writing-contracts";

const MIN_PATTERN_FREQUENCY = 2;
const PROPOSAL_FAMILIES = [
  "location",
  "possession",
  "alive_state",
  "relationship_stance",
  "knowledge_state",
  "transition",
  "ignore",
] as const satisfies readonly PredicateKeywordProposalFamily[];

export type CuratorPatternSource =
  | "predicate_signal_gap_issue"
  | "preflight_signal";

export interface CuratorPattern {
  readonly source: CuratorPatternSource;
  readonly family: PredicateKeywordProposalFamily;
  readonly keyword: string;
  readonly polarity: PredicateKeywordProposalPolarity;
  readonly scope: PredicateKeywordProposalScope;
  readonly frequency: number;
  readonly total: number;
  readonly examples: readonly PredicateKeywordProposalExample[];
  readonly createdAt: string;
}

interface Observation {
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

export const Curator = {
  parse(
    reviews: readonly ContinuityAuditReview[],
    cache: readonly ContinuityAuditCacheEntry[],
  ): CuratorPattern[] {
    const observations = [
      ...observationsFromReviews(reviews),
      ...observationsFromCache(cache),
    ];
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
    const total = recurring.reduce((sum, group) => sum + group.examples.length, 0);

    return recurring.map((group) => ({
      source: group.source,
      family: group.family,
      keyword: group.keyword,
      polarity: group.polarity,
      scope: group.scope,
      frequency: group.examples.length,
      total,
      examples: group.examples,
      createdAt: group.createdAt,
    }));
  },

  generateProposals(patterns: readonly CuratorPattern[]): PredicateKeywordProposal[] {
    return patterns.map((pattern) => ({
      id: proposalId(pattern),
      family: pattern.family,
      keyword: pattern.keyword,
      matchMode: "includes",
      polarity: pattern.polarity,
      scope: pattern.scope,
      confidence: pattern.total > 0 ? pattern.frequency / pattern.total : 0,
      examples: [...pattern.examples],
      status: "proposed",
      curatorNote: noteFor(pattern),
      createdAt: pattern.createdAt,
    }));
  },
} as const;

function observationsFromReviews(
  reviews: readonly ContinuityAuditReview[],
): Observation[] {
  const observations: Observation[] = [];
  for (const review of reviews) {
    const acceptedIssueIds = new Set(review.acceptances.map((a) => a.issueId));
    for (const issue of review.issues) {
      if (issue.kind !== "predicate_signal_gap") continue;
      if (acceptedIssueIds.has(issue.id)) continue;

      const fields = fieldsFromIssue(issue);
      const family = parseFamily(fields.family);
      if (!family || !fields.keyword) continue;

      const evidence = issue.evidence[0];
      const example: PredicateKeywordProposalExample = {
        reviewId: review.reviewId,
        issueId: issue.id,
        chapter: evidence?.chapter ?? review.chapterRange.to,
        ...(evidence?.quote !== undefined ? { quote: evidence.quote } : {}),
      };
      observations.push({
        source: "predicate_signal_gap_issue",
        family,
        keyword: fields.keyword,
        polarity: polarityFor(family),
        scope: "book",
        example,
        createdAt: review.modelTrace.generatedAt,
      });
    }
  }
  return observations;
}

function observationsFromCache(
  cache: readonly ContinuityAuditCacheEntry[],
): Observation[] {
  const observations: Observation[] = [];
  for (const entry of cache) {
    for (const signal of entry.preflightSignals) {
      const family = parseFamily(signal.predicateFamily);
      if (!family) continue;
      const chapter = signal.chapters[0] ?? entry.chapterRange.to;
      observations.push({
        source: "preflight_signal",
        family,
        keyword: signal.subject,
        polarity: polarityFor(family),
        scope: "book",
        example: {
          reviewId: entry.reviewId ?? entry.cacheId,
          issueId: signal.id,
          chapter,
        },
        createdAt: entry.createdAt,
      });
    }
  }
  return observations;
}

function fieldsFromIssue(
  issue: ContinuityAuditIssue,
): { readonly family?: string; readonly keyword?: string } {
  const text = [
    issue.title,
    issue.description,
    ...issue.evidence.flatMap((e) => (e.quote !== undefined ? [e.quote] : [])),
  ].join("\n");
  const family = extractField(text, ["family", "predicateFamily", "类别", "家族"]);
  const keyword = extractField(text, ["keyword", "predicate", "关键词", "谓词"]);
  return {
    ...(family !== undefined ? { family } : {}),
    ...(keyword !== undefined ? { keyword } : {}),
  };
}

function extractField(text: string, names: readonly string[]): string | undefined {
  for (const name of names) {
    const escaped = escapeRegExp(name);
    const match = new RegExp(
      `${escaped}\\s*[:=：]\\s*([^\\s;；,，。\\n]+)`,
      "i",
    ).exec(text);
    if (match?.[1]) return match[1].trim();
  }
  return undefined;
}

function parseFamily(value: string | undefined): PredicateKeywordProposalFamily | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return PROPOSAL_FAMILIES.find((family) => family === trimmed);
}

function polarityFor(
  family: PredicateKeywordProposalFamily,
): PredicateKeywordProposalPolarity {
  if (family === "transition") return "transition";
  if (family === "ignore") return "exclude";
  return "state";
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
  const source =
    pattern.source === "predicate_signal_gap_issue"
      ? "predicate_signal_gap issues"
      : "preflight signals";
  return `Detected ${pattern.frequency} recurring ${source}.`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
