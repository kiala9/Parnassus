import { ArchitectCodexEntriesSchema } from "@muses/writing-contracts";
import * as z from "zod";
import { defineTool, type ToolError } from "../define-tool.js";

export const submitCodexEntriesTool = defineTool({
  name: "submit_codex_entries",
  description:
    "提交角色与世界设定条目。entries 中 id 必须唯一，links[].targetId 必须指向本次 entries 内已有 id。",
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
