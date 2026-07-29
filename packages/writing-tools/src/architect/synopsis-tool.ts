import {
  SYNOPSIS_TARGET_MAX_CHARS,
  SYNOPSIS_TARGET_MIN_CHARS,
  SynopsisSubmissionSchema,
  type SynopsisSubmission,
} from "@muses/writing-contracts";
import { defineTool, type ToolError } from "../define-tool.js";

const COVERAGE_EVIDENCE_FLOOR = 8;
const MIN_SENTENCES = 4;
const MAX_SENTENCES = 8;

const META_PROSE_PATTERNS: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly label: string;
}> = [
  { pattern: /本书|本文|本作|这部作品/, label: "“本书/本文/本作”式介绍" },
  { pattern: /读者(?:将|会|可以|能够|能)/, label: "替读者说明阅读体验" },
  {
    pattern: /简介|四要素|覆盖|主题|情绪承诺|核心冲突|核心危机|核心钩子|故事框架|Story\s*Frame/i,
    label: "Story Frame / 审稿字段",
  },
  { pattern: /书名(?:来自|源于|意为|意味着|指的是)/, label: "直说“书名意味着什么”" },
  { pattern: /金手指(?:是|为|设定为|能够|可以)?/, label: "用“金手指”标签代替故事内机制" },
  { pattern: /讲述了|故事讲述|聚焦于|围绕.{0,16}展开/, label: "梗概/策划案套话" },
  { pattern: /不是.{0,36}而是/, label: "“不是……而是……”论说句" },
  { pattern: /终局|最终目标|第[一二三四五六七八九十百\d]+卷/, label: "内部大纲或终局信息" },
];

function normalizeSynopsisText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function sentenceCount(text: string): number {
  return text.match(/[。！？?!]/g)?.length ?? 0;
}

function lastSentenceCarriesHook(text: string): boolean {
  const tail = text.slice(-100);
  return /[？?]/.test(tail)
    || /究竟|到底|能否|为何|为什么|谁才|真相|却发现|仍未|仍无人|等待他的/.test(tail);
}

function validateSynopsis(submission: SynopsisSubmission): ToolError[] {
  const errors: ToolError[] = [];
  const text = normalizeSynopsisText(submission.text);

  if (
    text.length < SYNOPSIS_TARGET_MIN_CHARS
    || text.length > SYNOPSIS_TARGET_MAX_CHARS
  ) {
    errors.push({
      path: "text",
      expected: `${SYNOPSIS_TARGET_MIN_CHARS}-${SYNOPSIS_TARGET_MAX_CHARS} 字的一段网文简介`,
      got: `${text.length} 字`,
      fix: "保留主角处境、迫近危机、能力与限制、追读悬念，删掉设定讲解和终局剧透",
    });
  }

  if (/[\r\n]/.test(submission.text.trim())) {
    errors.push({
      path: "text",
      expected: "一段连续的读者文案",
      got: "包含换行或分段",
      fix: "合并为一个自然段，不要拆成四要素清单或 Story Frame 卡片",
    });
  }

  const sentences = sentenceCount(text);
  if (sentences < MIN_SENTENCES || sentences > MAX_SENTENCES) {
    errors.push({
      path: "text",
      expected: `${MIN_SENTENCES}-${MAX_SENTENCES} 个有推进关系的句子`,
      got: `${sentences} 个句末标点`,
      fix: "按“主角异变/困境 → 危机升级 → 能力与代价 → 未解悬念”推进，不写长篇设定说明",
    });
  }

  const metaHits = META_PROSE_PATTERNS
    .filter(({ pattern }) => pattern.test(text))
    .map(({ label }) => label);
  if (metaHits.length > 0) {
    errors.push({
      path: "text",
      expected: "故事内、第三人称、可直接上架的网文简介",
      got: `出现${metaHits.join("、")}`,
      fix: "改成主角正在遭遇什么、能力怎样起作用、失败会失去什么；不要评价作品或复述策划字段",
    });
  }

  if (!lastSentenceCarriesHook(text)) {
    errors.push({
      path: "text",
      expected: "结尾留下一个具体且尚未揭晓的追读悬念",
      got: text.slice(-60),
      fix: "让最后一句落在眼前事件中的未知答案或两难上，不要总结主题、许诺终局或喊口号",
    });
  }

  const seenEvidence = new Map<string, string>();
  for (const [field, rawEvidence] of Object.entries(submission.coverage)) {
    const evidence = normalizeSynopsisText(rawEvidence);
    if (evidence.length < COVERAGE_EVIDENCE_FLOOR) {
      errors.push({
        path: `coverage.${field}`,
        expected: `至少 ${COVERAGE_EVIDENCE_FLOOR} 字的正文原句片段`,
        got: `${evidence.length} 字`,
        fix: "从 text 中逐字复制能证明该要素的连续片段，不要另写解释或只填“已覆盖”",
      });
      continue;
    }
    const duplicateOf = seenEvidence.get(evidence);
    if (duplicateOf) {
      errors.push({
        path: `coverage.${field}`,
        expected: "该要素自己对应的正文原句片段",
        got: `与 coverage.${duplicateOf} 完全相同`,
        fix: "四要素必须分别落在正文中的可见故事事实上，不能用同一句泛化文案重复充数",
      });
      continue;
    }
    seenEvidence.set(evidence, field);
    if (!text.includes(evidence)) {
      errors.push({
        path: `coverage.${field}`,
        expected: "逐字出现在 text 中的连续证据",
        got: evidence,
        fix: "不要概括或改写；直接复制简介正文中的对应原句片段",
      });
    }
  }

  return errors;
}

export const submitSynopsisTool = defineTool({
  name: "submit_synopsis",
  description:
    "提交一段可直接上架的中文网文简介及四项正文原句证据。正文必须是故事文案，不是设定说明、审稿报告或 Story Frame 摘要。",
  params: SynopsisSubmissionSchema,
  handler: (submission) => {
    const normalized: SynopsisSubmission = {
      text: normalizeSynopsisText(submission.text),
      coverage: {
        titleExplanation: normalizeSynopsisText(submission.coverage.titleExplanation),
        crisis: normalizeSynopsisText(submission.coverage.crisis),
        cheatMechanism: normalizeSynopsisText(submission.coverage.cheatMechanism),
        hook: normalizeSynopsisText(submission.coverage.hook),
      },
    };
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
      value: normalized,
      accepted: "synopsis",
    };
  },
});
