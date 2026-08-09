import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  CodexEntrySchema,
  CodexMutationIntentSchema,
  CodexOpSchema,
  type CodexBatchError,
  type CodexEntry,
  type CodexEntryInput,
  type CodexEntrySource,
  type CodexMutationIntent,
  type CodexOp,
  type CodexKind,
  type CodexReadinessBlocker,
} from "@muses/writing-contracts";
import { applyCodexEntryPatch } from "./apply-codex-entry-patch.js";
import { isCodexMigrationMetaBasename } from "./codex-migration-meta.js";
import { codexEntryFilename, makeCodexId } from "./codex-id.js";
import { sha256CanonicalJson, type JsonValue } from "../context/canonical-json.js";
import { acquireFileSystemEpochLockV0, type FileSystemEpochLockGuardV0 } from "../context/filesystem-content-cas-v0.js";

const processCodexOwnersV0 = new Map<string, FileSystemEpochLockGuardV0>();

export interface CodexIndexEntry {
  id: string;
  filename: string;
  kind: CodexKind;
  name: string;
  version: number;
}

export interface CodexIndex {
  byId: Map<string, CodexIndexEntry>;
  byKind: Map<CodexKind, string[]>;
  byName: Map<string, string[]>;
}

export interface CodexEntryVersionRef {
  id: string;
  version: number;
  updatedAt: string;
  path: string;
}

/** Exact canonical before/after pair consumed by book transaction file planning. */
export interface CodexMutationTransition {
  readonly before: CodexEntry | null;
  readonly after: CodexEntry;
}

export interface CodexMutationBatchPlanSuccess {
  readonly ok: true;
  readonly changedIds: string[];
  /** Current applyMutationBatch result semantics: no-ops first, then writes. */
  readonly entries: CodexEntry[];
  /** Complete canonical entry set after applying the planned transitions. */
  readonly finalEntries: CodexEntry[];
  /** Changed entries only; true no-ops are deliberately omitted. */
  readonly transitions: CodexMutationTransition[];
}

export interface CodexMutationBatchPlanFailure {
  readonly ok: false;
  readonly error: CodexBatchError;
}

export type CodexMutationBatchPlan =
  | CodexMutationBatchPlanSuccess
  | CodexMutationBatchPlanFailure;

export type CodexMutationIdFactory = (kind: CodexKind) => string;

/**
 * Pure OCC mutation planner for manifest UoW composition.
 *
 * It performs no IO and never mutates or aliases caller-owned entries/intents.
 * `now` and anonymous-create ids are injected so persistence can apply the
 * returned transitions verbatim without a second clock/id evaluation.
 */
export function planCodexMutationBatch(
  currentEntriesInput: readonly CodexEntry[],
  intentsInput: readonly unknown[],
  defaultSource: CodexEntrySource,
  now: string,
  idFactory: CodexMutationIdFactory = makeCodexId,
): CodexMutationBatchPlan {
  const currentEntries: CodexEntry[] = [];
  const currentIds = new Set<string>();
  for (const raw of currentEntriesInput) {
    const parsed = CodexEntrySchema.safeParse(raw);
    if (!parsed.success) {
      return {
        ok: false,
        error: {
          code: "schema",
          message: parsed.error.issues.map((issue) => issue.message).join("; "),
        },
      };
    }
    if (currentIds.has(parsed.data.id)) {
      return {
        ok: false,
        error: {
          code: "duplicate_id",
          message: `duplicate current entry id: ${parsed.data.id}`,
          id: parsed.data.id,
        },
      };
    }
    currentIds.add(parsed.data.id);
    currentEntries.push(structuredClone(parsed.data));
  }

  const intents: CodexMutationIntent[] = [];
  for (const raw of intentsInput) {
    const parsed = CodexMutationIntentSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        ok: false,
        error: {
          code: "schema",
          message: parsed.error.issues.map((issue) => issue.message).join("; "),
        },
      };
    }
    intents.push(structuredClone(parsed.data) as CodexMutationIntent);
  }

  const resolvedIds: string[] = [];
  const seen = new Set<string>();
  for (const intent of intents) {
    let id: string;
    try {
      id = intent.action === "create"
        ? (intent.entry.id ?? idFactory(intent.entry.kind))
        : intent.id;
    } catch (error) {
      return {
        ok: false,
        error: {
          code: "unknown",
          message: error instanceof Error ? error.message : String(error),
        },
      };
    }
    if (seen.has(id)) {
      return {
        ok: false,
        error: {
          code: "duplicate_id",
          message: `duplicate target id in batch: ${id}`,
          id,
        },
      };
    }
    seen.add(id);
    resolvedIds.push(id);
  }

  const finalById = new Map<string, CodexEntry>();
  for (const entry of currentEntries) {
    finalById.set(entry.id, structuredClone(entry));
  }
  const noOpEntries: CodexEntry[] = [];
  const changedEntries: CodexEntry[] = [];
  const changedIds: string[] = [];
  const transitions: CodexMutationTransition[] = [];

  for (let index = 0; index < intents.length; index++) {
    const intent = intents[index]!;
    const id = resolvedIds[index]!;

    if (intent.action === "create") {
      const existing = finalById.get(id);
      if (existing) {
        return {
          ok: false,
          error: {
            code: "version_mismatch",
            message: `create id already exists: ${id}`,
            id,
            expectedVersion: 0,
            actualVersion: existing.version,
          },
        };
      }
      const prepared = preparePlannedCodexEntry(
        { ...intent.entry, id },
        null,
        intent.entry.source ?? defaultSource,
        now,
      );
      if (!prepared.ok) return prepared;
      const after = prepared.entry;
      transitions.push({ before: null, after: structuredClone(after) });
      changedEntries.push(structuredClone(after));
      changedIds.push(id);
      finalById.set(id, structuredClone(after));
      continue;
    }

    const current = finalById.get(id);
    if (!current) {
      return {
        ok: false,
        error: { code: "missing_id", message: `missing id: ${id}`, id },
      };
    }
    if (current.version !== intent.expectedVersion) {
      return {
        ok: false,
        error: {
          code: "version_mismatch",
          message: `version_mismatch: ${id}`,
          id,
          expectedVersion: intent.expectedVersion,
          actualVersion: current.version,
        },
      };
    }
    if (current.kind !== intent.kind) {
      return {
        ok: false,
        error: {
          code: "kind_mismatch",
          message: `kind_mismatch: ${id}`,
          id,
        },
      };
    }

    let nextInput: CodexEntryInput;
    if (intent.action === "update") {
      try {
        const { entry: patched, changed } = applyCodexEntryPatch(
          current,
          intent.patch as Parameters<typeof applyCodexEntryPatch>[1],
        );
        if (!changed) {
          noOpEntries.push(structuredClone(current));
          continue;
        }
        nextInput = { ...(patched as unknown as CodexEntryInput), id };
      } catch (error) {
        return {
          ok: false,
          error: {
            code: "schema",
            message: error instanceof Error ? error.message : String(error),
            id,
          },
        };
      }
    } else if (intent.action === "archive") {
      if (current.status === "archived") {
        noOpEntries.push(structuredClone(current));
        continue;
      }
      nextInput = {
        ...(current as unknown as CodexEntryInput),
        id,
        status: "archived",
      };
    } else {
      return { ok: false, error: { code: "schema", message: "unknown action" } };
    }

    const prepared = preparePlannedCodexEntry(nextInput, current, current.source, now);
    if (!prepared.ok) return { ...prepared, error: { ...prepared.error, id } };
    const after = prepared.entry;
    transitions.push({
      before: structuredClone(current),
      after: structuredClone(after),
    });
    changedEntries.push(structuredClone(after));
    changedIds.push(id);
    finalById.set(id, structuredClone(after));
  }

  return {
    ok: true,
    changedIds: [...changedIds],
    entries: [...noOpEntries, ...changedEntries].map((entry) => structuredClone(entry)),
    finalEntries: [...finalById.values()].map((entry) => structuredClone(entry)),
    transitions: transitions.map((transition) => ({
      before: transition.before ? structuredClone(transition.before) : null,
      after: structuredClone(transition.after),
    })),
  };
}

