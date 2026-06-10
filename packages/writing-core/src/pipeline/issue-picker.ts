import type {
  AuditIssue,
  ContinuityAuditEvidence,
  ContinuityAuditIssue,
  ContinuityPatchRecalledFactExcerpt,
  IssueMajorCategory,
} from "@muses/writing-contracts";
import { genId } from "../util/id.js";

export function defaultIssueSelection(
  issues: ReadonlyArray<AuditIssue>,
): AuditIssue[] {
  return issues.filter(
    (issue) => issue.severity === "block" || issue.severity === "warn",
  );
}

export function addUserIssue(
  text: string,
  category?: IssueMajorCategory,
): AuditIssue {
  return {
    id: genId("ui"),
    severity: "warn",
    dimension: text,
    description: text,
    userAdded: true,
    ...(category !== undefined ? { majorCategory: category } : {}),
  } as AuditIssue;
}

export interface ContinuityIssueBridgeOptions {
  readonly recalledFactExcerpts?: ReadonlyArray<ContinuityPatchRecalledFactExcerpt>;
}

export function continuityIssueToAuditIssue(
  reviewId: string,
  issue: ContinuityAuditIssue,
  options: ContinuityIssueBridgeOptions = {},
): AuditIssue {
  const evidence = formatContinuityEvidence(issue.evidence);
  const bridgeIssueId = `ca-revise:${reviewId}:${issue.id}`;
  const recalledFactExcerpts = [...(options.recalledFactExcerpts ?? [])];
  const tokenHints = continuityPatchTokenHints(issue, recalledFactExcerpts);
  return {
    id: bridgeIssueId,
    severity: issue.severity,
    dimension: "连续性",
    description: `${issue.title}\n${issue.description}`,
    suggestion: issue.suggestedAction,
    module: "continuity",
    majorCategory: "continuity",
    repairLevel: "continuity_patch",
    userAdded: true,
    ...(evidence !== undefined ? { evidence } : {}),
    continuityPatchContext: {
      reviewId,
      sourceIssueId: issue.id,
      bridgeIssueId,
      kind: issue.kind,
      title: issue.title,
      description: issue.description,
      suggestedAction: issue.suggestedAction,
      evidence: [...issue.evidence],
      relatedFactIds: [...(issue.relatedFactIds ?? [])],
      relatedHookIds: [...(issue.relatedHookIds ?? [])],
      recalledFactExcerpts,
      tokenHints,
    },
  };
}

function formatContinuityEvidence(
  evidence: ReadonlyArray<ContinuityAuditEvidence>,
): string | undefined {
  if (evidence.length === 0) return undefined;
  return evidence.map((item) => {
    const prefix = `${item.source} 第 ${item.chapter} 章`;
    return item.quote ? `${prefix}: ${item.quote}` : prefix;
  }).join("\n");
}

function continuityPatchTokenHints(
  issue: ContinuityAuditIssue,
  recalledFacts: ReadonlyArray<ContinuityPatchRecalledFactExcerpt>,
): string[] {
  const raw = [
    issue.title,
    issue.description,
    issue.suggestedAction,
    ...issue.evidence.map((item) => item.quote ?? ""),
    ...recalledFacts.map((fact) => fact.text),
  ];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const text of raw) {
    for (const token of tokenizeChineseContinuityText(text)) {
      if (!seen.has(token)) {
        seen.add(token);
        tokens.push(token);
      }
    }
  }
  return tokens;
}

/** Common Chinese function words — split segments so token hints stay entity-sized. */
const CONTINUITY_FUNCTION_WORD_RE =
  /[的了吗是在也有与和而或但从到后仍已]/u;

function tokenizeChineseContinuityText(text: string): string[] {
  const tokens: string[] = [];
  const segments = text
    .split(/[^\p{Script=Han}A-Za-z0-9_]+/u)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  for (const segment of segments) {
    collectContinuityTokens(segment, tokens);
  }
  return tokens;
}

function collectContinuityTokens(segment: string, out: string[]): void {
  for (const chunk of segment.split(CONTINUITY_FUNCTION_WORD_RE)) {
    const token = chunk.trim();
    if (token.length < 2) continue;
    // Peel common bridge-action verb prefix so locations stay separate entities.
    if (token.startsWith("补写") && token.length > 2) {
      out.push("补写");
      collectContinuityTokens(token.slice(2), out);
      continue;
    }
    out.push(token);
  }
}
