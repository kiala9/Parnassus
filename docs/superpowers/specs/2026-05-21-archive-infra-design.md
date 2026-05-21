# Archive Infrastructure — Design Spec

**Date**: 2026-05-21
**Subproject**: A
**Status**: Approved, ready for implementation plan
**Owner**: Muses core
**Related decisions**: `docs/subprojects.md` #6, #11

## 1. Problem

Muses 当前在两条路径上**有损丢弃**用户决策的关键证据：

1. **Reject 三路**（`pipeline.ts:355 / 491 / 654`）：`reject()` / `rejectConsolidation()` / `rejectBookBible()` 在 emit `proposal.lifecycle:rejected` 事件后立刻 `pendingX = undefined`——StatePatchProposal 完整 payload（包含 jsonDelta、diffView、rationale、generatedBy）**永久丢失**。decisions.jsonl 里只剩一条事件元数据，无法回看 user 拒掉的内容到底长什么样。

2. **Rewind 路径**（`pipeline.ts:676` → `fs-snapshot-store.ts:108-121`）：`FileSystemSnapshotStore.rewind(target)` 对所有 `chapter > target` 直接 `rmSync(dir, { recursive: true, force: true })`——**物理删除，不可逆**。如果 user rewind 后想看回旧版第 49 章的 truth.json 或正文，没有任何路径。

两条都违反 Muses 的核心承诺"不背后改稿 / 可见 diff / NoSilentFallback"——**承诺是相对未来，但对过去做了悄悄删除**。

## 2. Decision: Add Archive Layer

新增一个 `.swarm/archive/` 子树作为**写入侧的归档载体**，与 `decisions.jsonl` 索引层配合：

- decisions.jsonl 仍是事件索引（append-only，rewind 不动）
- `archive/` 是索引指向的**完整 payload 仓库**
- 两者通过新增的 `archivePath` 字段在 lifecycle event 上关联

**不引入第二份 INDEX 文件**——decisions.jsonl 已经做了事件索引，多一份就有 desync 风险。

## 3. Disk Layout

```
.swarm/archive/
├── rejected/
│   ├── chapter-proposal/<isoTimestamp>-<proposalId>.json
│   ├── consolidation/<isoTimestamp>-<proposalId>.json
│   └── book-bible/<isoTimestamp>-<proposalId>.json
└── rewound/
    └── <isoTimestamp>/
        ├── manifest.json
        └── chapters/
            ├── NNNN/              # 整目录 verbatim 移动
            │   ├── text.md
            │   ├── truth.json
            │   ├── extractor.json
            │   ├── llm-trace.jsonl
            │   └── meta.json
            └── ...
```

### Why this layout

- **类型分组**让 Parnassus UI 分独立视图渲染 rejected vs rewound
- **ISO 8601 时间戳前缀**字典序 = 时间序，零额外索引维护成本
- **rewound 整目录移动**用 `renameSync`，POSIX/NTFS 同盘原子操作，比 copy+delete 安全 5 倍
- ISO 时间戳示例：`2026-05-21T14-23-00`（用 `-` 代替 `:` 避免 Windows 文件名非法字符）

## 4. Archive Payload Schemas

### RejectedArchive

```ts
interface RejectedArchive {
  archive: {
    schemaVersion: 1;
    kind: "rejected";
    type: "chapter-proposal" | "consolidation" | "book-bible";
    archivedAt: string;             // ISO 8601
    decidedBy: string;
    reason: string;
  };
  proposal: StatePatchProposal;     // 完整原 payload（jsonDelta + diffView + rationale + generatedBy）
  context: {
    bookId: string;
    chapter: number;                // 0 for book-bible
    phaseAtReject: PipelinePhase;
  };
}
```

**Deliberately omitted**：
- `stateSnapshot`（下一章 truth.json 已有，冗存浪费 ~50KB/archive）
- LLM provenance（`proposal.generatedBy` 已带 prompt 版本 / model / agent）

### RewoundManifest