/**
 * Pure CodexOp batch planner — checkpoint / reconciliation op-stream seam.
 *
 * Plans ops **sequentially** against a working entry set (each op → one
 * {@link planCodexMutationBatch} call with a single intent). Same-id chains
 * such as patch→patch or patch→archive are legal here; the MutationIntent
 * batch duplicate-target guard is intentionally **not** relaxed.
 *
 * Fail-closed: any invalid op or OCC miss → `{ ok:false }` with zero
 * transitions (caller must not write). No IO; does not alias caller inputs.
 */
export function planCodexOpBatch(
  currentEntriesInput: readonly CodexEntry[],
  opsInput: readonly unknown[],
  defaultSource: CodexEntrySource,
  now: string,
  idFactory: CodexMutationIdFactory = makeCodexId,
): CodexMutationBatchPlan {
  const parsedOps: CodexOp[] = [];
  for (const raw of opsInput) {
    const parsed = CodexOpSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        ok: false,
        error: {
          code: "schema",
          message: parsed.error.issues.map((issue) => issue.message).join("; "),
        },
      };
    }
    parsedOps.push(parsed.data as CodexOp);
  }

  // Validate / clone current entries once up front (fail closed on schema /
  // duplicate current ids via the first single-op plan when ops empty).
  let working: CodexEntry[];
  {
    const bootstrap = planCodexMutationBatch(
      currentEntriesInput,
      [],
      defaultSource,
      now,
      idFactory,
    );
    if (!bootstrap.ok) return bootstrap;
    working = bootstrap.finalEntries.map((e) => structuredClone(e));
  }

  // Project kinds as we walk so archive intents resolve kind without a live store.
  const kindById = new Map<string, CodexKind>();
  for (const entry of working) {
    kindById.set(entry.id, entry.kind);
  }

  const transitions: CodexMutationTransition[] = [];
  const changedIdsRaw: string[] = [];
  const noOpEntries: CodexEntry[] = [];
  const changedEntries: CodexEntry[] = [];

  for (const op of parsedOps) {
    let intent: CodexMutationIntent;
    if (op.type === "upsert") {
      if (op.expectedVersion !== null) {
        return {
          ok: false,
          error: {
            code: "schema",
            message: "upsert requires expectedVersion null (create-only)",
          },
        };
      }
      intent = {
        action: "create",
        expectedVersion: null,
        entry: structuredClone(op.entry),
        evidence: { note: "applyOps create" },
        sourceChapter: op.entry.sourceChapter ?? 0,
      };
    } else if (op.type === "patch") {
      intent = {
        action: "update",
        id: op.id,
        kind: op.patch.kind,
        expectedVersion: op.expectedVersion,
        baseVersion: op.expectedVersion,
        patch: structuredClone(op.patch),
        evidence: { note: "applyOps patch" },
        sourceChapter: 0,
      };
    } else if (op.type === "archive") {
      intent = {
        action: "archive",
        id: op.id,
        kind: kindById.get(op.id) ?? "glossary",
        expectedVersion: op.expectedVersion,
        baseVersion: op.expectedVersion,
        evidence: { note: "applyOps archive" },
        sourceChapter: 0,
      };
    } else {
      return {
        ok: false,
        error: { code: "schema", message: "unknown CodexOp action" },
      };
    }

    const step = planCodexMutationBatch(
      working,
      [intent],
      defaultSource,
      now,
      idFactory,
    );
    if (!step.ok) return step;

    for (const transition of step.transitions) {
      transitions.push({
        before: transition.before ? structuredClone(transition.before) : null,
        after: structuredClone(transition.after),
      });
    }
    for (const id of step.changedIds) changedIdsRaw.push(id);
    // Preserve MutationBatch public contract: all no-ops first, then writes.
    // transitions/changedIds stay in op-application order.
    const changedIdSet = new Set(step.changedIds);
    for (const entry of step.entries) {
      if (changedIdSet.has(entry.id)) {
        changedEntries.push(structuredClone(entry));
      } else {
        noOpEntries.push(structuredClone(entry));
      }
    }
    working = step.finalEntries.map((e) => structuredClone(e));

    if (op.type === "upsert") {
      const id = op.entry.id;
      if (typeof id === "string" && id.length > 0) {
        kindById.set(id, op.entry.kind);
      } else {
        const created = step.transitions[0]?.after;
        if (created) kindById.set(created.id, created.kind);
      }
    } else if (op.type === "archive" || op.type === "patch") {
      const after = working.find((e) => e.id === op.id);
      if (after) kindById.set(after.id, after.kind);
    }
  }

  const seen = new Set<string>();
  const changedIds: string[] = [];
  for (const id of changedIdsRaw) {
    if (seen.has(id)) continue;
    seen.add(id);
    changedIds.push(id);
  }

  return {
    ok: true,
    changedIds,
    entries: [...noOpEntries, ...changedEntries].map((e) => structuredClone(e)),
    finalEntries: working.map((e) => structuredClone(e)),
    transitions: transitions.map((t) => ({
      before: t.before ? structuredClone(t.before) : null,
      after: structuredClone(t.after),
    })),
  };
}

function preparePlannedCodexEntry(
  input: CodexEntryInput,
  existing: CodexEntry | null,
  source: CodexEntrySource,
  now: string,
): { ok: true; entry: CodexEntry } | CodexMutationBatchPlanFailure {
  const candidate = {
    ...structuredClone(input),
    id: input.id,
    version: existing ? existing.version + 1 : 1,
    links: input.links ?? [],
    aliases: input.aliases ?? [],
    tags: input.tags ?? [],
    legacyKeys: input.legacyKeys ?? [],
    status: input.status ?? "active",
    source,
    createdAt: existing ? existing.createdAt : now,
    updatedAt: now,
  };
  const parsed = CodexEntrySchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: "schema",
        message: parsed.error.issues.map((issue) => issue.message).join("; "),
      },
    };
  }
  return { ok: true, entry: structuredClone(parsed.data) };
}

