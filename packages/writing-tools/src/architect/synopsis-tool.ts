import {
  SynopsisCandidateSetSchema,
  SynopsisSubmissionSchema,
  type SynopsisCandidate,
  type SynopsisCandidateSet,
  type SynopsisSubmission,
} from "@muses/writing-contracts";
import { defineTool, type ToolError } from "../define-tool.js";

const COVERAGE_EVIDENCE_FLOOR = 6;

// V2 tool payloads are persisted/read compatibility data. Keep their former
// generation gate and UTF-16/whitespace counting until the contextual V3 tool
// is introduced in Task 3.
const LEGACY_SYNOPSIS_TARGET_MIN_CHARS = 160;
const LEGACY_SYNOPSIS_TARGET_MAX_CHARS = 360;
const LEGACY_SYNOPSIS_HARD_MIN_CHARS = 80;
const LEGACY_SYNOPSIS_HARD_MAX_CHARS = 520;

function countLegacySynopsisCharacters(text: string): number {
  return text.replace(/\s+/g, "").length;
}

const INTERNAL_META_PATTERNS: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly label: string;
}> = [
  {
    pattern: /四要素|覆盖证据|coverage|Story\s*Frame|故事框架|开篇契约|proofCriteria/i,
    label: "内部创作或质检字段",
  },
  {
    pattern: /终局|最终目标|第[一二三四五六七八九十百\d]+卷/,
    label: "内部大纲或远端终局信息",
  },
];

function normalizeEvidence(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Keep deliberate short-line/paragraph rhythm. Web-fiction blurbs are allowed
 * to use a cold-open line, dialogue, or a compact two/three-paragraph layout.
 */
function normalizeSynopsisText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function validateCoverage(
  submission: SynopsisSubmission,
  pathPrefix = "",
): ToolError[] {
  const errors: ToolError[] = [];
  const searchableText = normalizeEvidence(submission.text);
  for (const [field, rawEvidence] of Object.entries(submission.coverage)) {
    const evidence = normalizeEvidence(rawEvidence);
    if (evidence.length < COVERAGE_EVIDENCE_FLOOR) {
      errors.push({
        path: `${pathPrefix}coverage.${field}`,
        expected: `至少 ${COVERAGE_EVIDENCE_FLOOR} 字的正文原句片段`,
        got: `${evidence.length} 字`,
        fix: "从该候选 text 中逐字复制能证明此要素的连续片段",
      });
      continue;
    }
    if (!searchableText.includes(evidence)) {
      errors.push({
        path: `${pathPrefix}coverage.${field}`,
        expected: "逐字出现在该候选 text 中的连续证据",
        got: evidence,
        fix: "不要另写分析或同义改写；直接复制候选正文里的对应片段",
      });
    }
  }
  return errors;
}

function validateSynopsis(
  submission: SynopsisSubmission,
  pathPrefix = "",
): ToolError[] {
  const errors: ToolError[] = [];
  const text = normalizeSynopsisText(submission.text);
  const compactLength = countLegacySynopsisCharacters(text);

  if (
    compactLength < LEGACY_SYNOPSIS_HARD_MIN_CHARS
    || compactLength > LEGACY_SYNOPSIS_HARD_MAX_CHARS
  ) {
    errors.push({
      path: `${pathPrefix}text`,
      expected:
        `${LEGACY_SYNOPSIS_HARD_MIN_CHARS}-${LEGACY_SYNOPSIS_HARD_MAX_CHARS} 字；`
        + `通常以 ${LEGACY_SYNOPSIS_TARGET_MIN_CHARS}-${LEGACY_SYNOPSIS_TARGET_MAX_CHARS} 字为目标`,
      got: `${compactLength} 字`,
      fix: "保留具体处境、危机、能力作用和可追读的未完成动作，删去设定表与远端剧透",
    });
  }

  const metaHits = INTERNAL_META_PATTERNS
    .filter(({ pattern }) => pattern.test(text))
    .map(({ label }) => label);
  if (metaHits.length > 0) {
    errors.push({
      path: `${pathPrefix}text`,
      expected: "可直接上架、只呈现故事内信息的网文简介",
      got: `出现${metaHits.join("、")}`,
      fix: "改写成主角正在面对的具体局面；不要泄露策划字段、卷纲或终局",
    });
  }

  errors.push(...validateCoverage(submission, pathPrefix));
  return errors;
}

function normalizeSubmission<T extends SynopsisSubmission>(submission: T): T {
  return {
    ...submission,
    text: normalizeSynopsisText(submission.text),
    coverage: {
      titleExplanation: normalizeEvidence(submission.coverage.titleExplanation),
      crisis: normalizeEvidence(submission.coverage.crisis),
      cheatMechanism: normalizeEvidence(submission.coverage.cheatMechanism),
      hook: normalizeEvidence(submission.coverage.hook),
    },
  };
}

/**
 * Legacy one-candidate tool retained for old persisted conversations and direct
 * callers. New Synopsis runs use submit_synopsis_candidates below.
 */
export const submitSynopsisTool = defineTool({
  name: "submit_synopsis",
  description:
    "提交一段可直接上架的中文网文简介及四项正文原句证据（兼容旧调用）。",
  params: SynopsisSubmissionSchema,
  handler: (submission) => {
    const errors = validateSynopsis(submission);
    if (errors.length > 0) {
      return {
        ok: false,
        errors: errors.slice(0, 5),
        totalErrors: errors.length,
      };
    }
    return {
      ok: true,
      value: normalizeSubmission(submission),
      accepted: "synopsis",
    };
  },
});

export const submitSynopsisCandidatesTool = defineTool({
  name: "submit_synopsis_candidates",
  description:
    "一次提交 A/B/C 三个事实一致、呈现方式明显不同的上架简介候选；每个候选附四项正文原句证据。",
  params: SynopsisCandidateSetSchema,
  handler: (set) => {
    const errors: ToolError[] = [];
    set.candidates.forEach((candidate, index) => {
      errors.push(...validateSynopsis(candidate, `candidates[${index}].`));
    });
    if (errors.length > 0) {
      return {
        ok: false,
        errors: errors.slice(0, 8),
        totalErrors: errors.length,
      };
    }
    const normalized: SynopsisCandidateSet = {
      schemaVersion: 2,
      candidates: set.candidates.map(
        (candidate) => normalizeSubmission(candidate) as SynopsisCandidate,
      ) as [SynopsisCandidate, SynopsisCandidate, SynopsisCandidate],
    };
    return {
      ok: true,
      value: normalized,
      accepted: "synopsis_candidates",
    };
  },
});
