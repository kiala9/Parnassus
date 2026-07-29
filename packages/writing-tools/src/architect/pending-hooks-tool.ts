import { HookDocumentV1Schema } from "@muses/writing-contracts";
import { serializeHookDocument } from "@muses/writing-formats";
import * as z from "zod";
import {
  defineTool,
  serializerErrorOutcome,
  type ToolError,
} from "../define-tool.js";

/** Build-time depth goal — not the codec minimum (that stays 3). */
const GENERATION_HOOK_TARGET = 8;

export const submitPendingHooksTool = defineTool({
  name: "submit_pending_hooks",
  description:
    "提交待回收伏笔：建书阶段 8-12 条，id 形如 H001 且唯一，初始 startChapter / lastAdvancedChapter 都必须为 0。GFM 表格排版由系统生成。",
  params: z.object({ hooks: z.array(HookDocumentV1Schema) }).strict(),
  handler: ({ hooks }) => {
    const errors: ToolError[] = [];

    if (hooks.length < 3) {
      errors.push({
        path: "hooks",
        expected: "至少 3 条",
        got: `${hooks.length} 条`,
        fix: `再补 ${3 - hooks.length} 条待回收伏笔`,
      });
    }

    const seenIds = new Set<string>();
    hooks.forEach((hook, index) => {
      if (seenIds.has(hook.id)) {
        errors.push({
          path: `hooks[${index}].id`,
          expected: "数组内唯一的 hook id",
          got: hook.id,
          fix: `把第 ${index + 1} 条 hook 的 id 改成尚未使用的 Hxxx`,
        });
      }
      seenIds.add(hook.id);

      if (hook.startChapter !== 0) {
        errors.push({
          path: `hooks[${index}].startChapter`,
          expected: "0",
          got: String(hook.startChapter),
          fix: `把 ${hook.id} 的 startChapter 改成 0`,
        });
      }
      if (hook.lastAdvancedChapter !== 0) {
        errors.push({
          path: `hooks[${index}].lastAdvancedChapter`,
          expected: "0",
          got: String(hook.lastAdvancedChapter),
          fix: `把 ${hook.id} 的 lastAdvancedChapter 改成 0`,
        });
      }
    });

    if (hooks.length >= 3 && hooks.length < GENERATION_HOOK_TARGET) {
      // A floor doubles as a target: told "at least 3", models deliver exactly
      // 3. The codec minimum stays 3 (Workshop edits are not held to it); this
      // is a build-time depth goal, and it ranks after concrete violations.
      errors.push({
        path: "hooks",
        expected: `建书阶段 ${GENERATION_HOOK_TARGET}-12 条`,
        got: `${hooks.length} 条`,
        fix: `伏笔偏少，再补 ${GENERATION_HOOK_TARGET - hooks.length} 条：主线级与支线级都要有，`
          + `并与分卷蓝图的不可逆事件对得上（哪卷埋、哪卷回收）`,
      });
    }

    if (errors.length > 0) {
      return { ok: false, errors: errors.slice(0, 5), totalErrors: errors.length };
    }

    try {
      return {
        ok: true,
        value: serializeHookDocument(hooks),
        accepted: "pending_hooks",
        next: "opening_contract",
      };
    } catch (error) {
      return serializerErrorOutcome("pending_hooks", error);
    }
  },
});