export class CodexStore {
  private readonly entries = new Map<string, CodexEntry>();
  private readonly index: CodexIndex = {
    byId: new Map(),
    byKind: new Map(),
    byName: new Map(),
  };
  /**
   * Active forensic original basenames → absolute path of the stamped corrupt
   * artifact under `.corrupt/`. Blocks generation until a valid canonical write
   * repairs the same basename (persists across restarts; reconstructible from
   * artifacts when metadata is lost).
   */
  private readonly activeForensics = new Map<string, string>();

  private readonly owner: FileSystemEpochLockGuardV0;

  private constructor(private readonly bookRoot: string) {
    this.owner = CodexStore.acquireProcessOwner(bookRoot);
  }

  private static acquireProcessOwner(bookRoot: string): FileSystemEpochLockGuardV0 {
    const root = resolve(bookRoot);
    const shared = processCodexOwnersV0.get(root);
    if (shared !== undefined) return shared;
    const dir = join(root, ".swarm", "codex");
    mkdirSync(dir, { recursive: true });
    const owner = acquireFileSystemEpochLockV0(join(dir, ".publication-owner-v0"));
    processCodexOwnersV0.set(root, owner);
    return owner;
  }

  private assertProcessOwner(): void {
    this.owner.assertOwned();
  }

  private readCanonicalEntryFromDisk(id: string): CodexEntry | null {
    const path = join(this.codexDir(), codexEntryFilename(id));
    if (!existsSync(path)) return null;
    try {
      const parsed = CodexEntrySchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
      return parsed.success && parsed.data.id === id ? parsed.data : null;
    } catch { return null; }
  }

  assertEntryCurrent(expected: Readonly<{ id: string; version: number; contentHash: string }>): CodexEntry {
    this.assertProcessOwner();
    const current = this.readCanonicalEntryFromDisk(expected.id);
    if (current === null || current.version !== expected.version || sha256CanonicalJson(current as unknown as JsonValue) !== expected.contentHash) {
      throw Object.assign(new Error(`stale Codex source ${expected.id}`), { code: "STALE_CONTEXT" as const });
    }
    return structuredClone(current);
  }

  publishIfEntryCurrent<T>(
    expected: Readonly<{ id: string; version: number; contentHash: string }>,
    publish: () => T,
  ): T {
    this.assertEntryCurrent(expected);
    // No await is permitted here: the lifetime owner excludes supported
    // cross-process stores, and one JS turn spans the fresh read through CAS.
    this.assertProcessOwner();
    return publish();
  }

  private forensicMetaPath(): string {
    return join(this.codexDir(), ".forensic-active.json");
  }

  /** Parse stamped dest name `basename.stamp.corrupt` → original basename. */
  private static originalBasenameFromCorrupt(destName: string): string | null {
    if (!destName.endsWith(".corrupt")) return null;
    // `${filename}.${Date.now()}-${rand}.corrupt` — filename itself ends with .json
    const m = destName.match(/^(.+\.json)\.\d+-[a-z0-9]+\.corrupt$/i);
    return m?.[1] ?? null;
  }

  /**
   * Reconstruct active forensics from retained `.corrupt` artifacts.
   * Used when `.forensic-active.json` is missing or unreadable.
   * Does not re-block basenames that already have a valid canonical file.
   */
  private reconstructForensicsFromArtifacts(): void {
    const corrupt = this.corruptDir();
    if (!existsSync(corrupt)) return;
    const codexDir = this.codexDir();
    for (const name of readdirSync(corrupt)) {
      const basename = CodexStore.originalBasenameFromCorrupt(name);
      if (!basename) continue;
      const abs = join(corrupt, name);
      const canonical = join(codexDir, basename);
      if (existsSync(canonical)) {
        try {
          const parsed = CodexEntrySchema.safeParse(JSON.parse(readFileSync(canonical, "utf8")));
          if (parsed.success) continue; // repaired — historical artifact only
        } catch {
          // unreadable canonical — keep forensic active
        }
      }
      this.activeForensics.set(basename, abs);
    }
  }

  /** When meta lists basenames, point forensicPath at the real stamped artifact. */
  private upgradeForensicPathsFromArtifacts(): void {
    if (this.activeForensics.size === 0) return;
    const corrupt = this.corruptDir();
    if (!existsSync(corrupt)) return;
    for (const name of readdirSync(corrupt)) {
      const basename = CodexStore.originalBasenameFromCorrupt(name);
      if (!basename || !this.activeForensics.has(basename)) continue;
      this.activeForensics.set(basename, join(corrupt, name));
    }
  }

  private loadForensicMeta(): void {
    const p = this.forensicMetaPath();
    let metaLoaded = false;
    if (existsSync(p)) {
      try {
        const raw = JSON.parse(readFileSync(p, "utf8")) as unknown;
        // Prefer object map { basename: destNameOrAbs }; accept legacy string[].
        if (raw && typeof raw === "object" && !Array.isArray(raw)) {
          for (const [basename, dest] of Object.entries(raw as Record<string, unknown>)) {
            if (typeof basename !== "string" || basename.length === 0) continue;
            if (typeof dest !== "string" || dest.length === 0) continue;
            const abs = dest.includes("/") || dest.includes("\\")
              ? dest
              : join(this.corruptDir(), dest);
            this.activeForensics.set(basename, abs);
          }
          metaLoaded = true;
        } else if (Array.isArray(raw)) {
          for (const name of raw) {
            if (typeof name === "string" && name.length > 0) {
              this.activeForensics.set(name, join(this.corruptDir(), name));
            }
          }
          metaLoaded = true;
        }
      } catch {
        // corrupt meta — reconstruct from artifacts below
        metaLoaded = false;
        this.activeForensics.clear();
      }
    }
    if (!metaLoaded) {
      // Meta missing or unreadable: authority is retained .corrupt artifacts.
      this.reconstructForensicsFromArtifacts();
    } else {
      this.upgradeForensicPathsFromArtifacts();
    }
  }

