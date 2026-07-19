/**
 * ExtractorAgent — over-extracts candidate facts from the chapter text.
 *
 * Reads only the prose; does NOT read existing truth files. Output is a
 * JSON candidate pool consumed by Reconciler.
 */

import type { AgentName } from "@muses/writing-contracts";
import {
  hashReconcilerEvidenceArtifact,
  hashReconcilerEvidenceSource,
  isReconcilerEvidenceQuoteSpan,
  type AgentContext,
} from "@muses/writing-core";
import { BaseAgent, extractJsonObject } from "./base.js";

export interface ExtractorInput {
  readonly chapterNumber: number;
  readonly chapterTitle: string;
  readonly chapterText: string;
}

/** Host-owned evidence index categories (must match ExtractorOutput array fields). */
export const EXTRACTOR_EVIDENCE_CATEGORIES = [
  "characterActions",
  "locationChanges",
  "resourceChanges",
  "relationshipChanges",
  "emotionChanges",
  "informationFlow",
  "plotThreadActivity",
  "timeMarkers",
  "physicalState",
  "temporalFacts",
] as const;

export type ExtractorEvidenceCategory =
  (typeof EXTRACTOR_EVIDENCE_CATEGORIES)[number];

/**
 * Host-owned evidence catalog entry. `ref` is always `${category}/${index}`
 * into the corresponding ExtractorOutput array (post-coercion).
 */
export interface ExtractorEvidenceCatalogEntry {
  readonly ref: string;
  readonly category: ExtractorEvidenceCategory;
  readonly index: number;
  readonly quote: string;
}

export interface ExtractorOutput {
  readonly chapter: number;
  readonly characterActions: ReadonlyArray<unknown>;
  readonly locationChanges: ReadonlyArray<unknown>;
  readonly resourceChanges: ReadonlyArray<unknown>;
  readonly relationshipChanges: ReadonlyArray<unknown>;
  readonly emotionChanges: ReadonlyArray<unknown>;
  readonly informationFlow: ReadonlyArray<unknown>;
  readonly plotThreadActivity: ReadonlyArray<unknown>;
  readonly timeMarkers: ReadonlyArray<unknown>;
  readonly physicalState: ReadonlyArray<unknown>;
  readonly temporalFacts: ReadonlyArray<TemporalFactCandidate>;
  readonly rawResponse: string;
  /** Host-owned digest binding this candidate pool to the exact prose. */
  readonly evidenceSourceHash?: string;
  /** Host-owned digest binding the coerced candidate buckets to their catalog. */
  readonly evidenceArtifactHash?: string;
  /**
   * Optional host-owned catalog of verbatim evidence quotes that appear in
   * chapterText. Built at parse-time; never trusted from model rawResponse.
   */
  readonly evidenceCatalog?: ReadonlyArray<ExtractorEvidenceCatalogEntry>;
}

type TemporalFactCandidate = {
  subject: string;
  predicate: string;
  object: string;
  evidenceQuote?: string;
  [key: string]: unknown;
};

export class ExtractorAgent extends BaseAgent<ExtractorInput, ExtractorOutput> {
  override readonly name: AgentName = "extractor";

  protected override buildUserMessage(input: ExtractorInput): string {
    return [
      `请从下面的第 ${input.chapterNumber} 章「${input.chapterTitle}」正文中提取所有可观察的事实候选。`,
      ``,
      `严格按 prompt 指定的 JSON 格式输出，不要 Markdown、不要解释。`,
      ``,
      `## 正文`,
      input.chapterText,
    ].join("\n");
  }

