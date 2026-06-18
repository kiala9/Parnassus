import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CodexEntrySchema,
  type CodexEntry,
  type CodexKind,
} from "@muses/writing-contracts";
import { codexEntryFilename } from "./codex-id.js";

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
      } catch {
        // Quarantine is added in Task 4; Task 3 only skips unreadable entries.
      }
    }
    return store;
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
}
