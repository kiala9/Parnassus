import {
  StoryFrameDocumentV2Schema,
  isCompleteStoryFrameDocument,
} from "@muses/writing-contracts";
import { encodeStoryFrameDocumentV2 } from "@muses/writing-formats";
import { defineTool, serializerErrorOutcome } from "../define-tool.js";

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
