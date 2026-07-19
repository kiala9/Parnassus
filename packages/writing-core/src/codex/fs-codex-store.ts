import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  CodexEntrySchema,
  type CodexEntry,
  type CodexEntryInput,
  type CodexEntrySource,
  type CodexOp,
  type CodexKind,
} from "@muses/writing-contracts";
import { codexEntryFilename, makeCodexId } from "./codex-id.js";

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

export class CodexStore {
  private readonly entries = new Map<string, CodexEntry>();
  private readonly index: CodexIndex = {
    byId: new Map(),
    byKind: new Map(),
    byName: new Map(),
  };

  private constructor(private readonly bookRoot: string) {}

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
    const dir = store.codexDir();
    if (!existsSync(dir)) return store;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      try {
        const raw = readFileSync(join(dir, name), "utf8");
        const parsed = CodexEntrySchema.safeParse(JSON.parse(raw));
        if (parsed.success) store.put(parsed.data);
        else store.quarantine(name);
      } catch {
        store.quarantine(name);
      }
    }
    return store;
  }

  private quarantine(filename: string): void {
    const corrupt = this.corruptDir();
    mkdirSync(corrupt, { recursive: true });
    renameSync(join(this.codexDir(), filename), join(corrupt, filename));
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

  list(): CodexEntry[] {
    return [...this.entries.values()];
  }

  get(id: string): CodexEntry | null {
    return this.entries.get(id) ?? null;
  }

  byKind(kind: CodexKind): CodexEntry[] {
    return (this.index.byKind.get(kind) ?? []).map((id) => this.entries.get(id)!);
  }

  resolveName(nameOrAlias: string): CodexEntry[] {
    return (this.index.byName.get(nameOrAlias) ?? []).map((id) => this.entries.get(id)!);
  }

  private writeAtomic(entry: CodexEntry, tmpTrack?: string[]): void {
    const dir = this.codexDir();
    mkdirSync(dir, { recursive: true });
    const file = join(dir, codexEntryFilename(entry.id));
    const tmp = `${file}.tmp`;
    tmpTrack?.push(tmp);
    writeFileSync(tmp, JSON.stringify(entry, null, 2), "utf8");
    renameSync(tmp, file);
  }

  private snapshotHistory(prev: CodexEntry): void {
    const dir = join(this.historyDir(), codexEntryFilename(prev.id).replace(/\.json$/, ""));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${prev.version}.json`), JSON.stringify(prev, null, 2), "utf8");
  }

  upsert(input: CodexEntryInput, source?: CodexEntrySource): CodexEntry {
    const prepared = this.prepareUpsert(input, source);
    if (prepared.prev) this.snapshotHistory(prepared.prev);
    this.writeAtomic(prepared.next);
    this.put(prepared.next);
    return prepared.next;
  }

  /**
   * Batch upsert with staging + full rollback (#104257 / #104497).
   * - Disk first, then memory put (tracked for mid-put rollback).
   * - History: snapshot pre-existing bytes; restore or delete on undo.
   * - Tmp debris cleaned; dirs created solely by this batch removed if empty.
   * - Rollback errors surface as AggregateError (not swallowed).
   */
  applyBatch(
    ops: ReadonlyArray<{ input: CodexEntryInput; source?: CodexEntrySource }>,
  ): { entries: CodexEntry[]; undo: () => void } {
    if (ops.length === 0) {
      return { entries: [], undo: () => undefined };
    }

    const prepared = ops.map((op) => this.prepareUpsert(op.input, op.source));

    type FileSnap = { path: string; prevBytes: Buffer | null };
    type HistSnap = { path: string; prevBytes: Buffer | null };
    const fileSnaps: FileSnap[] = [];
    const historySnaps: HistSnap[] = [];
    const tmpPaths: string[] = [];
    const createdDirs: string[] = [];
    /** Entries successfully put during this batch (for mid-put undo). */
    const putApplied: Array<{ next: CodexEntry; prev: CodexEntry | null }> = [];

    const ensureDir = (dir: string): void => {
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
        createdDirs.push(dir);
      } else {
        mkdirSync(dir, { recursive: true });
      }
    };

    const restoreOneMemory = (p: { next: CodexEntry; prev: CodexEntry | null }): void => {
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
          if (snap.prevBytes === null) {
            if (existsSync(snap.path)) rmSync(snap.path);
          } else {
            writeFileSync(snap.path, snap.prevBytes);
          }
        });
      }
      for (const h of [...historySnaps].reverse()) {
        attempt(`history ${h.path}`, () => {
          if (h.prevBytes === null) {
            if (existsSync(h.path)) rmSync(h.path);
          } else {
            writeFileSync(h.path, h.prevBytes);
          }
        });
      }
      for (const tmp of tmpPaths) {
        attempt(`tmp ${tmp}`, () => {
          if (existsSync(tmp)) rmSync(tmp);
        });
      }
      // Remove dirs we created if now empty (deepest first). Skip if residue remains.
      for (const dir of [...createdDirs].reverse()) {
        attempt(`rmdir ${dir}`, () => {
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

    const undo = (): void => {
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
      if (diskErr && memErr) {
        throw new AggregateError(
          [
            diskErr instanceof Error ? diskErr : new Error(String(diskErr)),
            memErr instanceof Error ? memErr : new Error(String(memErr)),
          ],
          "applyBatch undo: disk and memory restore both failed",
        );
      }
      if (diskErr) throw diskErr;
      if (memErr) throw memErr;
    };

    try {
      ensureDir(this.codexDir());
      for (const p of prepared) {
        if (p.prev) {
          const histDir = join(
            this.historyDir(),
            codexEntryFilename(p.prev.id).replace(/\.json$/, ""),
          );
          ensureDir(histDir);
          const histPath = join(histDir, `${p.prev.version}.json`);
          const prevHist = existsSync(histPath) ? readFileSync(histPath) : null;
          historySnaps.push({ path: histPath, prevBytes: prevHist });
          writeFileSync(histPath, JSON.stringify(p.prev, null, 2), "utf8");
        }
        const file = join(this.codexDir(), codexEntryFilename(p.next.id));
        const prevBytes = existsSync(file) ? readFileSync(file) : null;
        fileSnaps.push({ path: file, prevBytes });
        this.writeAtomic(p.next, tmpPaths);
      }
      // Memory put after disk — track each put for mid-put failure
      for (const p of prepared) {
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

  applyOps(ops: CodexOp[], source: CodexEntrySource = "extracted"): CodexEntry[] {
    const out: CodexEntry[] = [];
    for (const op of ops) {
      if (op.type === "upsert") {
        out.push(this.upsert(op.entry, op.entry.source ?? source));
      } else if (op.type === "patch") {
        const cur = this.entries.get(op.id);
        if (!cur) continue;
        if (cur.kind !== op.patch.kind) continue;
        const merged = {
          ...cur,
          ...(op.patch.base ?? {}),
          data: { ...cur.data, ...(op.patch.data ?? {}) },
        } as CodexEntryInput;
        out.push(this.upsert({ ...merged, id: op.id }, source));
      } else {
        const cur = this.entries.get(op.id);
        if (!cur) continue;
        out.push(this.upsert({ ...(cur as unknown as CodexEntryInput), id: op.id, status: "archived" }, source));
      }
    }
    return out;
  }

  archive(id: string): void {
    const cur = this.entries.get(id);
    if (!cur) return;
    this.upsert({ ...(cur as unknown as CodexEntryInput), id, status: "archived" });
  }

  delete(id: string): { deleted: boolean; internalDangling: string[] } {
    const cur = this.entries.get(id);
    if (!cur) return { deleted: false, internalDangling: [] };
    const file = join(this.codexDir(), codexEntryFilename(id));
    if (existsSync(file)) rmSync(file);
    this.unindex(cur);
    this.entries.delete(id);
    const internalDangling = checkCodexInternalIntegrity(this).filter((targetId) => targetId === id);
    return { deleted: true, internalDangling };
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
