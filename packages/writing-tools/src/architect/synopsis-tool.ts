import {
  SYNOPSIS_HARD_MAX_CHARS,
  SYNOPSIS_HARD_MIN_CHARS,
  SynopsisCandidateSetV3Schema,
  SynopsisCandidateSetSchema,
  SynopsisSubmissionSchema,
  countSynopsisVisibleCharacters,
  synopsisWorksetBinding,
  type SynopsisCandidate,
  type SynopsisCandidateSet,
  type SynopsisCandidateSetV3,
  type SynopsisCandidateV3,
  type SynopsisCoverageBasis,
  type SynopsisSubmission,
  type SynopsisWorkset,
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

const SYNOPSIS_AI_STYLE_PATTERNS: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly label: string;
}> = [
  {
    pattern: /不是[^。！？\n]{0,48}(?:(?:，|,)?而是|(?:，|,)\s*是)/,
    label: "“不是……而是……”式对照句",
  },
  {
    pattern: /没有[^。！？\n]{0,36}(?:，|,)?只有/,
    label: "“没有……只有……”式口号句",
  },
  {
    pattern: /—/,
    label: "破折号",
  },
  {
    pattern: /核心动机|信息边界|信息落差|核心风险|利益最大化|当前处境/,
    label: "分析报告式术语",
  },
];

const LEGACY_SYNOPSIS_DIRECTION_TITLES = new Set([
  "事件切入",
  "成长路径",
  "反应反差",
  "能力界面",
  "极简高概念",
]);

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

function validateV3Binding(
  set: SynopsisCandidateSetV3,
  workset: SynopsisWorkset,
): ToolError[] {
  const expected = synopsisWorksetBinding(workset);
  const got = set.worksetBinding;
  const errors: ToolError[] = [];
  if (got.compilerVersion !== expected.compilerVersion) {
    errors.push({
      path: "worksetBinding.compilerVersion",
      expected: expected.compilerVersion,
      got: got.compilerVersion,
      fix: "逐字复制本次调用提供的 compilerVersion；不要沿用旧候选 metadata",
    });
  }
  if (got.worksetDigest !== expected.worksetDigest) {
    errors.push({
      path: "worksetBinding.worksetDigest",
      expected: expected.worksetDigest,
      got: got.worksetDigest,
      fix: "逐字复制本次调用提供的 worksetDigest；不要猜测或重算",
    });
  }
  if (JSON.stringify(got.sourceRevisionRefs) !== JSON.stringify(expected.sourceRevisionRefs)) {
    errors.push({
      path: "worksetBinding.sourceRevisionRefs",
      expected: JSON.stringify(expected.sourceRevisionRefs),
      got: JSON.stringify(got.sourceRevisionRefs),
      fix: "按原顺序逐字复制本次 Workset 的 sourceRevisionRefs",
    });
  }
  return errors;
}

