import type { CpfSuppressionMask, RuleWritebackPatch } from "@muses/writing-contracts";
import { genId, nowIso } from "../util/id.js";

export function generateWritebackPatch(
  mask: CpfSuppressionMask,
  entityState: { entityVersion: number; entityHash: string },
): RuleWritebackPatch {
  const fp = mask.issueFingerprint;
  return {
    id: genId("rwp"),
    targetStore: "book-rules",
    scope: "book",
    entityId: fp.subject,
    ruleFamily: fp.predicateFamily,
    baseVersion: entityState.entityVersion,
    expectedEntityHash: entityState.entityHash,
    operations: [
      {
        op: "add-suppression",
        kind: fp.kind,
        subject: fp.subject,
        predicateFamily: fp.predicateFamily,
        scope: fp.scope,
      },
    ],
    sourceMaskIds: [mask.maskId],
    rationale: `CA-settled ${fp.kind} for "${fp.subject}" in ${fp.predicateFamily} (chapters ${fp.scope.fromChapter}-${fp.scope.toChapter})`,
    status: "pending",
    createdAt: nowIso(),
  };
}
