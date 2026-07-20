import type {
  RuntimeStateDelta,
  CodexEntry,
  CodexEntryInput,
  CodexEntryPatch,
  CodexOp,
  Character,
  Hook,
  Secret,
  SecretStatus,
} from "@muses/writing-contracts";
import { CodexEntrySchema } from "@muses/writing-contracts";
import { applyCodexEntryPatch } from "./apply-codex-entry-patch.js";
import { CodexStore } from "./fs-codex-store.js";
import {
  projectCodexToRuntimeState,
  runtimeIdForEntry,
  CHARACTER_LEGACY_PREFIX,
  HOOK_LEGACY_PREFIX,
  SECRET_LEGACY_PREFIX,
} from "./project.js";

export interface RoutedDelta {
  codexOps: CodexOp[];
  runtimeDelta: RuntimeStateDelta;
}

const CHAR_PREFIX = CHARACTER_LEGACY_PREFIX;
const HOOK_PREFIX = HOOK_LEGACY_PREFIX;
const SECRET_PREFIX = SECRET_LEGACY_PREFIX;

/** Stable timestamps for pure preview (content/version compared without them). */
const PREVIEW_TS = "1970-01-01T00:00:00.000Z";

function findCodexEntryFor(
  entries: readonly CodexEntry[],
  kind: "character" | "hook" | "secret",
  runtimeId: string,
  prefix: string,
): CodexEntry | undefined {
  return entries.find((e) => e.kind === kind && runtimeIdForEntry(e, prefix) === runtimeId);
}

/**
 * Pure, in-memory replay of CodexStore.applyOps OCC/create semantics.
 * Uses the same pure applyCodexEntryPatch evaluator as the Store.
 * Fail-closed on version mismatch, existing-id create, missing id.
 * Content + version match Store (timestamps excluded by callers).
 */
export function previewApplyCodexOps(
  entries: readonly CodexEntry[],
  ops: readonly CodexOp[],
): CodexEntry[] {
  const byId = new Map<string, CodexEntry>(entries.map((e) => [e.id, e]));
  for (const op of ops) {
    if (op.type === "upsert") {
      if (op.expectedVersion !== null) {
        throw Object.assign(
          new Error("upsert requires expectedVersion null (create-only)"),
          { code: "schema" as const },
        );
      }
      const id = op.entry.id ?? `codex:${op.entry.kind}:pending`;
      if (byId.has(id)) {
        throw Object.assign(new Error(`upsert is create-only; id ${id} exists`), {
          code: "version_mismatch" as const,
        });
      }
      const created = CodexEntrySchema.parse({
        ...(op.entry as CodexEntryInput),
        id,
        version: 1,
        aliases: op.entry.aliases ?? [],
        tags: op.entry.tags ?? [],
        links: op.entry.links ?? [],
        legacyKeys: op.entry.legacyKeys ?? [],
        status: op.entry.status ?? "active",
        source: op.entry.source ?? "manual",
        createdAt: PREVIEW_TS,
        updatedAt: PREVIEW_TS,
      });
      byId.set(id, created);
    } else if (op.type === "patch") {
      const cur = byId.get(op.id);
      if (!cur) {
        throw Object.assign(new Error(`missing id: ${op.id}`), { code: "missing_id" as const });
      }
      if (cur.version !== op.expectedVersion) {
        throw Object.assign(
          new Error(
            `version_mismatch: ${op.id} expected ${op.expectedVersion} actual ${cur.version}`,
          ),
          { code: "version_mismatch" as const },
        );
      }
      const { entry: patched, changed } = applyCodexEntryPatch(
        cur,
        op.patch as CodexEntryPatch,
      );
      if (!changed) {
        // true semantic no-op — keep version
        continue;
      }
      byId.set(
        op.id,
        CodexEntrySchema.parse({
          ...patched,
          version: cur.version + 1,
          createdAt: cur.createdAt,
          updatedAt: PREVIEW_TS,
        }),
      );
    } else {
      // archive
      const cur = byId.get(op.id);
      if (!cur) {
        throw Object.assign(new Error(`missing id: ${op.id}`), { code: "missing_id" as const });
      }
      if (cur.version !== op.expectedVersion) {
        throw Object.assign(
          new Error(
            `version_mismatch: ${op.id} expected ${op.expectedVersion} actual ${cur.version}`,
          ),
          { code: "version_mismatch" as const },
        );
      }
      if (cur.status === "archived") continue;
      byId.set(
        op.id,
        CodexEntrySchema.parse({
          ...cur,
          status: "archived",
          version: cur.version + 1,
          updatedAt: PREVIEW_TS,
        }),
      );
    }
  }
  return [...byId.values()];
}

