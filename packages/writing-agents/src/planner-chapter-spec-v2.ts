import {
  PlannerChapterSpecCandidateEnvelopeV0Schema,
  type ChapterSpecCandidateV0,
  type PlannerMemoArtifactV0,
} from "@muses/writing-contracts";
import { chapterSpecCandidateHashV0, sha256Utf8 } from "@muses/writing-core";

import { extractFrontmatterAndBody } from "./base.js";
import type { PlannerInput, PlannerOutput } from "./planner.js";

export const CHAPTER_SPEC_CANDIDATE_BEGIN =
  "=== CHAPTER_SPEC_CANDIDATE_V0_BEGIN ===";
export const CHAPTER_SPEC_CANDIDATE_END =
  "=== CHAPTER_SPEC_CANDIDATE_V0_END ===";

export interface PlannerOutputV2 extends PlannerOutput {
  readonly chapterSpecCandidate: ChapterSpecCandidateV0;
  readonly plannerMemoArtifact: PlannerMemoArtifactV0;
}

function standaloneMarkerIndexes(input: string, marker: string): number[] {
  const indexes: number[] = [];
  const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const expression = new RegExp(`^[\\t ]*${escaped}[\\t ]*\\r?$`, "gm");
  for (const match of input.matchAll(expression)) {
    indexes.push(match.index!);
  }
  return indexes;
}

function stripStrictPlanEnd(raw: string): string {
  const matches = [...raw.matchAll(/^===\s*PLAN_END\s*===\s*$/gim)];
  if (matches.length > 1) {
    throw new Error("Planner V2: duplicate PLAN_END sentinel");
  }
  if (matches.length === 0) return raw.trimEnd();
  const match = matches[0]!;
  const index = match.index!;
  if (raw.slice(index + match[0].length).trim().length > 0) {
    throw new Error("Planner V2: trailing output after PLAN_END sentinel");
  }
  return raw.slice(0, index).trimEnd();
}

/**
 * Strict V2 parser. Legacy PlannerAgent parsing remains unchanged and cannot
 * enter the V2 materializer without this exactly-once candidate envelope.
 */
export function parsePlannerOutputV2(
  raw: string,
  input: PlannerInput,
): PlannerOutputV2 {
  const settled = stripStrictPlanEnd(raw);
  const beginIndexes = standaloneMarkerIndexes(
    settled,
    CHAPTER_SPEC_CANDIDATE_BEGIN,
  );
  const endIndexes = standaloneMarkerIndexes(settled, CHAPTER_SPEC_CANDIDATE_END);
  if (beginIndexes.length !== 1 || endIndexes.length !== 1) {
    throw new Error(
      "Planner V2: exactly one chapter-spec candidate envelope is required",
    );
  }
  const begin = beginIndexes[0]!;
  const end = endIndexes[0]!;
  if (end <= begin) {
    throw new Error("Planner V2: malformed chapter-spec candidate envelope");
  }
  const beginLineEnd = settled.indexOf("\n", begin);
  if (beginLineEnd < 0) {
    throw new Error("Planner V2: candidate envelope has no JSON payload");
  }
  const endLineEnd = settled.indexOf("\n", end);
  const trailing = endLineEnd < 0 ? "" : settled.slice(endLineEnd + 1);
  if (trailing.trim().length > 0) {
    throw new Error("Planner V2: candidate envelope must be the final payload");
  }

  const jsonText = settled.slice(beginLineEnd + 1, end).trim();
  let decoded: unknown;
  try {
    decoded = JSON.parse(jsonText) as unknown;
  } catch {
    throw new Error("Planner V2: malformed candidate JSON envelope");
  }
  const envelope = PlannerChapterSpecCandidateEnvelopeV0Schema.safeParse(decoded);
  if (!envelope.success) {
    throw new Error("Planner V2: candidate JSON does not match the strict schema");
  }

  const memo = settled.slice(0, begin).replaceAll("\r\n", "\n").trimEnd();
  const { frontmatter, body } = extractFrontmatterAndBody(memo);
  if (!body) throw new Error("Planner V2: empty memo body");
  const goal = String(frontmatter["goal"] ?? "").trim();
  if (!goal) throw new Error("Planner V2: memo frontmatter missing required goal");
  const chapter = Number(frontmatter["chapter"] ?? input.chapterNumber);
  if (!Number.isInteger(chapter) || chapter <= 0) {
    throw new Error("Planner V2: invalid memo chapter number");
  }
  if (
    envelope.data.payload.chapterNumber !== chapter ||
    envelope.data.payload.chapterNumber !== input.chapterNumber
  ) {
    throw new Error("Planner V2: candidate chapter number does not match planning input");
  }
  const isGoldenOpening = Boolean(
    frontmatter["isGoldenOpening"] ?? input.isGoldenOpening ?? false,
  );
  const threadRefsRaw = frontmatter["threadRefs"];
  const threadRefs = Array.isArray(threadRefsRaw)
    ? threadRefsRaw.map((value) => String(value))
    : [];
  const rawWordBudget = frontmatter["wordBudget"];
  const wordBudget =
    typeof rawWordBudget === "number" && rawWordBudget > 0
      ? rawWordBudget
      : typeof input.wordBudget === "number" && input.wordBudget > 0
        ? input.wordBudget
        : 3000;
  const candidateHash = chapterSpecCandidateHashV0(envelope.data.payload);
  const plannerMemoArtifact: PlannerMemoArtifactV0 = {
    schemaVersion: 0,
    parserVersion: "planner-chapter-spec-v2",
    chapterNumber: chapter,
    memoText: memo,
    memoUtf8Hash: sha256Utf8(memo),
    memoByteLength: new TextEncoder().encode(memo).byteLength,
    candidateHash,
  };

  return {
    frontmatter: {
      chapter,
      goal,
      isGoldenOpening,
      threadRefs,
      wordBudget,
    },
    body,
    rawResponse: memo,
    chapterSpecCandidate: envelope.data.payload,
    plannerMemoArtifact,
  };
}
