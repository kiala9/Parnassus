/**
 * ExtractorAgent — over-extracts candidate facts from the chapter text.
 *
 * Reads only the prose; does NOT read existing truth files. Output is a
 * JSON candidate pool consumed by Reconciler.
 */

import type { AgentName } from "@muses/writing-contracts";
import type { AgentContext } from "@muses/writing-core";
import { BaseAgent, extractJsonObject } from "./base.js";

export interface ExtractorInput {
  readonly chapterNumber: number;
  readonly chapterTitle: string;
  readonly chapterText: string;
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
    return {
      chapter: typeof parsed.chapter === "number" ? parsed.chapter : input.chapterNumber,
      characterActions: asArray(parsed.characterActions),
      locationChanges: asArray(parsed.locationChanges),
      resourceChanges: asArray(parsed.resourceChanges),
      relationshipChanges: asArray(parsed.relationshipChanges),
      emotionChanges: asArray(parsed.emotionChanges),
      informationFlow: asArray(parsed.informationFlow),
      plotThreadActivity: asArray(parsed.plotThreadActivity),
      timeMarkers: asArray(parsed.timeMarkers),
      physicalState: asArray(parsed.physicalState),
      temporalFacts: asTemporalFactCandidates(
        (parsed as { temporalFacts?: unknown }).temporalFacts,
      ),
      rawResponse: raw,
    };
  }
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