function sameStrings(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function existingEntryInputBase(existing: CodexEntry) {
  return {
    id: existing.id,
    name: existing.name,
    aliases: existing.aliases,
    tags: existing.tags,
    status: existing.status,
    revealChapter: existing.revealChapter,
    visibilityRange: existing.visibilityRange,
    description: existing.description,
    notes: existing.notes,
    links: existing.links,
    source: existing.source,
    sourceChapter: existing.sourceChapter,
    legacyKeys: existing.legacyKeys,
  };
}

function archiveOpForRemove(runtimeId: string, entries: readonly CodexEntry[]): CodexOp | null {
  const existing = findCodexEntryFor(entries, "character", runtimeId, CHAR_PREFIX);
  return existing
    ? { type: "archive" as const, id: existing.id, expectedVersion: existing.version }
    : null;
}

function characterCodexOp(c: Character, entries: readonly CodexEntry[]): CodexOp | null {
  const existing = findCodexEntryFor(entries, "character", c.id, CHAR_PREFIX);
  if (existing && existing.kind === "character") {
    const unchanged =
      c.name === existing.name &&
      c.role === existing.data.role &&
      (c.contrastDetail ?? "") === (existing.data.contrastDetail ?? "") &&
      (c.currentLocation ?? "") === (existing.data.currentLocation ?? "") &&
      (c.currentState ?? "") === (existing.data.currentState ?? "") &&
      sameStrings(c.knownInfo, existing.data.knownInfo ?? []) &&
      sameStrings(c.unknownInfo, existing.data.unknownInfo ?? []) &&
      sameStrings(c.aliases, existing.aliases) &&
      sameStrings(c.tags, existing.tags);
    if (unchanged) return null;
    type CharOp =
      | { op: "set"; field: "name"; value: string }
      | { op: "set"; field: "aliases"; value: string[] }
      | { op: "set"; field: "tags"; value: string[] }
      | { op: "set"; field: "data.role"; value: typeof c.role }
      | { op: "set"; field: "data.contrastDetail"; value: string }
      | { op: "set"; field: "data.currentLocation"; value: string }
      | { op: "set"; field: "data.currentState"; value: string }
      | { op: "set"; field: "data.knownInfo"; value: string[] }
      | { op: "set"; field: "data.unknownInfo"; value: string[] }
      | { op: "unset"; field: "data.contrastDetail" }
      | { op: "unset"; field: "data.currentLocation" }
      | { op: "unset"; field: "data.currentState" };
    const ops: CharOp[] = [
      { op: "set", field: "name", value: c.name },
      { op: "set", field: "aliases", value: c.aliases ?? [] },
      { op: "set", field: "tags", value: c.tags ?? [] },
      { op: "set", field: "data.role", value: c.role },
      { op: "set", field: "data.knownInfo", value: c.knownInfo ?? [] },
      { op: "set", field: "data.unknownInfo", value: c.unknownInfo ?? [] },
    ];
    // Optional fields: set when present, unset when cleared (new undefined, old set).
    if (c.contrastDetail !== undefined) {
      ops.push({ op: "set", field: "data.contrastDetail", value: c.contrastDetail });
    } else if (existing.data.contrastDetail !== undefined) {
      ops.push({ op: "unset", field: "data.contrastDetail" });
    }
    if (c.currentLocation !== undefined) {
      ops.push({ op: "set", field: "data.currentLocation", value: c.currentLocation });
    } else if (existing.data.currentLocation !== undefined) {
      ops.push({ op: "unset", field: "data.currentLocation" });
    }
    if (c.currentState !== undefined) {
      ops.push({ op: "set", field: "data.currentState", value: c.currentState });
    } else if (existing.data.currentState !== undefined) {
      ops.push({ op: "unset", field: "data.currentState" });
    }
    return {
      type: "patch",
      id: existing.id,
      expectedVersion: existing.version,
      patch: { kind: "character", ops: ops as never },
    };
  }
  return {
    type: "upsert",
    expectedVersion: null,
    entry: {
      kind: "character",
      id: `codex:character:${c.id}`,
      name: c.name,
      aliases: c.aliases,
      tags: c.tags,
      legacyKeys: [`${CHAR_PREFIX}${c.id}`],
      data: {
        role: c.role,
        contrastDetail: c.contrastDetail,
        currentLocation: c.currentLocation,
        currentState: c.currentState,
        knownInfo: c.knownInfo,
        unknownInfo: c.unknownInfo,
      },
    },
  };
}

function hookCodexOp(h: Hook, entries: readonly CodexEntry[]): CodexOp | null {
  const existing = findCodexEntryFor(entries, "hook", h.id, HOOK_PREFIX);
  const data = {
    description: h.description,
    type: h.type,
    startChapter: h.startChapter,
    expectedPayoff: h.expectedPayoff,
    payoffTiming: h.payoffTiming,
    promoted: h.promoted,
    coreHook: h.coreHook,
    dependsOn: h.dependsOn,
    hookStatus: h.status,
    lastAdvancedChapter: h.lastAdvancedChapter,
    notes: h.notes,
  };
  if (existing && existing.kind === "hook") {
    const d = existing.data;
    const unchanged =
      h.description === d.description &&
      h.type === d.type &&
      h.startChapter === d.startChapter &&
      (h.expectedPayoff ?? "") === (d.expectedPayoff ?? "") &&
      h.payoffTiming === (d.payoffTiming ?? "near-term") &&
      h.promoted === (d.promoted ?? false) &&
      h.coreHook === (d.coreHook ?? false) &&
      sameStrings(h.dependsOn, d.dependsOn ?? []) &&
      h.status === (d.hookStatus ?? "planted") &&
      h.lastAdvancedChapter === (d.lastAdvancedChapter ?? h.startChapter) &&
      (h.notes ?? "") === (d.notes ?? "");
    if (unchanged) return null;
    type HookOp =
      | { op: "set"; field: "name"; value: string }
      | { op: "set"; field: "data.description"; value: string }
      | { op: "set"; field: "data.type"; value: string }
      | { op: "set"; field: "data.startChapter"; value: number }
      | { op: "set"; field: "data.expectedPayoff"; value: string }
      | { op: "set"; field: "data.payoffTiming"; value: NonNullable<Hook["payoffTiming"]> }
      | { op: "set"; field: "data.promoted"; value: boolean }
      | { op: "set"; field: "data.coreHook"; value: boolean }
      | { op: "set"; field: "data.dependsOn"; value: string[] }
      | { op: "set"; field: "data.hookStatus"; value: Hook["status"] }
      | { op: "set"; field: "data.lastAdvancedChapter"; value: number }
      | { op: "set"; field: "data.notes"; value: string }
      | { op: "unset"; field: "data.expectedPayoff" }
      | { op: "unset"; field: "data.payoffTiming" }
      | { op: "unset"; field: "data.promoted" }
      | { op: "unset"; field: "data.coreHook" }
      | { op: "unset"; field: "data.dependsOn" }
      | { op: "unset"; field: "data.lastAdvancedChapter" }
      | { op: "unset"; field: "data.notes" }
      | { op: "unset"; field: "data.hookStatus" };
    const ops: HookOp[] = [
      { op: "set", field: "name", value: existing.name },
      { op: "set", field: "data.description", value: data.description },
      { op: "set", field: "data.type", value: data.type },
      { op: "set", field: "data.startChapter", value: data.startChapter },
    ];
    const optionalHook = [
      ["expectedPayoff", data.expectedPayoff, d.expectedPayoff],
      ["payoffTiming", data.payoffTiming, d.payoffTiming],
      ["promoted", data.promoted, d.promoted],
      ["coreHook", data.coreHook, d.coreHook],
      ["dependsOn", data.dependsOn, d.dependsOn],
      ["hookStatus", data.hookStatus, d.hookStatus],
      ["lastAdvancedChapter", data.lastAdvancedChapter, d.lastAdvancedChapter],
      ["notes", data.notes, d.notes],
    ] as const;
    for (const [field, next, prev] of optionalHook) {
      if (next !== undefined) {
        ops.push({
          op: "set",
          field: `data.${field}` as HookOp extends { field: infer F } ? F : never,
          value: next as never,
        } as HookOp);
      } else if (prev !== undefined) {
        ops.push({ op: "unset", field: `data.${field}` } as HookOp);
      }
    }
    return {
      type: "patch",
      id: existing.id,
      expectedVersion: existing.version,
      patch: { kind: "hook", ops: ops as never },
    };
  }
  return {
    type: "upsert",
    expectedVersion: null,
    entry: {
      kind: "hook",
      id: `codex:hook:${h.id}`,
      name: h.description.slice(0, 40) || h.id,
      legacyKeys: [`${HOOK_PREFIX}${h.id}`],
      data,
    },
  };
}


function hookSetStatusOp(
  runtimeId: string,
  hookStatus: Hook["status"],
  entries: readonly CodexEntry[],
): CodexOp | null {
  const existing = findCodexEntryFor(entries, "hook", runtimeId, HOOK_PREFIX);
  if (!existing || existing.kind !== "hook") return null;
  if ((existing.data.hookStatus ?? "planted") === hookStatus) return null;
  return {
    type: "patch",
    id: existing.id,
    expectedVersion: existing.version,
    patch: {
      kind: "hook",
      ops: [{ op: "set", field: "data.hookStatus", value: hookStatus }],
    },
  };
}

function secretCodexOp(s: Secret, entries: readonly CodexEntry[]): CodexOp | null {
  const existing = findCodexEntryFor(entries, "secret", s.id, SECRET_PREFIX);
  const data = {
    text: s.text,
    secretKind: s.kind ?? "other",
    status: s.status,
    revealChapter: s.revealChapter,
    clues: s.clues,
  };
  if (existing && existing.kind === "secret") {
    const d = existing.data;
    const unchanged =
      s.text === d.text &&
      (s.kind ?? "other") === d.secretKind &&
      s.status === d.status &&
      s.revealChapter === d.revealChapter &&
      sameJson(s.clues, d.clues);
    if (unchanged) return null;
    type SecretOp =
      | { op: "set"; field: "data.text"; value: string }
      | { op: "set"; field: "data.secretKind"; value: string }
      | { op: "set"; field: "data.status"; value: Secret["status"] }
      | { op: "set"; field: "data.revealChapter"; value: number }
      | { op: "set"; field: "data.clues"; value: Secret["clues"] }
      | { op: "unset"; field: "data.revealChapter" };
    const ops: SecretOp[] = [
      { op: "set", field: "data.text", value: data.text },
      { op: "set", field: "data.secretKind", value: data.secretKind },
      { op: "set", field: "data.status", value: data.status },
      { op: "set", field: "data.clues", value: data.clues },
    ];
    // Never set revealChapter to undefined (patch schema rejects); clear via unset.
    if (data.revealChapter !== undefined) {
      ops.push({ op: "set", field: "data.revealChapter", value: data.revealChapter });
    } else if (d.revealChapter !== undefined) {
      ops.push({ op: "unset", field: "data.revealChapter" });
    }
    return {
      type: "patch",
      id: existing.id,
      expectedVersion: existing.version,
      patch: { kind: "secret", ops: ops as never },
    };
  }
  return {
    type: "upsert",
    expectedVersion: null,
    entry: {
      kind: "secret",
      id: `codex:secret:${s.id}`,
      name: s.text.slice(0, 40) || s.id,
      legacyKeys: [`${SECRET_PREFIX}${s.id}`],
      data: {
        text: data.text,
        secretKind: data.secretKind,
        status: data.status,
        clues: data.clues,
        authorApproved: false,
        ...(data.revealChapter !== undefined ? { revealChapter: data.revealChapter } : {}),
      },
    },
  };
}

function secretSetStatusOp(
  status: { id: string; status: SecretStatus },
  entries: readonly CodexEntry[],
): CodexOp | null {
  const existing = findCodexEntryFor(entries, "secret", status.id, SECRET_PREFIX);
  if (!existing || existing.kind !== "secret") {
    throw new Error(`routeDelta: secret ${status.id} not found for setStatus`);
  }
  if (existing.data.status === status.status) return null;
  return {
    type: "patch",
    id: existing.id,
    expectedVersion: existing.version,
    patch: {
      kind: "secret",
      ops: [{ op: "set", field: "data.status", value: status.status }],
    },
  };
}

/**
 * Pure HR1 router over a caller-owned canonical Codex snapshot.
 *
 * The explicit entry boundary lets manifest transactions route a delta against
 * a planned post-checkpoint state without mutating the live CodexStore first.
 *
 * Ops are planned in **applyDelta order** against a working entry set so the
 * same entity's upsert+resolve/remove/setStatus chain uses incremented
 * expectedVersion (never all keyed off the original snapshot).
 */
export function routeDeltaFromEntries(
  delta: RuntimeStateDelta,
  entries: readonly CodexEntry[],
): RoutedDelta {
  const charUpserts = delta.characterOps?.upsert ?? [];
  const hookUpserts = delta.hookOps?.upsert ?? [];
  const charRemoves = delta.characterOps?.remove ?? [];
  const secretUpserts = delta.secretOps?.upsert ?? [];
  const secretSetStatuses = delta.secretOps?.setStatus ?? [];
  const hookResolves = delta.hookOps?.resolve ?? [];
  const hookDefers = delta.hookOps?.defer ?? [];

  // Match applyDelta: character upsert→remove, then hook upsert→resolve→defer,
  // then secret upsert→setStatus. Each non-null op advances the working set.
  let working: CodexEntry[] = entries.map((e) => structuredClone(e));
  const codexOps: CodexOp[] = [];
  const pushOp = (op: CodexOp | null): void => {
    if (op === null) return;
    codexOps.push(op);
    working = previewApplyCodexOps(working, [op]);
  };

  for (const c of charUpserts) pushOp(characterCodexOp(c, working));
  for (const rid of charRemoves) pushOp(archiveOpForRemove(rid, working));
  for (const h of hookUpserts) pushOp(hookCodexOp(h, working));
  for (const runtimeId of hookResolves) {
    pushOp(hookSetStatusOp(runtimeId, "resolved", working));
  }
  for (const runtimeId of hookDefers) {
    pushOp(hookSetStatusOp(runtimeId, "deferred", working));
  }
  for (const secret of secretUpserts) pushOp(secretCodexOp(secret, working));
  for (const status of secretSetStatuses) pushOp(secretSetStatusOp(status, working));

  const preview = working;
  const projected = projectCodexToRuntimeState(preview, {
    characters: charUpserts,
    hooks: hookUpserts,
    secrets: secretUpserts,
    cheatProgress: [],
  });

  const changedCharIds = new Set(charUpserts.map((c) => c.id));
  const changedHookIds = new Set(hookUpserts.map((h) => h.id));

  const runtimeDelta: RuntimeStateDelta = {
    ...delta,
    characterOps: delta.characterOps
      ? {
          upsert: projected.characters.filter((c) => changedCharIds.has(c.id)),
          remove: delta.characterOps.remove,
        }
      : undefined,
    hookOps: delta.hookOps
      ? {
          upsert: projected.hooks.filter((h) => changedHookIds.has(h.id)),
          mention: delta.hookOps.mention,
          resolve: delta.hookOps.resolve,
          defer: delta.hookOps.defer,
        }
      : undefined,
  };

  return { codexOps, runtimeDelta };
}

/**
 * Compatibility wrapper for callers that already own a CodexStore. It reads a
 * snapshot once and delegates to the pure entry-based router; it never writes.
 */
export function routeDelta(delta: RuntimeStateDelta, store: CodexStore): RoutedDelta {
  return routeDeltaFromEntries(delta, store.list());
}
