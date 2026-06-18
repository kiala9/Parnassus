import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  NodeSnapshotRecordSchema,
  type NodeSnapshotRecord,
  type OutlineSnapshotPayload,
  type SnapshotTrigger,
} from "@muses/writing-contracts";

export interface SnapshotRef {
  id: string;
  nodeId: string;
  version: number;
  label: string;
  trigger: SnapshotTrigger;
  protected: boolean;
  takenAt: string;
}

export interface SnapshotOptions {
  label: string;
  trigger: SnapshotTrigger;
  protected?: boolean;
}

const WIN_RESERVED = /[<>:"/\\|?*\x00-\x1f]/g;

function snapshotNodeStem(nodeId: string): string {
  const safe = nodeId.replace(WIN_RESERVED, "-");
  const hash = createHash("sha1").update(nodeId).digest("hex").slice(0, 8);
  return `${safe}-${hash}`;
}

export class OutlineSnapshotStore {
  private readonly records = new Map<string, Map<number, NodeSnapshotRecord>>();
  private readonly maxVersions = new Map<string, number>();

  private constructor(private readonly bookRoot: string) {}

  static load(bookRoot: string): OutlineSnapshotStore {
    const store = new OutlineSnapshotStore(bookRoot);
    const root = store.rootDir();
    if (!existsSync(root)) {
      return store;
    }

    for (const dirName of readdirSync(root)) {
      if (dirName === ".corrupt") {
        continue;
      }
      const dir = join(root, dirName);
      if (!existsSync(dir)) {
        continue;
      }
      for (const fileName of readdirSync(dir)) {
        if (!fileName.endsWith(".json")) {
          continue;
        }
        try {
          const raw = readFileSync(join(dir, fileName), "utf-8");
          const parsed = NodeSnapshotRecordSchema.safeParse(JSON.parse(raw));
          if (parsed.success) {
            store.put(parsed.data);
          } else {
            store.quarantine(dirName, fileName);
          }
        } catch {
          store.quarantine(dirName, fileName);
        }
      }
    }

    return store;
  }

  snapshot(nodeId: string, payload: OutlineSnapshotPayload, opts: SnapshotOptions): NodeSnapshotRecord {
    const version = (this.maxVersions.get(nodeId) ?? 0) + 1;
    const candidate = NodeSnapshotRecordSchema.parse({
      id: randomUUID(),
      ownerKind: "node",
      ownerId: nodeId,
      version,
      label: opts.label,
      trigger: opts.trigger,
      protected: opts.protected ?? false,
      takenAt: new Date().toISOString(),
      payload,
    });

    this.writeAtomic(candidate);
    this.put(candidate);
    return candidate;
  }

  list(nodeId: string): SnapshotRef[] {
    return [...(this.records.get(nodeId)?.values() ?? [])]
      .sort((a, b) => a.version - b.version)
      .map((record) => ({
        id: record.id,
        nodeId: record.ownerId,
        version: record.version,
        label: record.label,
        trigger: record.trigger,
        protected: record.protected,
        takenAt: record.takenAt,
      }));
  }

  read(nodeId: string, version: number): NodeSnapshotRecord | null {
    return this.records.get(nodeId)?.get(version) ?? null;
  }

  dropHistory(nodeId: string): void {
    this.records.delete(nodeId);
    this.maxVersions.delete(nodeId);
    const dir = this.nodeDir(nodeId);
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  private rootDir(): string {
    return join(this.bookRoot, ".swarm", "outline-snapshots");
  }

  private nodeDir(nodeId: string): string {
    return join(this.rootDir(), snapshotNodeStem(nodeId));
  }

  private put(record: NodeSnapshotRecord): void {
    const byVersion = this.records.get(record.ownerId) ?? new Map<number, NodeSnapshotRecord>();
    byVersion.set(record.version, record);
    this.records.set(record.ownerId, byVersion);
    this.maxVersions.set(record.ownerId, Math.max(this.maxVersions.get(record.ownerId) ?? 0, record.version));
  }

  private writeAtomic(record: NodeSnapshotRecord): void {
    const dir = this.nodeDir(record.ownerId);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${record.version}.json`);
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(record, null, 2), "utf-8");
    renameSync(tmp, file);
  }

  private quarantine(dirName: string, fileName: string): void {
    const corruptDir = join(this.rootDir(), ".corrupt", dirName);
    mkdirSync(corruptDir, { recursive: true });
    renameSync(join(this.rootDir(), dirName, fileName), join(corruptDir, fileName));
  }
}