  private persistForensicMeta(): void {
    this.assertProcessOwner();
    const dir = this.codexDir();
    mkdirSync(dir, { recursive: true });
    const record: Record<string, string> = {};
    for (const [basename, abs] of [...this.activeForensics.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      // Store dest basename relative to .corrupt for portability.
      record[basename] = abs.startsWith(this.corruptDir())
        ? abs.slice(this.corruptDir().length).replace(/^[/\\]/, "")
        : abs;
    }
    this.assertProcessOwner();
    writeFileSync(this.forensicMetaPath(), JSON.stringify(record, null, 2), "utf8");
  }

  /** Clear forensic blocker when a valid entry is written under the same canonical filename. */
  private clearForensicIfRepaired(filename: string): void {
    if (!this.activeForensics.has(filename)) return;
    this.activeForensics.delete(filename);
    this.persistForensicMeta();
  }

  private codexDir(): string {
    return join(this.bookRoot, ".swarm", "codex");
  }

  private historyDir(): string {
    return join(this.codexDir(), ".history");
  }

  private corruptDir(): string {
    return join(this.codexDir(), ".corrupt");
  }

  static load(bookRoot: string): CodexStore {
    const store = new CodexStore(bookRoot);
    store.hydrateFromDisk();
    return store;
  }

  /**
   * Re-read canonical codex files into this store instance (object identity
   * preserved for Pipeline / BookManager holders).
   *
   * Loads fully into a temporary CodexStore first; only on success replaces
   * entries / index / activeForensics in-memory. A failed load leaves this
   * instance's memory untouched (disk may still quarantine corrupt files,
   * same as `load`).
   */
  reloadFromDisk(): void {
    this.assertProcessOwner();
    const temp = new CodexStore(this.bookRoot);
    temp.hydrateFromDisk();
    this.replaceMemoryFrom(temp);
  }

  /**
   * Populate this instance from disk (entries + forensics). May quarantine
   * corrupt basenames on disk. Does not clear pre-existing memory first —
   * callers that need a clean slate use a fresh instance or reloadFromDisk.
   */
  private hydrateFromDisk(): void {
    this.assertProcessOwner();
    const dir = this.codexDir();
    this.loadForensicMeta();
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".json") || name.startsWith(".")) continue;
      // Reserved RETIRE-a migration meta — not a Codex entry (ASCII case-insensitive).
      if (isCodexMigrationMetaBasename(name)) continue;
      try {
        const raw = readFileSync(join(dir, name), "utf8");
        const parsed = CodexEntrySchema.safeParse(JSON.parse(raw));
        if (parsed.success) {
          // Valid payload under the wrong canonical filename is still corrupt truth.
          const expectedName = codexEntryFilename(parsed.data.id);
          if (expectedName !== name) {
            this.quarantine(name);
            continue;
          }
          this.assertProcessOwner();
          this.put(parsed.data);
          // Successful load of a previously corrupt canonical filename repairs it.
          this.clearForensicIfRepaired(name);
        } else {
          this.quarantine(name);
        }
      } catch {
        this.quarantine(name);
      }
    }
  }

  /** Atomic in-memory takeover from a fully hydrated peer (same bookRoot). */
  private replaceMemoryFrom(source: CodexStore): void {
    this.assertProcessOwner();
    this.entries.clear();
    this.index.byId.clear();
    this.index.byKind.clear();
    this.index.byName.clear();
    this.activeForensics.clear();
    for (const entry of source.entries.values()) {
      this.assertProcessOwner();
      this.put(entry);
    }
    for (const [basename, abs] of source.activeForensics) {
      this.activeForensics.set(basename, abs);
    }
  }

  /** Collision-safe forensic retention; original basename stays active across restarts. */
  private quarantine(filename: string): void {
    this.assertProcessOwner();
    const corrupt = this.corruptDir();
    mkdirSync(corrupt, { recursive: true });
    const src = join(this.codexDir(), filename);
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const destName = `${filename}.${stamp}.corrupt`;
    const destPath = join(corrupt, destName);
    if (existsSync(src)) {
      this.assertProcessOwner();
      renameSync(src, destPath);
    }
    // Map original basename → actual stamped artifact path (exists on disk).
    this.activeForensics.set(filename, destPath);
    this.persistForensicMeta();
  }

  private put(entry: CodexEntry): void {
    const old = this.entries.get(entry.id);
    if (old) this.unindex(old);
    this.entries.set(entry.id, entry);
    this.index.byId.set(entry.id, {
      id: entry.id,
      filename: codexEntryFilename(entry.id),
      kind: entry.kind,
      name: entry.name,
      version: entry.version,
    });
    const ofKind = this.index.byKind.get(entry.kind) ?? [];
    if (!ofKind.includes(entry.id)) ofKind.push(entry.id);
    this.index.byKind.set(entry.kind, ofKind);
    for (const key of [entry.name, ...entry.aliases]) {
      const ids = this.index.byName.get(key) ?? [];
      if (!ids.includes(entry.id)) ids.push(entry.id);
      this.index.byName.set(key, ids);
    }
  }

  private unindex(entry: CodexEntry): void {
    this.index.byId.delete(entry.id);
    const ofKind = (this.index.byKind.get(entry.kind) ?? []).filter((id) => id !== entry.id);
    if (ofKind.length) this.index.byKind.set(entry.kind, ofKind);
    else this.index.byKind.delete(entry.kind);
    for (const key of [entry.name, ...entry.aliases]) {
      const ids = (this.index.byName.get(key) ?? []).filter((id) => id !== entry.id);
      if (ids.length) this.index.byName.set(key, ids);
      else this.index.byName.delete(key);
    }
  }

  /** Read APIs return deep clones so callers cannot mutate canonical truth. */
  list(): CodexEntry[] {
    return [...this.entries.values()].map((e) => structuredClone(e));
  }

  get(id: string): CodexEntry | null {
    const entry = this.entries.get(id);
    return entry ? structuredClone(entry) : null;
  }

  byKind(kind: CodexKind): CodexEntry[] {
    return (this.index.byKind.get(kind) ?? []).map((id) => structuredClone(this.entries.get(id)!));
  }

  resolveName(nameOrAlias: string): CodexEntry[] {
    return (this.index.byName.get(nameOrAlias) ?? []).map((id) =>
      structuredClone(this.entries.get(id)!),
    );
  }

  private writeAtomic(entry: CodexEntry, tmpTrack?: string[]): void {
    this.assertProcessOwner();
    const dir = this.codexDir();
    mkdirSync(dir, { recursive: true });
    const filename = codexEntryFilename(entry.id);
    const file = join(dir, filename);
    const tmp = `${file}.tmp`;
    tmpTrack?.push(tmp);
    this.assertProcessOwner();
    writeFileSync(tmp, JSON.stringify(entry, null, 2), "utf8");
    this.assertProcessOwner();
    renameSync(tmp, file);
    // Valid canonical write repairs forensic for this filename.
    this.clearForensicIfRepaired(filename);
  }

  private snapshotHistory(prev: CodexEntry): void {
    this.assertProcessOwner();
    const dir = join(this.historyDir(), codexEntryFilename(prev.id).replace(/\.json$/, ""));
    mkdirSync(dir, { recursive: true });
    this.assertProcessOwner();
    writeFileSync(join(dir, `${prev.version}.json`), JSON.stringify(prev, null, 2), "utf8");
  }

  /**
   * Public CREATE-ONLY surface (P9·CONTRACT REOPEN-2).
   * Existing id → fail closed. For updates use update()/applyMutationBatch.
   */
  create(input: CodexEntryInput, source?: CodexEntrySource): CodexEntry {
    const id = input.id ?? makeCodexId(input.kind);
    const effectiveSource = source ?? input.source ?? "manual";
    if (this.entries.has(id)) {
      throw Object.assign(new Error(`create id already exists: ${id}`), {
        code: "version_mismatch" as const,
      });
    }
    const res = this.applyMutationBatch(
      [
        {
          action: "create",
          expectedVersion: null,
          entry: { ...input, id, source: effectiveSource },
          evidence: { note: "create" },
          sourceChapter: input.sourceChapter ?? 0,
        },
      ],
      effectiveSource,
    );
    if (!res.ok) {
      throw Object.assign(new Error(`${res.error.code}: ${res.error.message}`), {
        code: res.error.code,
        batchError: res.error,
      });
    }
    // Never alias private map — return a deep clone.
    return structuredClone(res.entries[0]!);
  }

  /**
   * OCC update with typed patch. True no-op (changed=false) → zero write/history/version.
   */
  update(
    id: string,
    expectedVersion: number,
    patch: import("@muses/writing-contracts").CodexEntryPatch,
    source?: CodexEntrySource,
  ): { entry: CodexEntry; changed: boolean; changedIds: string[] } {
    const res = this.applyMutationBatch(
      [
        {
          action: "update",
          id,
          kind: patch.kind,
          expectedVersion,
          baseVersion: expectedVersion,
          patch,
          evidence: { note: "CodexStore.update" },
          sourceChapter: 0,
        },
      ],
      source ?? "manual",
    );
    if (!res.ok) {
      throw Object.assign(new Error(`${res.error.code}: ${res.error.message}`), {
        code: res.error.code,
        batchError: res.error,
      });
    }
    if (res.changedIds.length === 0) {
      return {
        entry: structuredClone(this.entries.get(id)!),
        changed: false,
        changedIds: [],
      };
    }
    const entry = res.entries.find((e) => e.id === id) ?? res.entries[0]!;
    return {
      entry: structuredClone(entry),
      changed: true,
      changedIds: res.changedIds,
    };
  }

  /**
   * @deprecated Versionless upsert is not a public OCC surface.
   * Creates when id absent; **throws** when id exists (no silent update).
   * Prefer create() / update() / applyMutationBatch.
   */
  upsert(input: CodexEntryInput, source?: CodexEntrySource): CodexEntry {
    const id = input.id;
    if (id && this.entries.has(id)) {
      throw Object.assign(
        new Error(
          `upsert is create-only; id ${id} exists — use update() with expectedVersion`,
        ),
        { code: "version_mismatch" as const },
      );
    }
    return this.create(input, source);
  }

  /**
   * Seed/transaction write kernel (staging + full rollback).
   * Versioned OCC: each item requires expectedVersion number|null.
   * - null  → create-only (fail if id already exists)
   * - number → must match the version currently held for that id
   * Returned entries are deep clones (never alias the private map).
   * @internal
   */
  applyBatchForSeed(
    ops: ReadonlyArray<{
      input: CodexEntryInput;
      expectedVersion: number | null;
      source?: CodexEntrySource;
    }>,
  ): { entries: CodexEntry[]; undo: () => void; changedIds: string[] } {
    // Reject duplicate resolved ids before any prepare (seed kernel invariant).
    const seen = new Set<string>();
    for (const op of ops) {
      const id = op.input.id;
      if (!id) continue;
      if (seen.has(id)) {
        throw Object.assign(new Error(`duplicate target id in seed batch: ${id}`), {
          code: "duplicate_id" as const,
          id,
        });
      }
      seen.add(id);
    }

    const effective: Array<{ input: CodexEntryInput; source?: CodexEntrySource }> = [];
    const noOpEntries: CodexEntry[] = [];
    const changedIds: string[] = [];

    for (const op of ops) {
      const id = op.input.id;
      if (op.expectedVersion === null) {
        if (id && this.entries.has(id)) {
          throw Object.assign(
            new Error(`applyBatchForSeed create-only; id ${id} already exists`),
            { code: "version_mismatch" as const },
          );
        }
        // Create: explicit op.source wins over input.source (prepareUpsert already does).
        const createInput = op.input.id
          ? op.input
          : { ...op.input, id: makeCodexId(op.input.kind) };
        effective.push(
          op.source !== undefined
            ? { input: createInput, source: op.source }
            : { input: createInput },
        );
        changedIds.push(createInput.id!);
        continue;
      }
      if (!id) {
        throw Object.assign(new Error("applyBatchForSeed update requires input.id"), {
          code: "missing_id" as const,
        });
      }
      const cur = this.entries.get(id);
      if (!cur) {
        throw Object.assign(new Error(`missing id: ${id}`), { code: "missing_id" as const });
      }
      if (cur.version !== op.expectedVersion) {
        throw Object.assign(
          new Error(
            `version_mismatch: ${id} expected ${op.expectedVersion} actual ${cur.version}`,
          ),
          { code: "version_mismatch" as const },
        );
      }
      if (cur.kind !== op.input.kind) {
        throw Object.assign(
          new Error(`kind_mismatch: ${id} entry ${op.input.kind} vs existing ${cur.kind}`),
          { code: "kind_mismatch" as const },
        );
      }
      // Versioned update: lock immutable provenance (source + sourceChapter).
      // Op source and input.source/sourceChapter cannot spoof canonical provenance.
      const lockedInput: CodexEntryInput = {
        ...op.input,
        source: cur.source,
        ...(cur.sourceChapter !== undefined
          ? { sourceChapter: cur.sourceChapter }
          : {}),
      };
      const prepared = this.prepareUpsert(lockedInput, cur.source);
      if (semanticEntryEqual(cur, prepared.next)) {
        noOpEntries.push(structuredClone(cur));
        continue;
      }
      effective.push({ input: lockedInput, source: cur.source });
      changedIds.push(id);
    }

    if (effective.length === 0) {
      this.assertFreshNoOpEntries(noOpEntries);
      return { entries: noOpEntries, undo: () => undefined, changedIds: [] };
    }

    const result = this.applyBatch(effective);
    return {
      entries: [...noOpEntries, ...result.entries.map((e) => structuredClone(e))],
      undo: result.undo,
      changedIds: [...new Set(changedIds)],
    };
  }

  private applyBatch(
    ops: ReadonlyArray<{ input: CodexEntryInput; source?: CodexEntrySource }>,
  ): { entries: CodexEntry[]; undo: () => void } {
    const prepared = ops.map((op) => this.prepareUpsert(op.input, op.source));
    return this.applyPreparedTransitions(
      prepared.map(({ prev, next }) => ({ before: prev, after: next })),
    );
  }

  /** A semantic no-op still participates in OCC against the canonical disk authority. */
  private assertFreshNoOpEntries(entries: readonly CodexEntry[]): void {
    this.assertProcessOwner();
    const checked = new Set<string>();
    for (const expected of entries) {
      if (checked.has(expected.id)) continue;
      checked.add(expected.id);
      const disk = this.readCanonicalEntryFromDisk(expected.id);
      if (disk === null || sha256CanonicalJson(disk as unknown as JsonValue) !== sha256CanonicalJson(expected as unknown as JsonValue)) {
        throw Object.assign(new Error(`version_mismatch: disk source changed for ${expected.id}`), { code: "version_mismatch" as const });
      }
    }
  }

  /** Persist precomputed canonical transitions without re-running schema/id/time planning. */
  private applyPreparedTransitions(
    transitions: readonly CodexMutationTransition[],
  ): { entries: CodexEntry[]; undo: () => void } {
    this.assertProcessOwner();
    const prepared = transitions.map(({ before, after }) => ({
      prev: before ? structuredClone(before) : null,
      next: structuredClone(after),
    }));
    if (prepared.length === 0) {
      return { entries: [], undo: () => undefined };
    }
    const diskView = new Map<string, CodexEntry | null>();
    for (const item of prepared) {
      const disk = diskView.has(item.next.id) ? diskView.get(item.next.id)! : this.readCanonicalEntryFromDisk(item.next.id);
      const exactBefore = item.prev === null
        ? disk === null
        : disk !== null && sha256CanonicalJson(disk as unknown as JsonValue) === sha256CanonicalJson(item.prev as unknown as JsonValue);
      if (!exactBefore) {
        throw Object.assign(new Error(`version_mismatch: disk source changed for ${item.next.id}`), { code: "version_mismatch" as const });
      }
      diskView.set(item.next.id, item.next);
    }

    type FileSnap = { path: string; prevBytes: Buffer | null };
    type HistSnap = { path: string; prevBytes: Buffer | null };
    const fileSnaps: FileSnap[] = [];
    const historySnaps: HistSnap[] = [];
    const tmpPaths: string[] = [];
    const createdDirs: string[] = [];
    /** Entries successfully put during this batch (for mid-put undo). */
    const putApplied: Array<{ next: CodexEntry; prev: CodexEntry | null }> = [];
    // Forensic map + meta must roll back with the batch (false-ready after undo).
    const forensicSnap = new Map(this.activeForensics);
    const metaPath = this.forensicMetaPath();
    const metaBytes = existsSync(metaPath) ? readFileSync(metaPath) : null;

    const ensureDir = (dir: string): void => {
      this.assertProcessOwner();
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
        createdDirs.push(dir);
      } else {
        mkdirSync(dir, { recursive: true });
      }
    };

    const restoreOneMemory = (p: { next: CodexEntry; prev: CodexEntry | null }): void => {
      this.assertProcessOwner();
      if (p.prev) this.put(p.prev);
      else if (this.entries.has(p.next.id)) {
        this.unindex(p.next);
        this.entries.delete(p.next.id);
      }
    };

    const restoreMemory = (): void => {
      for (const p of [...putApplied].reverse()) restoreOneMemory(p);
      putApplied.length = 0;
    };

    const rollbackDisk = (): void => {
      const errors: Error[] = [];
      const attempt = (label: string, fn: () => void): void => {
        try {
          fn();
        } catch (e) {
          errors.push(e instanceof Error ? e : new Error(`${label}: ${String(e)}`));
        }
      };
      for (const snap of [...fileSnaps].reverse()) {
        attempt(`restore ${snap.path}`, () => {
          this.assertProcessOwner();
          if (snap.prevBytes === null) {
            if (existsSync(snap.path)) rmSync(snap.path);
          } else {
            writeFileSync(snap.path, snap.prevBytes);
          }
        });
      }
      for (const h of [...historySnaps].reverse()) {
        attempt(`history ${h.path}`, () => {
          this.assertProcessOwner();
          if (h.prevBytes === null) {
            if (existsSync(h.path)) rmSync(h.path);
          } else {
            writeFileSync(h.path, h.prevBytes);
          }
        });
      }
      for (const tmp of tmpPaths) {
        attempt(`tmp ${tmp}`, () => {
          this.assertProcessOwner();
          if (existsSync(tmp)) rmSync(tmp);
        });
      }
      // Remove dirs we created if now empty (deepest first). Skip if residue remains.
      for (const dir of [...createdDirs].reverse()) {
        attempt(`rmdir ${dir}`, () => {
          this.assertProcessOwner();
          if (!existsSync(dir)) return;
          if (readdirSync(dir).length === 0) {
            rmSync(dir, { recursive: true, force: true });
          }
        });
      }
      if (errors.length > 0) {
        throw new AggregateError(errors, `applyBatch rollback failed (${errors.length} error(s))`);
      }
    };

    const restoreForensics = (): void => {
      this.assertProcessOwner();
      this.activeForensics.clear();
      for (const [k, v] of forensicSnap) this.activeForensics.set(k, v);
      if (metaBytes === null) {
        if (existsSync(metaPath)) rmSync(metaPath);
      } else {
        mkdirSync(this.codexDir(), { recursive: true });
        writeFileSync(metaPath, metaBytes);
      }
    };

    const undo = (): void => {
      this.assertProcessOwner();
      // Always attempt restoreMemory even if rollbackDisk fails (#104783).
      let diskErr: unknown;
      try {
        rollbackDisk();
      } catch (e) {
        diskErr = e;
      }
      let memErr: unknown;
      try {
        restoreMemory();
      } catch (e) {
        memErr = e;
      }
      let forensicErr: unknown;
      try {
        restoreForensics();
      } catch (e) {
        forensicErr = e;
      }
      const errs = [diskErr, memErr, forensicErr]
        .filter((e): e is Error | unknown => e !== undefined)
        .map((e) => (e instanceof Error ? e : new Error(String(e))));
      if (errs.length > 1) {
        throw new AggregateError(errs, "applyBatch undo: multiple restore failures");
      }
      if (errs.length === 1) throw errs[0];
    };

    try {
      ensureDir(this.codexDir());
      for (const p of prepared) {
        this.assertProcessOwner();
        if (p.prev) {
          const histDir = join(
            this.historyDir(),
            codexEntryFilename(p.prev.id).replace(/\.json$/, ""),
          );
          ensureDir(histDir);
          const histPath = join(histDir, `${p.prev.version}.json`);
          const prevHist = existsSync(histPath) ? readFileSync(histPath) : null;
          historySnaps.push({ path: histPath, prevBytes: prevHist });
          this.assertProcessOwner();
          writeFileSync(histPath, JSON.stringify(p.prev, null, 2), "utf8");
        }
        const file = join(this.codexDir(), codexEntryFilename(p.next.id));
        const prevBytes = existsSync(file) ? readFileSync(file) : null;
        fileSnaps.push({ path: file, prevBytes });
        this.writeAtomic(p.next, tmpPaths);
      }
      // Memory put after disk — track each put for mid-put failure
      for (const p of prepared) {
        this.assertProcessOwner();
        this.put(p.next);
        putApplied.push(p);
      }
      return {
        entries: prepared.map((p) => p.next),
        undo,
      };
    } catch (e) {
      try {
        undo();
      } catch (rollbackErr) {
        throw new AggregateError(
          [
            e instanceof Error ? e : new Error(String(e)),
            rollbackErr instanceof Error ? rollbackErr : new Error(String(rollbackErr)),
          ],
          "applyBatch failed and rollback also failed",
        );
      }
      throw e;
    }
  }

  private prepareUpsert(
    input: CodexEntryInput,
    source?: CodexEntrySource,
  ): { next: CodexEntry; prev: CodexEntry | null } {
    const id = input.id ?? makeCodexId(input.kind);
    const existing = this.entries.get(id) ?? null;
    const now = new Date().toISOString();
    const candidate = {
      ...input,
      id,
      version: existing ? existing.version + 1 : 1,
      links: input.links ?? [],
      aliases: input.aliases ?? [],
      tags: input.tags ?? [],
      legacyKeys: input.legacyKeys ?? [],
      status: input.status ?? "active",
      source: source ?? input.source ?? "manual",
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    };
    const entry = CodexEntrySchema.parse(candidate);
    return { next: entry, prev: existing };
  }

  history(id: string): CodexEntryVersionRef[] {
    const dir = join(this.historyDir(), codexEntryFilename(id).replace(/\.json$/, ""));
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => {
        const snap = JSON.parse(readFileSync(join(dir, name), "utf8")) as CodexEntry;
        return { id, version: snap.version, updatedAt: snap.updatedAt, path: join(dir, name) };
      })
      .sort((a, b) => a.version - b.version);
  }

  /**
   * Read a specific historical (or current) version of an entry.
   * - current in-memory version matches → deep clone of live entry
   * - else load `.history/<entryStem>/<version>.json` and CodexEntrySchema.parse
   * - missing file / unknown id → null
   * - corrupt JSON or schema fail → throw (fail loud; does not quarantine history)
   */
  readVersion(id: string, version: number): CodexEntry | null {
    if (typeof id !== "string" || id.trim().length === 0) {
      throw Object.assign(new Error("readVersion: id must be non-empty"), {
        code: "schema" as const,
      });
    }
    if (!Number.isInteger(version) || version < 1) {
      throw Object.assign(
        new Error(`readVersion: version must be a positive integer, got ${String(version)}`),
        { code: "schema" as const },
      );
    }

    const live = this.entries.get(id);
    if (live && live.version === version) {
      return structuredClone(live);
    }

    const histPath = join(
      this.historyDir(),
      codexEntryFilename(id).replace(/\.json$/, ""),
      `${version}.json`,
    );
    if (!existsSync(histPath)) {
      return null;
    }

    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(histPath, "utf8"));
    } catch (err) {
      throw Object.assign(
        new Error(
          `readVersion: corrupt history JSON for ${id}@${version}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        ),
        { code: "corrupt_history" as const, entryId: id, version, path: histPath },
      );
    }

    const parsed = CodexEntrySchema.safeParse(raw);
    if (!parsed.success) {
      throw Object.assign(
        new Error(
          `readVersion: history schema fail for ${id}@${version}: ${parsed.error.message}`,
        ),
        { code: "corrupt_history" as const, entryId: id, version, path: histPath },
      );
    }

    if (parsed.data.id !== id) {
      throw Object.assign(
        new Error(
          `readVersion: history id mismatch for ${id}@${version}: file has ${parsed.data.id}`,
        ),
        { code: "corrupt_history" as const, entryId: id, version, path: histPath },
      );
    }
    if (parsed.data.version !== version) {
      throw Object.assign(
        new Error(
          `readVersion: history version mismatch for ${id}@${version}: file has version ${parsed.data.version}`,
        ),
        { code: "corrupt_history" as const, entryId: id, version, path: histPath },
      );
    }

    return structuredClone(parsed.data);
  }

  /**
   * Production op stream — create-only upsert + versioned patch/archive.
   * Each op is CodexOpSchema.parse'd first (reject outer sneaky keys; zero write on invalid).
   * Returns entries + changedIds (no stale side-channel).
   * Planning is pure via {@link planCodexOpBatch}; this method only persists transitions.
   *
   * Public throw shapes (compat — do not “improve”):
   * - invalid raw op → `Error("schema: …")` + `{ code: "schema" }` (no batchError)
   * - existing-id upsert → `Error("upsert is create-only; id <id> exists")` + `{ code: "version_mismatch" }` (no batchError)
   * - other planner / applyMutationBatch failures → `Error("<code>: <message>")` + `{ code, batchError }`
   * - persistence failure → `Error("unknown: <underlying>")` + `{ code: "unknown", batchError }`
   */
  applyOps(
    ops: CodexOp[],
    source: CodexEntrySource = "extracted",
  ): { entries: CodexEntry[]; changedIds: string[] } {
    // Exact pre-plan validation throws (legacy public surface).
    const parsedOps: CodexOp[] = [];
    for (const raw of ops) {
      const parsed = CodexOpSchema.safeParse(raw);
      if (!parsed.success) {
        throw Object.assign(
          new Error(`schema: ${parsed.error.issues.map((i) => i.message).join("; ")}`),
          { code: "schema" as const },
        );
      }
      parsedOps.push(parsed.data as CodexOp);
    }
    for (const op of parsedOps) {
      if (op.type !== "upsert") continue;
      if (op.expectedVersion !== null) {
        throw Object.assign(new Error("upsert requires expectedVersion null (create-only)"), {
          code: "schema" as const,
        });
      }
      const id = op.entry.id;
      if (id && this.entries.has(id)) {
        throw Object.assign(
          new Error(`upsert is create-only; id ${id} exists`),
          { code: "version_mismatch" as const },
        );
      }
    }

    const plan = planCodexOpBatch(
      [...this.entries.values()],
      parsedOps,
      source,
      new Date().toISOString(),
    );
    if (!plan.ok) {
      throw Object.assign(new Error(`${plan.error.code}: ${plan.error.message}`), {
        code: plan.error.code,
        batchError: plan.error,
      });
    }
    if (plan.transitions.length === 0) {
      this.assertFreshNoOpEntries(plan.entries);
      return {
        entries: plan.entries.map((e) => structuredClone(e)),
        changedIds: [...plan.changedIds],
      };
    }
    try {
      this.applyPreparedTransitions(plan.transitions);
      return {
        entries: plan.entries.map((e) => structuredClone(e)),
        changedIds: [...plan.changedIds],
      };
    } catch (e) {
      const underlying = e instanceof Error ? e.message : String(e);
      throw Object.assign(new Error(`unknown: ${underlying}`), {
        code: "unknown" as const,
        batchError: {
          code: "unknown" as const,
          message: underlying,
        },
      });
    }
  }

  /**
   * OCC mutation batch — fail-closed.
   * Rule: reject every duplicate resolved id before prepare (simplest safe rule).
   * True no-ops (patch no change / archive already archived) skip write and omit from changedIds.
   * Returned entries are deep clones (never alias the private map).
   */
  applyMutationBatch(
    intentsInput: readonly unknown[],
    defaultSource: CodexEntrySource = "manual",
  ):
    | { ok: true; changedIds: string[]; entries: CodexEntry[] }
    | { ok: false; error: CodexBatchError } {
    const plan = planCodexMutationBatch(
      [...this.entries.values()],
      intentsInput,
      defaultSource,
      new Date().toISOString(),
    );
    if (!plan.ok) return plan;
    if (plan.transitions.length === 0) {
      try {
        this.assertFreshNoOpEntries(plan.entries);
      } catch (error) {
        return {
          ok: false,
          error: {
            code: "version_mismatch",
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
      return {
        ok: true,
        changedIds: [...plan.changedIds],
        entries: plan.entries.map((entry) => structuredClone(entry)),
      };
    }
    try {
      this.applyPreparedTransitions(plan.transitions);
      return {
        ok: true,
        changedIds: [...plan.changedIds],
        entries: plan.entries.map((entry) => structuredClone(entry)),
      };
    } catch (e) {
      return {
        ok: false,
        error: {
          code: "unknown",
          message: e instanceof Error ? e.message : String(e),
        },
      };
    }
  }

  /**
   * True when `candidate` (already resolve()'d) is a file path strictly inside
   * this store's `.corrupt` directory. Uses relative() (not string prefix) so
   * `/…/.corrupt-evil` and `/…/.corrupt/../outside` cannot pass.
   */
  private isResolvedPathInsideCorruptDir(candidate: string): boolean {
    const root = resolve(this.corruptDir());
    const rel = relative(root, candidate);
    if (rel === "" || isAbsolute(rel)) return false;
    const parts = rel.split(sep);
    return parts[0] !== ".." && !parts.includes("..");
  }

  /**
   * Best-effort id from a retained forensic artifact (valid-but-misfiled JSON,
   * or schema-invalid JSON that still carries `id`). Broken bytes → undefined.
   * Reads only when the path is lexically inside this book's corruptDir **and**
   * the filesystem object is a real regular file (lstat): reject a symlinked
   * corruptDir and reject symlink / non-regular candidates so readFileSync
   * cannot follow a link to external JSON. Blockers still report the path.
   */
  private tryReadForensicEntryId(forensicPath: string): string | undefined {
    try {
      // Absolute dest wins (Node resolve discards prior segments); relative
      // dest is interpreted under corruptDir.
      const candidate = resolve(this.corruptDir(), forensicPath);
      if (!this.isResolvedPathInsideCorruptDir(candidate)) return undefined;

      const corruptRoot = resolve(this.corruptDir());
      let corruptSt: ReturnType<typeof lstatSync>;
      try {
        corruptSt = lstatSync(corruptRoot);
      } catch {
        return undefined;
      }
      if (corruptSt.isSymbolicLink() || !corruptSt.isDirectory()) return undefined;

      let fileSt: ReturnType<typeof lstatSync>;
      try {
        fileSt = lstatSync(candidate);
      } catch {
        return undefined;
      }
      // lstat: symlink → not a regular file; do not follow with readFileSync.
      if (fileSt.isSymbolicLink() || !fileSt.isFile()) return undefined;

      const raw = JSON.parse(readFileSync(candidate, "utf8")) as unknown;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
      const id = (raw as { id?: unknown }).id;
      return typeof id === "string" && id.trim().length > 0 ? id : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Active forensic blockers persist across restarts until the same canonical
   * filename is successfully rewritten with a valid entry.
   * When the forensic artifact still carries a parseable `id`, populate entryId
   * (consumers already prefer entryId over forensicPath).
   */
  listReadinessBlockers(): CodexReadinessBlocker[] {
    const blockers: CodexReadinessBlocker[] = [];
    for (const [name, forensicPath] of this.activeForensics) {
      const entryId = this.tryReadForensicEntryId(forensicPath);
      blockers.push({
        code: "forensic_retained",
        message: `corrupt canonical entry retained until repaired: ${name}`,
        forensicPath,
        ...(entryId ? { entryId } : {}),
      });
      blockers.push({
        code: "generation_blocked",
        message: `generation blocked: unrepaired forensic corrupt (${name})`,
        forensicPath,
        ...(entryId ? { entryId } : {}),
      });
    }
    return blockers;
  }

  /** True when generation may use canonical Codex truth. */
  isReadyForGeneration(): boolean {
    return this.activeForensics.size === 0;
  }

  /**
   * OCC archive — expectedVersion required (no versionless public surface).
   * Version check is fail-closed BEFORE the already-archived no-op: stale
   * expectedVersion must throw version_mismatch even when status is archived.
   * Only archive(currentVersion) on an already-archived entry is a true no-op.
   */
  archive(id: string, expectedVersion: number): boolean {
    const cur = this.entries.get(id);
    if (!cur) {
      throw Object.assign(new Error(`missing id: ${id}`), { code: "missing_id" as const });
    }
    if (cur.version !== expectedVersion) {
      throw Object.assign(
        new Error(
          `version_mismatch: ${id} expected ${expectedVersion} actual ${cur.version}`,
        ),
        { code: "version_mismatch" as const },
      );
    }
    if (cur.status === "archived") return false;
    const res = this.applyMutationBatch([
      {
        action: "archive",
        id,
        kind: cur.kind,
        expectedVersion,
        baseVersion: expectedVersion,
        evidence: { note: "archive" },
        sourceChapter: 0,
      },
    ]);
    if (!res.ok) {
      throw Object.assign(new Error(`${res.error.code}: ${res.error.message}`), {
        code: res.error.code,
      });
    }
    return res.changedIds.includes(id);
  }

  /**
   * Public delete is not a canonical mutation — routes to OCC archive.
   * Allowed mutation union is create/update/archive only.
   * Returns deleted:true when archived (or already archived at matching version).
   */
  delete(id: string, expectedVersion: number): { deleted: boolean; internalDangling: string[] } {
    const deleted = this.archive(id, expectedVersion);
    const internalDangling = checkCodexInternalIntegrity(this).filter((targetId) => targetId === id);
    return { deleted, internalDangling };
  }
}

/** Structural deep equality ignoring version + timestamps (seed identical-update no-op). */
function semanticEntryEqual(a: CodexEntry, b: CodexEntry): boolean {
  const strip = (e: CodexEntry): unknown => {
    const { version: _v, createdAt: _c, updatedAt: _u, ...rest } = e;
    return rest;
  };
  return structuralDeepEqual(strip(a), strip(b));
}

function structuralDeepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => structuralDeepEqual(v, b[i]));
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ak = Object.keys(a as object).sort();
  const bk = Object.keys(b as object).sort();
  if (ak.length !== bk.length) return false;
  return ak.every(
    (k, i) =>
      k === bk[i] &&
      structuralDeepEqual(
        (a as Record<string, unknown>)[k],
        (b as Record<string, unknown>)[k],
      ),
  );
}

/** Fail closed when corrupt forensic entries block generation. Book inspection remains allowed. */
export function assertCodexReadyForGeneration(store: CodexStore): void {
  const blockers = store.listReadinessBlockers().filter(
    (b) => b.code === "generation_blocked" || b.code === "forensic_retained",
  );
  if (blockers.length > 0) {
    throw Object.assign(
      new Error(`codex generation blocked: ${blockers.map((b) => b.message).join("; ")}`),
      { code: "generation_blocked" as const, blockers },
    );
  }
}

/** Returns targetIds referenced by some entry's links but absent from the store. */
export function checkCodexInternalIntegrity(store: CodexStore): string[] {
  const present = new Set(store.list().map((entry) => entry.id));
  const dangling = new Set<string>();
  for (const entry of store.list()) {
    for (const link of entry.links) {
      if (!present.has(link.targetId)) dangling.add(link.targetId);
    }
  }
  return [...dangling];
}
