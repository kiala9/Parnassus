import type { CpfSuppressionMask, RuleWritebackPatch } from "@muses/writing-contracts";
import { genId, nowIso } from "../util/id.js";

export interface ApplyContext {
  pipelineRunning: boolean;
  currentVersion: number;
  currentEntityHash: string;
}

export interface ApplyResult {
  patch: RuleWritebackPatch;
}

export function applyPatch(
  patch: RuleWritebackPatch,
  ctx: ApplyContext,
): ApplyResult {
  if (ctx.pipelineRunning) {
    throw new Error("Cannot apply patch: pipeline running");
  }
  if (patch.baseVersion !== ctx.currentVersion) {
    throw new Error(
      `Cannot apply patch: version mismatch (expected ${patch.baseVersion}, got ${ctx.currentVersion})`,
    );
  }
  if (patch.expectedEntityHash !== ctx.currentEntityHash) {
    throw new Error(
      `Cannot apply patch: entity hash mismatch (expected "${patch.expectedEntityHash}", got "${ctx.currentEntityHash}")`,
    );
  }
  return {
    patch: { ...patch, status: "applied" },
  };
}

export interface RejectResult {
  patch: RuleWritebackPatch;
  masks: CpfSuppressionMask[];
}

export function rejectPatch(
  patch: RuleWritebackPatch,
  masks: ReadonlyArray<CpfSuppressionMask>,
): RejectResult {
  return {
    patch: { ...patch, status: "rejected" },
    masks: masks.map((m) =>
      patch.sourceMaskIds.includes(m.maskId)
        ? { ...m, writebackRejected: true }
        : m,
    ),
  };
}

export function registerPatch(
  patch: RuleWritebackPatch,
  existing: ReadonlyArray<RuleWritebackPatch>,
): RuleWritebackPatch[] {
  return [
    ...existing.map((p) => {
      if (
        p.status === "pending"
        && p.scope === patch.scope
        && p.entityId === patch.entityId
        && p.ruleFamily === patch.ruleFamily
        && p.targetStore === patch.targetStore
      ) {
        return { ...p, status: "superseded" as const };
      }
      return p;
    }),
    patch,
  ];
}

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
