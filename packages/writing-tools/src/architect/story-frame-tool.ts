import {
  StoryFrameDocumentV2Schema,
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
const NARRATIVE_FIELDS: ReadonlyArray<readonly [number, string]> = [
  [0, "theme"],
  [0, "emotionalPromise"],
  [1, "coreConflict"],
  [1, "stakes"],
];

export const submitStoryFrameTool = defineTool({
  name: "submit_story_frame",
  description:
    "提交故事框架四张卡：theme_tone / conflict_stakes / stage_layers / ending_objective。sentinel 排版与转义由系统生成。",
  params: StoryFrameDocumentV2Schema,
  handler: (document) => {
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
    for (const [cardIndex, field] of NARRATIVE_FIELDS) {
      const card = document.cards[cardIndex] as unknown as Record<string, unknown>;
      const value = typeof card[field] === "string" ? (card[field] as string) : "";
      if (value.trim().length < NARRATIVE_FIELD_FLOOR) {
        thin.push({
          path: `cards[${cardIndex}].${field}`,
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
        value: encodeStoryFrameDocumentV2(document),
        accepted: "story_frame",
        next: "volume_map",
      };
    } catch (error) {
      return serializerErrorOutcome("story_frame", error);
    }
  },
});