```ts
interface RewoundManifest {
  archive: {
    schemaVersion: 1;
    kind: "rewound";
    archivedAt: string;
    performedBy: string;
  };
  rewind: {
    targetChapter: number;
    droppedChapters: number[];      // e.g. [48, 49, 50]
  };
}
```

Chapter directories 整目录 verbatim 存进 `chapters/NNNN/`，**字节级与 rewind 前一致**——不重编码、不压缩。

## 5. New Module: ArchiveStore

```ts
// writing-core/src/archive/archive-store.ts

export interface ArchiveIndexEntry {
  kind: "rejected" | "rewound";
  type?: "chapter-proposal" | "consolidation" | "book-bible";
  archivedAt: string;
  proposalId?: string;              // present for rejected
  targetChapter?: number;           // present for rewound
  archivePath: string;              // absolute path on disk
}

export interface RejectedArchiveInput {
  type: "chapter-proposal" | "consolidation" | "book-bible";
  proposalId: string;
  decidedBy: string;
  reason: string;
  proposal: StatePatchProposal;
  context: {
    bookId: string;
    chapter: number;
    phaseAtReject: PipelinePhase;
  };
}

export interface RewoundArchiveInput {
  performedBy: string;
  targetChapter: number;
  droppedChapters: Array<{
    chapter: number;
    sourceDir: string;              // absolute path under .swarm/chapters/NNNN/
  }>;
}

export interface ArchiveStore {
  archiveRejectedProposal(input: RejectedArchiveInput): { archivePath: string };
  archiveRewoundChapters(input: RewoundArchiveInput): { archivePath: string };
  list(filter?: {
    kind?: "rejected" | "rewound";
    since?: string;                 // ISO 8601
    type?: "chapter-proposal" | "consolidation" | "book-bible";
  }): ArchiveIndexEntry[];
  read(archivePath: string): RejectedArchive | RewoundManifest;
}
```

Three implementations：
- `FileSystemArchiveStore(rootDir)` — 生产
- `InMemoryArchiveStore()` — 测试 fixture
- `NoopArchiveStore()` — 默认；caller 未 wire 归档时使用

## 6. Pipeline Integration

### Constructor

```ts
class Pipeline {
  constructor(opts: {
    // ... existing deps ...
    archiveStore?: ArchiveStore;
  }) {
    this.archiveStore = opts.archiveStore ?? new NoopArchiveStore();
  }
}
```

### Three reject methods

Each of `reject` / `rejectConsolidation` / `rejectBookBible` wraps current behavior with archive call before `pendingX = undefined`：

```ts
reject(reason: string, decidedBy = "user"): void {
  if (!this.pendingProposal) throw new Error(...);

  const { archivePath } = this.archiveStore.archiveRejectedProposal({
    type: "chapter-proposal",
    proposalId: this.pendingProposal.proposalId,
    decidedBy,
    reason,
    proposal: this.pendingProposal,
    context: {
      bookId: this.bookId,
      chapter: this.chapter(),
      phaseAtReject: this.sm.phase(),
    },
  });
  // throws on disk failure — pendingProposal NOT cleared, user can retry

  this.bus.emit({
    type: "proposal.lifecycle",
    // ... existing fields ...
    action: "rejected",
    archivePath,                    // ← NEW field
  });
  this.sm.transitionTo("failed", "user-reject");
  this.pendingProposal = undefined;
}
```

Same pattern for the other two reject paths（区别只在 `type` 字段 + `pendingX` 的引用）。

### rewind

