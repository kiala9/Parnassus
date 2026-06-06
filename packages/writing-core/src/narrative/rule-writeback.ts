import type { CpfSuppressionMask, RuleWritebackPatch } from "@muses/writing-contracts";
import { genId, nowIso } from "../util/id.js";

export interface ApplyContext {
  pipelineRunning: boolean;
  currentVersion: number;
  currentEntityHash: string;
  currentMasks?: ReadonlyArray<{ maskId: string; status: string }>;
}

export interface ApplyResult {
  patch: RuleWritebackPatch;
}

export function applyPatch(
  patch: RuleWritebackPatch,
  ctx: ApplyContext,
): ApplyResult {
  if (patch.status !== "pending") {
    throw new Error(`Cannot apply patch: status is "${patch.status}", must be "pending"`);
  }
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
  if (patch.sourceMaskIds.length > 0 && !ctx.currentMasks) {
    throw new Error("Cannot apply patch: source masks must be provided");
  }
  if (ctx.currentMasks) {
    const activeSources = patch.sourceMaskIds.every((id) =>
      ctx.currentMasks!.some((m) => m.maskId === id && m.status === "active"),
    );
    if (!activeSources) {
      throw new Error("Cannot apply patch: source mask is no longer active");
    }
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
  const supersededIds: string[] = [];
  const updated = existing.map((p) => {
    if (shouldSupersedePatch(p, patch)) {
      supersededIds.push(p.id);
      return { ...p, status: "superseded" as const };
    }
    return p;
  });
  const nextPatch =
    supersededIds.length > 0
      ? {
        ...patch,
        supersedesPatchIds: [
          ...(patch.supersedesPatchIds ?? []),
          ...supersededIds,
        ],
      }
      : patch;
  return [...updated, nextPatch];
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

function shouldSupersedePatch(
  existing: RuleWritebackPatch,
  next: RuleWritebackPatch,
): boolean {
  return existing.status === "pending"
    && existing.scope === next.scope
    && existing.entityId === next.entityId
    && existing.ruleFamily === next.ruleFamily
    && existing.targetStore === next.targetStore
    && patchChapterScopesOverlap(existing, next);
}

function patchChapterScopesOverlap(
  left: RuleWritebackPatch,
  right: RuleWritebackPatch,
): boolean {
  const leftScope = chapterScopeFromPatch(left);
  const rightScope = chapterScopeFromPatch(right);
  if (!leftScope || !rightScope) {
    return true;
  }
  return leftScope.fromChapter <= rightScope.toChapter
    && rightScope.fromChapter <= leftScope.toChapter;
}

function chapterScopeFromPatch(
  patch: RuleWritebackPatch,
): { fromChapter: number; toChapter: number } | undefined {
  for (const op of patch.operations) {
    if (!isRecord(op)) continue;
    const scope = op["scope"];
    if (!isRecord(scope)) continue;
    const fromChapter = scope["fromChapter"];
    const toChapter = scope["toChapter"];
    if (typeof fromChapter === "number" && typeof toChapter === "number") {
      return { fromChapter, toChapter };
    }
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