function validateV3Candidate(
  candidate: SynopsisCandidateV3,
  index: number,
  workset: SynopsisWorkset,
): ToolError[] {
  const prefix = `candidates[${index}].`;
  const errors: ToolError[] = [];
  const normalizedText = normalizeSynopsisText(candidate.text);
  const directionTitle = candidate.directionTitle?.trim() ?? "";
  if (directionTitle.length === 0) {
    errors.push({
      path: `${prefix}directionTitle`,
      expected: "根据该候选实际润色方向生成的 2-18 字动态标题",
      got: "缺失",
      fix: "概括这一版真实的叙事入口与情绪推进，不得沿用固定模板标题",
    });
  } else if (LEGACY_SYNOPSIS_DIRECTION_TITLES.has(directionTitle)) {
    errors.push({
      path: `${prefix}directionTitle`,
      expected: "针对该候选正文与作者原稿意图生成的独有方向标题",
      got: directionTitle,
      fix: "不要使用事件切入、成长路径、反应反差等旧模板名；概括本版真实编辑动作",
    });
  }
  const visibleLength = countSynopsisVisibleCharacters(candidate.text);
  if (visibleLength < SYNOPSIS_HARD_MIN_CHARS || visibleLength > SYNOPSIS_HARD_MAX_CHARS) {
    errors.push({
      path: `${prefix}text`,
      expected: `${SYNOPSIS_HARD_MIN_CHARS}-${SYNOPSIS_HARD_MAX_CHARS} 个可见字符`,
      got: `${visibleLength} 个可见字符`,
      fix: "保留具体处境、危机、能力作用和可追读动作，并删除远端剧透",
    });
  }
  const metaHits = INTERNAL_META_PATTERNS
    .filter(({ pattern }) => pattern.test(candidate.text))
    .map(({ label }) => label);
  if (metaHits.length > 0) {
    errors.push({
      path: `${prefix}text`,
      expected: "可直接上架、只呈现故事内信息的网文简介",
      got: `出现${metaHits.join("、")}`,
      fix: "改写成主角正在面对的具体局面；不要泄露策划字段、卷纲或终局",
    });
  }
  const styleHits = SYNOPSIS_AI_STYLE_PATTERNS.flatMap(({ pattern, label }) => {
    const match = normalizedText.match(pattern);
    return match?.[0] ? [{ label, excerpt: match[0] }] : [];
  });
  if (styleHits.length > 0) {
    errors.push({
      path: `${prefix}text`,
      expected: "不含可判定 AI 套路句、破折号或分析报告术语的自然中文简介",
      got: styleHits
        .map(({ label, excerpt }) => `${label}：“${excerpt}”`)
        .join("；"),
      fix: "重写命中句，用具体动作、处境、选择或代价承载信息；不要只替换连接词",
    });
  }

  const itemByRef = new Map(workset.items.map((item) => [item.ref, item] as const));
  const coverageRefSet = new Set<string>();
  for (const [basis, coverage] of Object.entries(candidate.coverage) as Array<
    [SynopsisCoverageBasis, SynopsisCandidateV3["coverage"][SynopsisCoverageBasis]]
  >) {
    if (!normalizedText.includes(coverage.quote)) {
      errors.push({
        path: `${prefix}coverage.${basis}.quote`,
        expected: "逐字出现在规范化后候选 text 中的连续原句",
        got: coverage.quote,
        fix: "从该候选最终 text 中逐字复制连续片段，不要改写或引用来源正文",
      });
    }
    for (let refIndex = 0; refIndex < coverage.itemRefs.length; refIndex += 1) {
      const ref = coverage.itemRefs[refIndex]!;
      coverageRefSet.add(ref);
      const item = itemByRef.get(ref);
      if (!item) {
        errors.push({
          path: `${prefix}coverage.${basis}.itemRefs[${refIndex}]`,
          expected: "本次冻结 Workset 中存在的 item ref",
          got: ref,
          fix: "只从本次 Workset items 复制 ref；不得自行创建或沿用旧 ref",
        });
        continue;
      }
      if (item.visibility !== "public") {
        errors.push({
          path: `${prefix}coverage.${basis}.itemRefs[${refIndex}]`,
          expected: "visibility=public 的 Workset item ref",
          got: `${ref} (${item.visibility})`,
          fix: "改用本次 Workset 中公开且支持该要素的 item",
        });
        continue;
      }
      if (!item.coverageBases.includes(basis)) {
        errors.push({
          path: `${prefix}coverage.${basis}.itemRefs[${refIndex}]`,
          expected: `coverageBases 包含 ${basis} 的公开 item ref`,
          got: `${ref} supports [${item.coverageBases.join(", ")}]`,
          fix: "选择明确映射到该 coverage 要素的 Workset item",
        });
      }
    }
  }

  for (let focusIndex = 0; focusIndex < candidate.focusOrder.length; focusIndex += 1) {
    const ref = candidate.focusOrder[focusIndex]!;
    const item = itemByRef.get(ref);
    if (!item) {
      errors.push({
        path: `${prefix}focusOrder[${focusIndex}]`,
        expected: "本次冻结 Workset 中存在的 item ref",
        got: ref,
        fix: "只使用本次 Workset items 中的 ref",
      });
    } else if (item.visibility !== "public") {
      errors.push({
        path: `${prefix}focusOrder[${focusIndex}]`,
        expected: "visibility=public 的 Workset item ref",
        got: `${ref} (${item.visibility})`,
        fix: "从 focusOrder 移除私有来源",
      });
    } else if (!coverageRefSet.has(ref)) {
      errors.push({
        path: `${prefix}focusOrder[${focusIndex}]`,
        expected: "同时被该候选 coverage 支持的公开 item ref",
        got: ref,
        fix: "focusOrder 只能重排该候选已引用的合法 coverage refs",
      });
    }
  }
  return errors;
}

function normalizeV3Candidate(candidate: SynopsisCandidateV3): SynopsisCandidateV3 {
  return {
    ...candidate,
    ...(candidate.directionTitle !== undefined
      ? { directionTitle: candidate.directionTitle.trim() }
      : {}),
    text: normalizeSynopsisText(candidate.text),
    focusOrder: [...candidate.focusOrder],
    coverage: {
      titleExplanation: {
        quote: candidate.coverage.titleExplanation.quote,
        itemRefs: [...candidate.coverage.titleExplanation.itemRefs],
      },
      crisis: {
        quote: candidate.coverage.crisis.quote,
        itemRefs: [...candidate.coverage.crisis.itemRefs],
      },
      cheatMechanism: {
        quote: candidate.coverage.cheatMechanism.quote,
        itemRefs: [...candidate.coverage.cheatMechanism.itemRefs],
      },
      hook: {
        quote: candidate.coverage.hook.quote,
        itemRefs: [...candidate.coverage.hook.itemRefs],
      },
    },
  };
}

/**
 * Context-bound V3 validator. The host supplies the exact immutable Workset;
 * the model can only bind to and cite those refs. The legacy V2 export above is
 * intentionally unchanged until the separate prompt/agent migration.
 */
export function createSubmitSynopsisCandidatesV3Tool(workset: SynopsisWorkset) {
  return defineTool({
    name: "submit_synopsis_candidates",
    description:
      "提交绑定到本次冻结 Workset 的 A/B/C 三个简介候选、动态方向标题及逐字 coverage 证据。",
    params: SynopsisCandidateSetV3Schema,
    handler: (set) => {
      const errors = [
        ...validateV3Binding(set, workset),
        ...set.candidates.flatMap((candidate, index) =>
          validateV3Candidate(candidate, index, workset)
        ),
      ];
      if (errors.length > 0) {
        return {
          ok: false as const,
          errors: errors.slice(0, 12),
          totalErrors: errors.length,
        };
      }
      const normalized: SynopsisCandidateSetV3 = {
        schemaVersion: 3,
        worksetBinding: synopsisWorksetBinding(workset),
        candidates: set.candidates.map(normalizeV3Candidate) as [
          SynopsisCandidateV3,
          SynopsisCandidateV3,
          SynopsisCandidateV3,
        ],
      };
      return {
        ok: true as const,
        value: normalized,
        accepted: "synopsis_candidates_v3",
      };
    },
  });
}