```ts
rewind(targetChapter: number, performedBy = "user"): RuntimeState {
  // 1. Collect what would be dropped
  const toDrop = this.snapshotStore
    .list()
    .filter(s => s.chapter > targetChapter)
    .map(s => ({
      chapter: s.chapter,
      sourceDir: this.snapshotStore.dirOf(s.chapter)!,
    }));

  // 2. Move dirs into archive + write manifest (renameSync per dir)
  const { archivePath } = this.archiveStore.archiveRewoundChapters({
    performedBy,
    targetChapter,
    droppedChapters: toDrop,
  });
  // throws on disk failure — snapshot state untouched

  // 3. snapshotStore.rewind finds dirs gone; existsSync guard handles it,
  //    but in-memory snapshots Map still updates correctly
  const truthAtTarget = this.snapshotStore.rewind(targetChapter);
  if (!truthAtTarget) throw new Error(...);

  // 4. Reset state + emit
  this.state = truthAtTarget;
  this.pendingProposal = undefined;
  // ... other pending* = undefined ...

  this.bus.emit({
    type: "snapshot",
    // ... existing fields ...
    action: "rewound",
    targetChapter,
    archivePath,                    // ← NEW field
  });

  return truthAtTarget;
}
```

## 7. SnapshotStore Interface Extension

```ts
interface SnapshotStore {
  // ... existing methods ...
  dirOf(chapter: number): string | undefined;
}
```

- `InMemorySnapshotStore.dirOf` → 永远返回 `undefined`
- `FileSystemSnapshotStore.dirOf` → 返回 `<rootDir>/.swarm/chapters/<NNNN>` 如果 chapter 在 `this.snapshots`，否则 `undefined`

**Why expose this**：`Pipeline.rewind` 需要知道每个 chapter folder 的物理位置才能让 archive move 它。不暴露这个 accessor 的话 `Pipeline` 必须知道 snapshot-store 内部路径约定，破坏封装。

## 8. Event Schema Extensions

Add optional `archivePath` to two events:

```ts
// writing-contracts/src/events/proposal-lifecycle.ts
export const ProposalLifecycleEvent = z.object({
  type: z.literal("proposal.lifecycle"),
  // ... existing fields ...
  action: z.enum(["created", "approved", "rejected", "edited", "applied"]),
  archivePath: z.string().optional(),   // ← NEW，only present on rejected
});

// writing-contracts/src/events/snapshot.ts
export const SnapshotEvent = z.object({
  type: z.literal("snapshot"),
  // ... existing fields ...
  action: z.enum(["committed", "rewound"]),
  targetChapter: z.number().optional(),
  archivePath: z.string().optional(),   // ← NEW，only present on rewound
});
```

更新 `docs/events.schema.json`（Studio Consumer Contract，frozen at P1）——**新增 optional 字段是非破坏性 additive change**，不触发 contract 版本 bump。

## 9. Failure Mode Policy

**NoSilentFallback applies fully**（P2 #23 ESLint 规则强制）：

| Failure | Action |
|---|---|
| `archiveRejectedProposal` 写盘失败 | emit `degradation` event + throw；**pendingProposal 保持**，user 可重试 |
| `archiveRewoundChapters` 写盘 / move 失败 | emit `degradation` event + throw；**snapshot 状态未变**，user 可重试 |
| `archiveRewoundChapters` 中途部分 move 成功部分失败 | emit `degradation` event + throw，event payload 包含已 move / 未 move 列表；user 必须手动 inspect `.swarm/archive/rewound/<ts>/` 决定是否清理 |
| `list()` / `read()` 读盘失败 | throw raw error，工具返回包给 user |

**No swallowed failures.** 任何 catch-and-continue 路径违反 `no-silent-fallback` ESLint 规则。

## 10. New OmO Adapter Tools

### muses_list_archives

```ts
input: {
  kind?: "rejected" | "rewound";
  since?: string;
  type?: "chapter-proposal" | "consolidation" | "book-bible";
}
output: { archives: ArchiveIndexEntry[] }
```

枚举 `.swarm/archive/` 下归档项，可按 kind / since / type 过滤。返回的 `archivePath` 可直接喂回 `muses_show_archive`。

### muses_show_archive

```ts
input: { archivePath: string }
output: { content: RejectedArchive | RewoundManifest }
```

读单个归档。**Refuses path outside `.swarm/archive/`**（基本 path traversal 防护）。

### v1 故意不做的

- `muses_restore_chapter` — punt to v2；v1 user 手动 `cp -r .swarm/archive/rewound/<ts>/chapters/NNNN/ .swarm/chapters/NNNN/` 即可（每文件 = 完整目录，零 IO 风险）
- `muses_restore_proposal` — archive 是审计价值不是 re-execution；要"重提"就重跑上游 agent

