import { VolumeMapDocumentV1Schema } from "@muses/writing-contracts";
import { serializeVolumeMapDocument } from "@muses/writing-formats";
import {
  defineTool,
  serializerErrorOutcome,
  type ToolError,
} from "../define-tool.js";

const EXPECTED_IDS = ["V001", "V002", "V003", "V004", "V005"] as const;

export const submitVolumeMapTool = defineTool({
  name: "submit_volume_map",
  description:
    "提交分卷蓝图：恰好 5 卷（id 固定 V001..V005 顺序），每卷恰好 3 条 Key Results，外加恰好 6 条节奏原则。排版由系统生成，你只需要填内容。",
  params: VolumeMapDocumentV1Schema,
  handler: (document) => {
    const errors: ToolError[] = [];

    if (document.volumes.length !== 5) {
      errors.push({
        path: "volumes",
        expected: "恰好 5 卷",
        got: `${document.volumes.length} 卷`,
        fix: document.volumes.length < 5
          ? `补齐到 5 卷（缺 ${5 - document.volumes.length} 卷）`
          : `删到 5 卷（多 ${document.volumes.length - 5} 卷）`,
      });
    }

    document.volumes.forEach((volume, index) => {
      const expectedId = EXPECTED_IDS[index];
      if (expectedId !== undefined && volume.id !== expectedId) {
        errors.push({
          path: `volumes[${index}].id`,
          expected: expectedId,
          got: volume.id,
          fix: `把第 ${index + 1} 卷的 id 改成 ${expectedId}`,
        });
      }
      if (volume.keyResults.length !== 3) {
        errors.push({
          path: `volumes[${index}].keyResults`,
          expected: "恰好 3 条",
          got: `${volume.keyResults.length} 条`,
          fix: `为 ${volume.id} 调整 Key Results 到 3 条`,
        });
      }
      if (/[\r\n]/.test(volume.title)) {
        errors.push({
          path: `volumes[${index}].title`,
          expected: "单行文本",
          got: "包含换行",
          fix: `把 ${volume.id} 的 title 改成单行文本`,
        });
      }
      volume.keyResults.forEach((result, resultIndex) => {
        if (/[\r\n]/.test(result)) {
          errors.push({
            path: `volumes[${index}].keyResults[${resultIndex}]`,
            expected: "单行文本",
            got: "包含换行",
            fix: `把 ${volume.id} 的第 ${resultIndex + 1} 条 Key Result 改成单行文本`,
          });
        }
      });
    });

    if (document.pacingPrinciples.length !== 6) {
      errors.push({
        path: "pacingPrinciples",
        expected: "恰好 6 条",
        got: `${document.pacingPrinciples.length} 条`,
        fix: "把节奏原则调整到 6 条",
      });
    }
    document.pacingPrinciples.forEach((principle, index) => {
      if (/[\r\n]/.test(principle)) {
        errors.push({
          path: `pacingPrinciples[${index}]`,
          expected: "单行文本",
          got: "包含换行",
          fix: `把第 ${index + 1} 条节奏原则改成单行文本`,
        });
      }
    });

    if (errors.length > 0) {
      return { ok: false, errors: errors.slice(0, 5), totalErrors: errors.length };
    }

    try {
      return {
        ok: true,
        value: serializeVolumeMapDocument(document),
        accepted: "volume_map",
        next: "codex_entries",
      };
    } catch (error) {
      return serializerErrorOutcome("volume_map", error);
    }
  },
});
