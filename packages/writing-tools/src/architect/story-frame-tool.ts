import {
  SYNOPSIS_TARGET_MAX_CHARS,
  SYNOPSIS_TARGET_MIN_CHARS,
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
const SYNOPSIS_FLOOR = 160;
const SYNOPSIS_CEILING = 520;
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
    "同时提交一段面向读者的作品简介，以及故事框架四张卡。简介须解释书名、渲染危机、解释金手指、总结未揭晓的钩子；Story Frame 的 sentinel 排版与转义由系统生成。",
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
    const synopsisText = submission.synopsis.text.trim();
    if (
      synopsisText.length < SYNOPSIS_FLOOR
      || synopsisText.length > SYNOPSIS_CEILING
    ) {
      thin.push({
        path: "synopsis.text",
        expected:
          `${SYNOPSIS_TARGET_MIN_CHARS}-${SYNOPSIS_TARGET_MAX_CHARS} 字的一段自然简介`,
        got: `${synopsisText.length} 字`,
        fix:
          "用一段面向读者的成稿串起书名含义、迫近危机、金手指作用与未揭晓的核心钩子；不要拆成四条说明",
      });
    }
    for (const [field, evidence] of Object.entries(submission.synopsis.coverage)) {
      if (evidence.trim().length < COVERAGE_EVIDENCE_FLOOR) {
        thin.push({
          path: `synopsis.coverage.${field}`,
          expected: "能指出正文如何覆盖该要素的具体证据",
          got: `${evidence.trim().length} 字`,
          fix: "引用或概括简介中的对应表达，不要只填“已覆盖”",
        });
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
          synopsis: synopsisText,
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