## 11. Test Plan

~12 tests，分布：

| File | Tests |
|---|---|
| `writing-core/src/archive/archive-store.test.ts`（新） | 8 tests |
| `writing-core/src/pipeline/pipeline.test.ts`（追加） | 3 tests |
| `writing-core/src/snapshot/fs-snapshot-store.test.ts`（追加） | 1 test |

| Test | Asserts |
|---|---|
| `FileSystemArchiveStore.archiveRejectedProposal` writes file at expected path | layout convention |
| `FileSystemArchiveStore.archiveRewoundChapters` moves dirs + writes manifest | rename semantics + file presence |
| `Pipeline.reject` → archive write + lifecycle event 含 `archivePath` | integration（×3，每条 reject 一条） |
| `Pipeline.rewind` → archive move + snapshot event 含 `archivePath` | integration |
| Archive write failure → `degradation` event + throw，pending 状态未变 | failure mode（×2：reject 和 rewind） |
| `list` filter by kind / since / type | query correctness |
| `read` 拒绝 `.swarm/archive/` 外的路径 | security check |
| `FileSystemSnapshotStore.dirOf` 返回正确路径，`InMemorySnapshotStore.dirOf` 返 undefined | interface contract |

## 12. Risks and Open Questions

| Risk | Mitigation |
|---|---|
| `renameSync` 跨 drive 失败 | `.swarm/` 总在项目同盘，但 NTFS Junction 链接理论可能；测试断言 source/dest 同 `lstat.dev` |
| Archive 体积无界增长 | append-only，user 手清；与 decisions.jsonl 同语义 |
| Schema 演化 | `schemaVersion: 1` 锁住；未来新字段 = 新版本号 + migrator，**不在 v1 范围** |
| Parnassus 消费 events.schema.json 变化 | 新增 optional 字段非破坏性，contract 不 bump |

## 13. Acceptance Criteria

**自动**：`pnpm test` 通过新增的 12 个测试；`pnpm lint` 不触发 `no-silent-fallback`；`pnpm typecheck` 不报错。

**人工**：

1. 拒一个 chapter proposal → `.swarm/archive/rejected/chapter-proposal/<ts>-<id>.json` 存在 + 内容 = 原 proposal payload
2. 拒一个 book bible → `.swarm/archive/rejected/book-bible/<ts>-<id>.json` 存在
3. 拒一个 consolidation → `.swarm/archive/rejected/consolidation/<ts>-<id>.json` 存在
4. Rewind from 50 to 47 → `.swarm/archive/rewound/<ts>/chapters/{48,49,50}/` 整目录存在 + manifest.json 正确
5. `muses_list_archives({ kind: "rejected" })` 返回上述 3 条 entry
6. `muses_show_archive({ archivePath: "..." })` 返回完整 payload
7. `decisions.jsonl` 中所有 rejected / rewound 事件都有 `archivePath` 字段

## 14. Cost Estimate

| 模块 | 行数 |
|---|---|
| `ArchiveStore` interface + 3 impl | ~250 |
| Pipeline 集成（3 reject + rewind + 2 list/read） | ~80 |
| SnapshotStore.dirOf 扩展 | ~20 |
| Events schema 字段 | ~10 |
| 测试 | ~250 |
| **Total** | **~610 production + ~250 test ≈ 860 LOC** |

原 P3 brainstorm 时估 ~200 行 + ~10 测试；本次实地盘出来 ~3x，主要是 ArchiveStore interface 完整化 + 失败模式测试 + 跨 drive 防御。

仍是低风险开荒——纯落盘逻辑，无 LLM 调用，无新依赖。

---

## Appendix A: 不进 v1 的功能

- `muses_restore_chapter` / `muses_restore_proposal` 工具
- Archive 自动 GC / 压缩
- Schema migration framework
- Archive 内 full-text search

留待 v2 真用户提出需求后再设计。
