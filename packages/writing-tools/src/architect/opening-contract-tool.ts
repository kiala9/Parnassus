import {
  ArchitectOpeningContractSchema,
  type ArchitectOpeningContract,
} from "@muses/writing-contracts";
import { defineTool, type ToolError } from "../define-tool.js";

const ARCHITECTURE_REF_ROOTS = new Set([
  "story_frame",
  "volume_map",
  "codex_entries",
  "pending_hooks",
]);

/**
 * The opening contract is Architect metadata, not a fifth Workshop document.
 * It is submitted after the four canonical sections so every promise can cite
 * the structural decision that created it.
 */
export const submitOpeningContractTool = defineTool({
  name: "submit_opening_contract",
  description:
    "提交本 Architect revision 独占的开篇契约：由 Architect 决定第 1-N 章范围，并把书名解释、核心危机、金手指机制和追读钩子拆成可审计的兑现节点。不得由 Synopsis 自行发明或改期。",
  params: ArchitectOpeningContractSchema,
  handler: (contract: ArchitectOpeningContract) => {
    const errors: ToolError[] = [];

    contract.promises.forEach((promise, promiseIndex) => {
      promise.architectureRefs.forEach((reference, referenceIndex) => {
        const root = reference.split(/[.[\]]/, 1)[0];
        if (!root || !ARCHITECTURE_REF_ROOTS.has(root)) {
          errors.push({
            path: `promises[${promiseIndex}].architectureRefs[${referenceIndex}]`,
            expected:
              "以 story_frame / volume_map / codex_entries / pending_hooks 开头的结构引用",
            got: reference,
            fix: "引用本 revision 中真正支撑该承诺的字段或条目，不要引用简介措辞",
          });
        }
      });
    });

    if (errors.length > 0) {
      return { ok: false, errors: errors.slice(0, 5), totalErrors: errors.length };
    }

    return {
      ok: true,
      value: contract,
      accepted: "opening_contract",
    };
  },
});