  protected override parseResponse(
    raw: string,
    input: ExtractorInput,
    _ctx: AgentContext,
  ): ExtractorOutput {
    const parsed = extractJsonObject(raw) as Partial<ExtractorOutput> & {
      chapter?: unknown;
    };
    if (typeof parsed !== "object" || parsed === null) {
      throw new Error("ExtractorAgent: response is not a JSON object");
    }
    const characterActions = asArray(parsed.characterActions);
    const locationChanges = asArray(parsed.locationChanges);
    const resourceChanges = asArray(parsed.resourceChanges);
    const relationshipChanges = asArray(parsed.relationshipChanges);
    const emotionChanges = asArray(parsed.emotionChanges);
    const informationFlow = asArray(parsed.informationFlow);
    const plotThreadActivity = asArray(parsed.plotThreadActivity);
    const timeMarkers = asArray(parsed.timeMarkers);
    const physicalState = asArray(parsed.physicalState);
    const temporalFacts = asTemporalFactCandidates(
      (parsed as { temporalFacts?: unknown }).temporalFacts,
    );

    const buckets: Record<ExtractorEvidenceCategory, ReadonlyArray<unknown>> = {
      characterActions,
      locationChanges,
      resourceChanges,
      relationshipChanges,
      emotionChanges,
      informationFlow,
      plotThreadActivity,
      timeMarkers,
      physicalState,
      temporalFacts,
    };
    const evidenceCatalog = buildEvidenceCatalog(input.chapterText, buckets);
    const evidenceSourceHash = hashReconcilerEvidenceSource(input.chapterText);
    const artifactPool: Readonly<Record<string, unknown>> = {
      chapter: input.chapterNumber,
      ...buckets,
      evidenceSourceHash,
    };
    const evidenceArtifactHash = hashReconcilerEvidenceArtifact(
      artifactPool,
      evidenceCatalog,
    );

    return {
      // source chapter is host-owned; never let model JSON relabel evidence
      // so it can be replayed against a different chapter.
      chapter: input.chapterNumber,
      characterActions,
      locationChanges,
      resourceChanges,
      relationshipChanges,
      emotionChanges,
      informationFlow,
      plotThreadActivity,
      timeMarkers,
      physicalState,
      temporalFacts,
      rawResponse: raw,
      evidenceSourceHash,
      evidenceArtifactHash,
      ...(evidenceCatalog.length > 0 ? { evidenceCatalog } : {}),
    };
  }
}

/**
 * Scan coerced candidate arrays; keep only object rows whose evidenceQuote
 * trims non-empty and appears verbatim in chapterText. Never reads rawResponse.
 */
export function buildEvidenceCatalog(
  chapterText: string,
  buckets: Record<ExtractorEvidenceCategory, ReadonlyArray<unknown>>,
): ExtractorEvidenceCatalogEntry[] {
  const catalog: ExtractorEvidenceCatalogEntry[] = [];
  for (const category of EXTRACTOR_EVIDENCE_CATEGORIES) {
    const rows = buckets[category];
    for (let index = 0; index < rows.length; index += 1) {
      const candidate = rows[index];
      if (typeof candidate !== "object" || candidate === null) continue;
      const quoteRaw = (candidate as Record<string, unknown>).evidenceQuote;
      if (typeof quoteRaw !== "string") continue;
      const quote = quoteRaw.trim();
      if (!isReconcilerEvidenceQuoteSpan(quote)) continue;
      if (!chapterText.includes(quote)) continue;
      catalog.push({
        ref: `${category}/${index}`,
        category,
        index,
        quote,
      });
    }
  }
  return catalog;
}

function asArray(value: unknown): ReadonlyArray<unknown> {
  return Array.isArray(value) ? value : [];
}

function asTemporalFactCandidates(
  value: unknown,
): ReadonlyArray<TemporalFactCandidate> {
  if (!Array.isArray(value)) return [];
  const out: TemporalFactCandidate[] = [];
  for (const v of value) {
    if (typeof v !== "object" || v === null) continue;
    const o = v as Record<string, unknown>;
    if (typeof o.subject !== "string" || typeof o.predicate !== "string" || typeof o.object !== "string") {
      continue;
    }
    const base: Record<string, unknown> & {
      predicate: string;
      object: string;
      evidenceQuote?: string;
    } = {
      predicate: o.predicate,
      object: o.object,
      ...(typeof o.evidenceQuote === "string" ? { evidenceQuote: o.evidenceQuote } : {}),
    };
    for (const [key, extra] of Object.entries(o)) {
      if (key === "subject" || key === "predicate" || key === "object" || key === "evidenceQuote") {
        continue;
      }
      base[key] = extra;
    }
    for (const subject of splitCompoundSubject(o.subject)) {
      out.push({ subject, ...base });
    }
  }
  return out;
}

function splitCompoundSubject(subject: string): string[] {
  const explicitParts = subject
    .split(/\s*[、，,&]\s*/u)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (explicitParts.length > 1) return explicitParts;

  for (const separator of ["和", "与"]) {
    const parts = subject
      .split(separator)
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    if (parts.length > 1 && parts.every(looksLikeSubjectToken)) {
      return parts;
    }
  }

  return [subject];
}

function looksLikeSubjectToken(token: string): boolean {
  const length = Array.from(token).length;
  return (
    length <= 12 &&
    !/[、，,&]/u.test(token) &&
    (/[A-Za-z0-9]/u.test(token) || length >= 2)
  );
}
