import { ArchitectCodexEntriesSchema } from "@muses/writing-contracts";
import * as z from "zod";
import { defineTool, type ToolError } from "../define-tool.js";

/** Build-time coverage goal. Workshop edits are not held to it — this only
 *  guards the generation pass, where "no minimum" reads as "a handful is fine". */
const GENERATION_ENTRY_TARGET = 15;

export const submitCodexEntriesTool = defineTool({
  name: "submit_codex_entries",
  description:
    "提交角色与世界设定条目（建书阶段 22-28 条）。entries 中 id 必须唯一，links[].targetId 必须指向本次 entries 内已有 id。",
  params: z.object({ entries: ArchitectCodexEntriesSchema }).strict(),
  handler: ({ entries }) => {
    const errors: ToolError[] = [];
    const ids = new Set(entries.map((entry) => entry.id));
    const seenIds = new Set<string>();


    entries.forEach((entry, entryIndex) => {
      if (seenIds.has(entry.id)) {
        errors.push({
          path: `entries[${entryIndex}].id`,
          expected: "数组内唯一的 codex id",
          got: entry.id,
          fix: `把第 ${entryIndex + 1} 条 entry 的 id 改成尚未使用的 id`,
        });
      }
      seenIds.add(entry.id);

      entry.links?.forEach((link, linkIndex) => {
        if (!ids.has(link.targetId)) {
          errors.push({
            path: `entries[${entryIndex}].links[${linkIndex}].targetId`,
            expected: "本次 entries 数组内存在的 id",
            got: link.targetId,
            fix: `补一条 id=${link.targetId} 的 entry，或把该 targetId 改成数组内已有 id`,
          });
        }
      });
    });

    if (entries.length < GENERATION_ENTRY_TARGET) {
      errors.push({
        path: "entries",
        expected: "建书阶段 22-28 条",
        got: `${entries.length} 条`,
        fix: "设定过薄，按这个分布补齐：角色 8-12 条（主角/对手/盟友都要有七层深度）、"
          + "world_rule 4-6 条、cheat 1-2 条、glossary 5-8 条、secret 按题材需要",
      });
    }

    if (errors.length > 0) {
      return { ok: false, errors: errors.slice(0, 5), totalErrors: errors.length };
    }

    return {
      ok: true,
      value: entries,
      accepted: "codex_entries",
      next: "pending_hooks",
    };
  },
});
