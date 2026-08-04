import {
  StoryFrameSubmissionSchema,
  isCompleteStoryFrameDocument,
} from "@muses/writing-contracts";
import { encodeStoryFrameDocumentV2 } from "@muses/writing-formats";
import { defineTool, serializerErrorOutcome, type ToolError } from "../define-tool.js";

/**
 * Narrative fields that carry the book's premise. Filling them with a two-word
 * label passes every structural check and starves planner/writer downstream, so
 * the generation pass holds them to a prose-length floor.
 */
const NARRATIVE_FIELD_FLOOR = 20;
const NARRATIVE_FIELD_TARGET = 60;
// Legacy Story Frame payloads retain their former synopsis gate and guidance;
// V3 generation bounds live in the contextual Synopsis tool instead.
const SYNOPSIS_FLOOR = 160;
const SYNOPSIS_CEILING = 520;
const LEGACY_SYNOPSIS_TARGET_MIN_CHARS = 160;
const LEGACY_SYNOPSIS_TARGET_MAX_CHARS = 360;
const COVERAGE_EVIDENCE_FLOOR = 8;
const NARRATIVE_FIELDS: ReadonlyArray<readonly [number, string]> = [
  [0, "theme"],
  [0, "emotionalPromise"],
  [1, "coreConflict"],
  [1, "stakes"],
];

export const submitStoryFrameTool = defineTool({
  name: "submit_story_frame",
  description:
    "提交故事框架四张卡；面向读者的作品简介由独立 Synopsis agent 生成。Story Frame 的 sentinel 排版与转义由系统生成。",
  params: StoryFrameSubmissionSchema,
  handler: (submission) => {
    const document = submission.storyFrameDocument;
    if (!isCompleteStoryFrameDocument(document)) {
      return {
        ok: false,
        errors: [{
          path: "cards",
          expected: "四张卡片齐全且字段非空",
          got: "有卡片或字段缺失",
          fix: "补齐 theme_tone / conflict_stakes / stage_layers / ending_objective 四张卡的全部字段",
        }],
      };
    }
    const thin: ToolError[] = [];
    const synopsisText = submission.synopsis?.text.trim();
    if (submission.synopsis && synopsisText !== undefined) {
      if (
        synopsisText.length < SYNOPSIS_FLOOR
        || synopsisText.length > SYNOPSIS_CEILING
      ) {
        thin.push({
          path: "synopsis.text",
          expected:
            `${LEGACY_SYNOPSIS_TARGET_MIN_CHARS}-${LEGACY_SYNOPSIS_TARGET_MAX_CHARS} 字的一段自然简介`,
          got: `${synopsisText.length} 字`,
          fix:
            "旧协议兼容输入仍须满足简介门禁；新生成不要在 submit_story_frame 中提交 synopsis",
        });
      }
      const seenEvidence = new Map<string, string>();
      for (const [field, rawEvidence] of Object.entries(submission.synopsis.coverage)) {
        const evidence = rawEvidence.trim();
        if (evidence.length < COVERAGE_EVIDENCE_FLOOR) {
          thin.push({
            path: `synopsis.coverage.${field}`,
            expected: "至少 8 字、逐字取自简介正文的连续证据",
            got: `${evidence.length} 字`,
            fix: "从 synopsis.text 中逐字复制能证明该要素的连续片段，不要概括或只填“已覆盖”",
          });
          continue;
        }
        const duplicateOf = seenEvidence.get(evidence);
        if (duplicateOf) {
          thin.push({
            path: `synopsis.coverage.${field}`,
            expected: "该要素自己对应的正文原句片段",
            got: `与 synopsis.coverage.${duplicateOf} 完全相同`,
            fix: "解释书名、核心危机、金手指机制、追读钩子必须分别落到正文中的具体故事事实",
          });
          continue;
        }
        seenEvidence.set(evidence, field);
        if (!synopsisText.includes(evidence)) {
          thin.push({
            path: `synopsis.coverage.${field}`,
            expected: "逐字出现在 synopsis.text 中的连续证据",
            got: evidence,
            fix: "不要另写分析或改写正文；直接复制简介里的对应原句片段",
          });
        }
      }
    }
    for (const [cardIndex, field] of NARRATIVE_FIELDS) {
      const card = document.cards[cardIndex] as unknown as Record<string, unknown>;
      const value = typeof card[field] === "string" ? (card[field] as string) : "";
      if (value.trim().length < NARRATIVE_FIELD_FLOOR) {
        thin.push({
          path: `storyFrameDocument.cards[${cardIndex}].${field}`,
          expected: `不少于 ${NARRATIVE_FIELD_TARGET} 字的展开叙述`,
          got: `${value.trim().length} 字`,
          fix: `${field} 太薄，展开到 ${NARRATIVE_FIELD_TARGET} 字以上：`
            + "按散文标准写清楚它是什么、为什么成立、对主角意味着什么，不要写成标签",
        });
      }
    }
    if (thin.length > 0) {
      return { ok: false, errors: thin.slice(0, 5), totalErrors: thin.length };
    }

    try {
      return {
        ok: true,
        value: {
          ...(synopsisText !== undefined ? { synopsis: synopsisText } : {}),
          storyFrame: encodeStoryFrameDocumentV2(document),
        },
        accepted: "story_frame",
        next: "volume_map",
      };
    } catch (error) {
      return serializerErrorOutcome("story_frame", error);
    }
  },
});
