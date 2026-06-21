import type {
  RuntimeStateDelta,
  CodexEntry,
  CodexOp,
  Character,
  Hook,
  Secret,
  SecretStatus,
} from "@muses/writing-contracts";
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

function findCodexEntryFor(
  entries: readonly CodexEntry[],
  kind: "character" | "hook" | "secret",
  runtimeId: string,
  prefix: string,
): CodexEntry | undefined {
  return entries.find((e) => e.kind === kind && runtimeIdForEntry(e, prefix) === runtimeId);
}

/**
 * Pure, in-memory replay of CodexStore.applyOps merge semantics - used to
 * compute the projection preview WITHOUT touching the store.
 */
export function previewApplyCodexOps(
  entries: readonly CodexEntry[],
  ops: readonly CodexOp[],
): CodexEntry[] {
  const byId = new Map<string, CodexEntry>(entries.map((e) => [e.id, e]));
  for (const op of ops) {
    if (op.type === "upsert") {
      const id = op.entry.id ?? `codex:${op.entry.kind}:pending`;
      const existing = byId.get(id);
      const merged = {
        ...op.entry,
        id,
        version: existing ? existing.version + 1 : 1,
        aliases: op.entry.aliases ?? [],
        tags: op.entry.tags ?? [],
        links: op.entry.links ?? [],
        legacyKeys: op.entry.legacyKeys ?? existing?.legacyKeys ?? [],
        status: op.entry.status ?? "active",
        source: op.entry.source ?? "manual",
        createdAt: existing?.createdAt ?? "1970-01-01T00:00:00.000Z",
        updatedAt: "1970-01-01T00:00:00.000Z",
      } as CodexEntry;
      byId.set(id, merged);
    } else if (op.type === "patch") {
      const cur = byId.get(op.id);
      if (!cur || cur.kind !== op.patch.kind) continue;
      byId.set(op.id, {
        ...cur,
        ...(op.patch.base ?? {}),
        version: cur.version + 1,
        data: { ...cur.data, ...(op.patch.data ?? {}) },
      } as CodexEntry);
    } else {
      const cur = byId.get(op.id);
      if (!cur) continue;
      byId.set(op.id, { ...cur, status: "archived", version: cur.version + 1 });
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
  return existing ? { type: "archive", id: existing.id } : null;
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
    return {
      type: "patch",
      id: existing.id,
      patch: {
        kind: "character",
        base: { name: c.name, aliases: c.aliases, tags: c.tags },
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
  return {
    type: "upsert",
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
    return { type: "patch", id: existing.id, patch: { kind: "hook", base: { name: existing.name }, data } };
  }
  return {
    type: "upsert",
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
    type: "upsert",
    entry: {
      kind: "hook",
      ...existingEntryInputBase(existing),
      data: { ...existing.data, hookStatus },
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
    return {
      type: "upsert",
      entry: {
        kind: "secret",
        ...existingEntryInputBase(existing),
        data,
      },
    };
  }
  return {
    type: "upsert",
    entry: {
      kind: "secret",
      id: `codex:secret:${s.id}`,
      name: s.text.slice(0, 40) || s.id,
      legacyKeys: [`${SECRET_PREFIX}${s.id}`],
      data,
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
    type: "upsert",
    entry: {
      kind: "secret",
      ...existingEntryInputBase(existing),
      data: { ...existing.data, status: status.status },
    },
  };
}

/**
 * HR1: split a reconciler delta into codex identity/depth ops + a runtimeDelta.
 * `routeDelta` is pure - it reads `store` but never writes it. The runtimeDelta
 * upserts carry full projected records so unchanged `applyDelta` wholesale
 * replace stays correct. Codex ops are emitted only for codex-owned changes.
 */
export function routeDelta(delta: RuntimeStateDelta, store: CodexStore): RoutedDelta {
  const entries = store.list();

  const charUpserts = delta.characterOps?.upsert ?? [];
  const hookUpserts = delta.hookOps?.upsert ?? [];
  const charRemoves = delta.characterOps?.remove ?? [];
  const secretUpserts = delta.secretOps?.upsert ?? [];
  const secretSetStatuses = delta.secretOps?.setStatus ?? [];
  const hookResolves = delta.hookOps?.resolve ?? [];
  const hookDefers = delta.hookOps?.defer ?? [];

  const codexOps: CodexOp[] = [
    ...charUpserts.map((c) => characterCodexOp(c, entries)),
    ...hookUpserts.map((h) => hookCodexOp(h, entries)),
    ...hookResolves.map((runtimeId) => hookSetStatusOp(runtimeId, "resolved", entries)),
    ...hookDefers.map((runtimeId) => hookSetStatusOp(runtimeId, "deferred", entries)),
    ...secretUpserts.map((secret) => secretCodexOp(secret, entries)),
    ...secretSetStatuses.map((status) => secretSetStatusOp(status, entries)),
    ...charRemoves.map((rid) => archiveOpForRemove(rid, entries)),
  ].filter((op): op is CodexOp => op !== null);

  const preview = previewApplyCodexOps(entries, codexOps);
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
