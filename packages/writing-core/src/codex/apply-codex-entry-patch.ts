/**
 * Pure exhaustive Codex entry patch evaluator (P9·CONTRACT REOPEN-2).
 */
import {
  CodexEntrySchema,
  type CodexEntry,
  type CodexEntryPatch,
} from "@muses/writing-contracts";

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return false;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ak = Object.keys(a as object).sort();
  const bk = Object.keys(b as object).sort();
  if (ak.length !== bk.length) return false;
  return ak.every(
    (k, i) =>
      k === bk[i] &&
      deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  );
}

function cloneEntry(entry: CodexEntry): CodexEntry {
  return structuredClone(entry);
}

function pathParts(field: string): string[] {
  return field.split(".").filter(Boolean);
}

function getAt(entry: CodexEntry, field: string): unknown {
  let cur: unknown = entry;
  for (const part of pathParts(field)) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function setAt(entry: CodexEntry, field: string, value: unknown): void {
  const parts = pathParts(field);
  if (parts.length === 0) return;
  let cur: Record<string, unknown> = entry as unknown as Record<string, unknown>;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i]!;
    const next = cur[key];
    if (next === null || typeof next !== "object" || Array.isArray(next)) {
      const created: Record<string, unknown> = {};
      cur[key] = created;
      cur = created;
    } else {
      cur = next as Record<string, unknown>;
    }
  }
  cur[parts[parts.length - 1]!] = value;
}

function unsetAt(entry: CodexEntry, field: string): boolean {
  const parts = pathParts(field);
  if (parts.length === 0) return false;
  let cur: Record<string, unknown> = entry as unknown as Record<string, unknown>;
  for (let i = 0; i < parts.length - 1; i++) {
    const next = cur[parts[i]!];
    if (next === null || typeof next !== "object") return false;
    cur = next as Record<string, unknown>;
  }
  const leaf = parts[parts.length - 1]!;
  if (!(leaf in cur) || cur[leaf] === undefined) return false;
  delete cur[leaf];
  return true;
}

function appendUniqueAt(entry: CodexEntry, field: string, value: unknown): boolean {
  const existing = getAt(entry, field);
  const arr = Array.isArray(existing) ? [...existing] : [];
  if (arr.some((x) => deepEqual(x, value))) return false;
  arr.push(value);
  setAt(entry, field, arr);
  return true;
}

/**
 * Pure per-kind patch application.
 * set-same / unset-absent / append-existing → changed=false (true no-op).
 * Always re-parses full CodexEntrySchema after evaluation.
 */
export function applyCodexEntryPatch(
  entry: CodexEntry,
  patch: CodexEntryPatch,
): { entry: CodexEntry; changed: boolean } {
  if (entry.kind !== patch.kind) {
    throw Object.assign(
      new Error(`kind_mismatch: entry ${entry.kind} vs patch ${patch.kind}`),
      { code: "kind_mismatch" as const },
    );
  }
  const next = cloneEntry(entry);
  let changed = false;
  for (const op of patch.ops) {
    if (op.op === "set") {
      const prev = getAt(next, op.field);
      if (deepEqual(prev, op.value)) continue;
      setAt(next, op.field, op.value);
      changed = true;
    } else if (op.op === "unset") {
      if (unsetAt(next, op.field)) changed = true;
    } else if (op.op === "appendUnique") {
      if (appendUniqueAt(next, op.field, op.value)) changed = true;
    }
  }
  const parsed = CodexEntrySchema.parse(next);
  return { entry: parsed, changed: changed && !deepEqual(entry, parsed) };
}
