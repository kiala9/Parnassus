/** Project the canonical pending-hooks document into RuntimeState Hook rows. */

import { HookSchema, type Hook } from "@muses/writing-contracts";
import { FormatParseError, repairHookDocument } from "@muses/writing-formats";

export function parsePendingHooksTable(markdown: string): Hook[] {
  const result = repairHookDocument(markdown);
  if (result.status === "valid" || result.status === "repaired") {
    return result.document.map((hook) => HookSchema.parse(hook));
  }
  throw new FormatParseError(result.status, result.diagnostics);
}
