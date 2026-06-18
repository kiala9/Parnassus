# P8-2 Codex — 正式设计 Spec

> 状态：design（sumi 已拍板 5 决策 + 7 条 hard requirements 已纳入；2026-06-18 r2 纳入 bela 数据层审 #5270 的 9 条合同闭合修正）
> 日期：2026-06-18
> 来源：tuna（架构）+ bela（数据迁移）+ meme（B 桶映射）三方探索，sumi 决策
> 上游：`docs/superpowers/specs/2026-06-18-p8-2-codex-brainstorm-draft.md`、umbrella `2026-06-08-p8-book-2.0-design.md` §2.2/§4
> 评审：完成后交 bela 审数据层；前端/Workflow 终审闸 tuna

---

## sumi 决策（锁定）

1. **角色身份锚 → B（Codex 本体）**：Codex 拥有角色全貌（身份+深度），`RuntimeState.characters` 变为投影，过渡期用 `projectCodexToRuntimeState()` 让旧消费者无感。
2. **存储 → per-entry 文件**：`<bookRoot>/.swarm/codex/<id>.json`，每条目一文件 + 内存索引（远期 graph wiki）。
3. **CheatState 进度 → 留 RuntimeState**：`currentLevel`/`lastUsedChapter` 不进 book-level Codex。
4. **Glossary 泛型 kind → 纳入 v1**：作为结构化之外的逃生舱。
5. **编辑器 UX → Modal**：Scratchpad Codex tab 轻量速览，点条目开全屏 Modal 结构化编辑。

## Hard Requirements 索引

| HR | 主题 | 落在本 spec |
|----|------|-------------|
| HR1 | 字段 ownership map + delta 路由 | §3 |
| HR2 | ID sanitize（Windows 冒号坑） | §4.2 |
| HR3 | per-entry 一致性 + 引用完整性 | §4.3 |
| HR4 | entryVersion 历史机制 | §5 |
| HR5 | `bookBible.roles` 归属 + 迁移 | §7 |
| HR6 | Modal dirty guard + dead-control | §9.3 |
| HR7 | 内存索引 | §4.4 |

---

## 1. Scope + 非目标

### 1.1 做什么（P8-2 v1 边界）

- 定义 `CodexEntry` 判别联合 schema（信封 + `character`/`hook`/`secret`/`world_rule`/`cheat`/`glossary` 六 kind），落 `packages/writing-contracts/src/codex.ts`。
- 实现 per-entry `CodexStore`（`packages/writing-core/src/codex/`）：CRUD + 内存索引 + 原子写 + 版本历史 + 引用完整性。
- 字段 ownership map + delta 路由：把 reconciler/extractor/watchdog 的 `characterOps`/`hookOps` 拆分写 Codex（身份+深度）vs RuntimeState（运行时动态）。
- 迁移：`seedCodexFromRuntime()`（首开触发、非破坏、幂等）+ `projectCodexToRuntimeState()`（旧消费者无感投影）。
- Pipeline 读路径：`ContextSourceKind` 扩 `'codex'`，`compileContext` 增 codex 层 + reveal 门控统一过滤，Composer/Auditor/Planner 消费。
- IPC：`codex:*` CRUD channels + `event:codex-changed`。
- Renderer：Scratchpad `CodexTab` 速览 + `CodexEntryModal` 结构化编辑（dirty guard）。
- `OutlineNode` 扩展：`openingScore` + `selfCheck`（章节绑定，不归 Codex）。

### 1.2 非目标（v1 不做）

- **不迁 `secrets[]`**：已自成 fair-play ledger + 专用消费（`renderSecretsForWriter`/`renderSecretsForAuditor`），P8-2 保留在 RuntimeState；`secret` kind 仅作 schema 预留，迁移留后续。
- **不迁** `bookBible.storyFrame`/`volumeMap`、`summaries[]`、`temporalFacts[]`、`tasteRules[]`：留 RuntimeState（umbrella §6：summaries 由 P8-1/P8-5 迁 OutlineNode；taste 走 PM-5b）。
- **不删 `bookBible.roles`**：迁移后 deprecate-not-delete（见 §7，HR5）。
- **不做 graph wiki 可视化**：per-entry 存储为其铺路，但关系图 UI 留后续子项目。
- **不加 `location`/`faction`/`item`/`story_frame`/`volume_arc` 等 kind**：umbrella §5 的扩展集留后续；v1 用 `glossary` 逃生舱兜底松散词条。
- **不新建检索/排序引擎**：复用 PM-2 retrieval；Codex 走 longTerm 层选择 + 实体匹配，不进 reranker。

---

## 2. CodexEntry Schema

> 落 `packages/writing-contracts/src/codex.ts`，实现用 `zod`（`z.object` + `z.discriminatedUnion("kind", [...])`）镜像现有 `CharacterSchema`（state.ts:41-55）写法。下列 TS interface 为权威类型契约（可编译），zod schema 一一对应。

### 2.1 统一信封（闭合 outline 既有 codexLinks 引用）

```typescript
// 闭合 outline.ts 既有 dormant 槽：OutlineCodexLink(entryId/resolvedName/
// entryVersion/revealChapter/visibilityRange)、Beat.codexLinkIds、
// OutlineDocument.codexLinks、UsedContext.codexEntryIds
export type CodexKind =
  | 'character'
  | 'hook'
  | 'secret'
  | 'world_rule'
  | 'cheat'
  | 'glossary';

export type CodexEntryStatus = 'draft' | 'active' | 'archived';
export type CodexEntrySource = 'manual' | 'extracted' | 'migrated';

export interface CodexLink {
  targetId: string;          // 另一条目的逻辑 id
  role: string;              // 关系语义（free-form v1）
  note?: string;
}

export interface BaseCodexEntry {
  id: string;                // 逻辑 id，闭合 OutlineCodexLink.entryId；格式见 §4.1
  kind: CodexKind;
  name: string;              // 闭合 OutlineCodexLink.resolvedName 源
  version: number;           // 闭合 OutlineCodexLink.entryVersion；单调递增（§5）
  aliases: string[];         // default []
  tags: string[];            // default []
  status: CodexEntryStatus;  // default 'active'
  revealChapter?: number;    // 闭合 OutlineCodexLink.revealChapter（剧透门控，§6.2）
  visibilityRange?: [number, number];
  description?: string;      // 主描述 markdown
  notes?: string;
  links: CodexLink[];        // default []
  source: CodexEntrySource;  // default 'manual'
  sourceChapter?: number;
  legacyKeys: string[];      // default []；迁移映射，如 'characters/<id>'（= deltaSliceKeys 产出）
  createdAt: string;         // ISO 8601
  updatedAt: string;         // ISO 8601
}
```

> **entryVersion 边界（bela-B1）**：`version: number` 是 Codex 权威类型。outline 既有 `OutlineCodexLinkSchema.entryVersion` 是 `z.string().optional()`（`packages/writing-contracts/src/outline.ts:62-70`）。v1 **不迁 outline schema**（属 P8-1 域 + 需迁移既有 OutlineDocument），改由**链接写入层**做 `entryVersion = String(entry.version)`、读取层 `Number(link.entryVersion)`。验收：链接层显式 String/Number 转换,outline 合约不动。

### 2.2 判别联合（per-kind typed data）

```typescript
export type CodexEntry =
  | CharacterCodexEntry
  | HookCodexEntry
  | SecretCodexEntry
  | WorldRuleCodexEntry
  | CheatCodexEntry
  | GlossaryCodexEntry;

// ── 角色（B1 深度 + B3 语音）──
export type CharacterRole =
  | 'protagonist' | 'antagonist' | 'ally' | 'minor' | 'mentioned';

export interface CharacterVoice {
  catchphrases?: string[];
  dialectHints?: string[];
  forbiddenWords?: string[];                       // auditor prose-surface 读它查 OOC
  sentenceLength?: 'short' | 'medium' | 'long' | 'mixed';
  formalityLevel?: 1 | 2 | 3 | 4 | 5;
}

export interface CharacterGrowthArc {
  initialFlaw: string;
  currentStage: string;
  milestoneChapters: number[];                     // default []
}

export interface CharacterCodexData {
  role: CharacterRole;
  contrastDetail?: string;
  // B1
  motivation?: { surface: string; hidden: string };
  weaknesses?: string[];
  blindSpots?: string[];
  quirkAllowlist?: string[];                        // 口癖白名单
  signatureTics?: string[];
  // B3
  voice?: CharacterVoice;
  // 成长弧
  growthArc?: CharacterGrowthArc;
  // 迁移兼容：保留旧 bookBible.roles prose 片段（archival，§7/HR5）
  legacyRoleContent?: string;
}
export interface CharacterCodexEntry extends BaseCodexEntry {
  kind: 'character';
  data: CharacterCodexData;
}

// ── 世界规则（B2 worldLimits）──
export interface WorldRuleCodexData {
  ruleType: 'power_ceiling' | 'cost_rule' | 'prohibition' | 'genre_contract' | 'general';
  scope: 'universal' | 'regional' | 'factional';
  constraints: string[];                           // default []
  forbiddenAbilities?: string[];
  raw?: string;                                    // 迁移自 bookBible.bookRules 原文兜底
}
export interface WorldRuleCodexEntry extends BaseCodexEntry {
  kind: 'world_rule';
  data: WorldRuleCodexData;
}

// ── 金手指定义（B4，仅蓝图；进度留 RuntimeState，§3）──
export interface CheatCodexData {
  cheatType: 'system' | 'innate' | 'acquired' | 'bestowed';
  maxLevel: number;
  abilities: string[];                             // 蓝图级能力列表
  usageConstraints: string[];                      // default []
  sideEffects?: string[];
}
export interface CheatCodexEntry extends BaseCodexEntry {
  kind: 'cheat';
  data: CheatCodexData;
}

// ── 伏笔（Codex 持定义；status/lastAdvancedChapter 留 RuntimeState，§3）──
export type HookStatus =
  | 'planted' | 'progressing' | 'pressured' | 'near_payoff' | 'resolved' | 'deferred';
export interface HookCodexData {
  description: string;
  type: string;                                    // default 'mystery'
  startChapter: number;
  expectedPayoff?: string;
  payoffTiming?: 'immediate' | 'near-term' | 'mid-arc' | 'slow-burn' | 'endgame';
  promoted?: boolean;
  coreHook?: boolean;
  dependsOn?: string[];
}
export interface HookCodexEntry extends BaseCodexEntry {
  kind: 'hook';
  data: HookCodexData;
}

// ── 秘密（schema 预留；v1 不迁，仍由 RuntimeState.secrets[] 权威）──
export interface SecretCodexData {
  text: string;
  secretKind: 'culprit' | 'trick' | 'motive' | 'identity' | 'other';
  status: 'hidden' | 'revealed' | 'retracted';
  clues: Array<{ id: string; text: string; plantedChapter: number; misleading?: boolean }>;
}
export interface SecretCodexEntry extends BaseCodexEntry {
  kind: 'secret';
  data: SecretCodexData;
}

// ── 泛型词条（逃生舱，决策④）──
export interface GlossaryCodexEntry extends BaseCodexEntry {
  kind: 'glossary';
  data: { fields: Record<string, string> };
}
```

### 2.3 输入类型（CRUD 用，省略服务端生成字段）

```typescript
// upsert 入参：store-default/server-generated 字段必须先全部 Omit 掉，再用
// Partial<Pick<...>> 加回 —— 交叉类型不会把左边 required 字段变 optional
// （bela-B5 r3，已 tsc --strict 验证可编译且保留判别联合）。
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

type CodexEntryDefaultedBaseKey =
  | 'id' | 'version' | 'createdAt' | 'updatedAt' | 'links'
  | 'aliases' | 'tags' | 'legacyKeys' | 'status' | 'source';

export type CodexEntryInput =
  DistributiveOmit<CodexEntry, CodexEntryDefaultedBaseKey>
  & Partial<Pick<BaseCodexEntry,
      'id' | 'links' | 'aliases' | 'tags' | 'legacyKeys' | 'status' | 'source'>>;
// 注：data 内 “default []” 字段（world_rule.constraints、cheat.usageConstraints 等）
// 若也要在 input 层可省略，需另做 per-kind input data schema；本 spec v1 不放开。
```

---

## 3. 字段 Ownership Map + Delta 路由（HR1）

### 3.1 问题陈述

reconciler / extractor / reconciler-watchdog 是 `characters[]`/`hooks[]` 的**写方**：产出 `RuntimeStateDelta`（`characterOps.upsert/remove`、`hookOps.upsert/resolve/defer/mention`，state.ts:649-674），经 `applyDelta`（`packages/writing-core/src/diff/apply-delta.ts:25`）写入 `RuntimeState`。决策①后 Codex 持身份+深度权威、`characters[]` 变投影 —— 若不路由，reconciler 的身份发现会被下次投影覆盖丢失，或动态写入与投影互踩。

### 3.2 Ownership Map（权威表，character + hook + cheat）

```typescript
export type FieldOwner = 'codex' | 'runtime';

// 投影后 Character 的字段归属（投影类型 = 旧 CharacterSchema 形状）
export const CHARACTER_FIELD_OWNERSHIP = {
  id:              'codex',   // 身份锚（决策①）
  name:            'codex',
  role:            'codex',
  aliases:         'codex',
  tags:            'codex',
  contrastDetail:  'codex',   // → CharacterCodexData.contrastDetail
  // 运行时动态：reconciler 每章更新，留 RuntimeState
  currentLocation: 'runtime',
  currentState:    'runtime',
  knownInfo:       'runtime',
  unknownInfo:     'runtime',
} as const satisfies Record<string, FieldOwner>;

export const HOOK_FIELD_OWNERSHIP = {
  id:                 'codex',
  description:        'codex',
  type:               'codex',
  startChapter:       'codex',
  expectedPayoff:     'codex',
  payoffTiming:       'codex',
  promoted:           'codex',
  coreHook:           'codex',
  dependsOn:          'codex',
  // 生命周期动态：留 RuntimeState
  status:             'runtime',
  lastAdvancedChapter:'runtime',
  notes:              'runtime',
} as const satisfies Record<string, FieldOwner>;

// cheat：定义进 Codex，进度（决策③）留 RuntimeState 的独立分片
export interface CheatProgress {
  cheatId: string;            // = CheatCodexEntry.id
  currentLevel: number;
  lastUsedChapter?: number;
}
```

`CheatProgress[]` 作为 `RuntimeState` 新分片 `cheatProgress`（`state.ts` 加 `CheatProgressSchema`，同步 `RuntimeStateSchema` + `emptyRuntimeState` 默认 `[]`），由 pipeline/reconciler 写，不进 Codex。

### 3.3 Delta 路由器

```typescript
// packages/writing-core/src/codex/route-delta.ts
export interface RoutedDelta {
  codexOps: CodexOp[];             // approve 后写 CodexStore（身份+深度增量）
  runtimeDelta: RuntimeStateDelta; // 仍走现有 applyDelta（见下「完整投影」约束）
}

// bela-B3：patch 必须能写 base 字段（name/aliases/tags/status/reveal*），
// 不能只 Partial<...Data>（CharacterCodexData 无 name/aliases/tags）。
export type CodexEntryPatch =
  | { kind: 'character';
      base?: Partial<Pick<BaseCodexEntry,
        'name' | 'aliases' | 'tags' | 'status' | 'revealChapter' | 'visibilityRange'>>;
      data?: Partial<CharacterCodexData> }
  | { kind: 'hook';
      base?: Partial<Pick<BaseCodexEntry,
        'name' | 'aliases' | 'tags' | 'status' | 'revealChapter' | 'visibilityRange'>>;
      data?: Partial<HookCodexData> };

export type CodexOp =
  | { type: 'upsert'; entry: CodexEntryInput }
  | { type: 'patch'; id: string; patch: CodexEntryPatch }
  | { type: 'archive'; id: string };

export function routeDelta(
  delta: RuntimeStateDelta,
  store: CodexStore,               // 需读当前 Codex 以合成完整投影（见下）
): RoutedDelta;
```

**runtimeDelta 完整投影约束（bela-B2）**：现有 `CharacterOpsSchema.upsert = z.array(CharacterSchema)`（`state.ts:518-521`）、`HookOpsSchema.upsert = z.array(HookSchema)`（`state.ts:511-516`）要求**完整** Character/Hook（id/name/role；id/description/status/startChapter/lastAdvancedChapter/expectedPayoff/payoffTiming），`applyDelta`（`apply-delta.ts:98-114`）直接整条替换。故「仅动态字段的 upsert」不合法。采纳 bela 方案 B：route 后 `runtimeDelta` 的 upsert 是**完整投影后的 Character/Hook** —— codex-owned 字段取自 Codex（applyOps 后的最新值），runtime-owned 字段取自传入 delta。`applyDelta`/`diffView`/slice-key 全不改。

**characters[]/hooks[] 定位**：是 runtime-owned 字段的**持久家** + codex-owned 字段的**可刷新缓存**（非编辑权威）。codex-owned 字段只能经 Codex 编辑；对 characters[] 里 codex-owned 字段的「权威写」不允许 —— 投影/route 只把它们当缓存刷新。

路由规则：

- `characterOps.upsert[c]` → 按 `CHARACTER_FIELD_OWNERSHIP` 拆：codex 字段（name/aliases/tags + data.role/contrastDetail）→ `CodexOp.patch`（`{kind:'character', base, data}`，按 `codex:character:<c.id>` 定位）；完整 runtime upsert 进 `runtimeDelta.characterOps.upsert`（codex 字段取 applyOps 后 Codex 值、runtime 字段取传入值）。
- `characterOps.remove[id]` → `CodexOp.archive`（status='archived'，**不物理删**，保引用完整性）+ `runtimeDelta.characterOps.remove` 清缓存。
- `hookOps.upsert` 同理拆；`hookOps.resolve/defer/mention` 纯生命周期 → 全留 `runtimeDelta.hookOps`。

**审批门承载（bela-B4，修正错误引用）**：
- `StatePatchProposalSchema`（`packages/writing-contracts/src/proposal.ts:146-166`，现仅 `jsonDelta/diffView/rationale/.../editedDelta`）**新增** `codexOps?: CodexOp[]`。
- `Pipeline.approve()`（`packages/writing-core/src/pipeline/pipeline.ts:2686-2688`，现仅 `applyDelta(this.state, jsonDelta)`）改为：① `CodexStore.applyOps(codexOps)`（version bump，source='extracted'）→ ② 用最新 Codex 合成完整 `runtimeDelta` → ③ `applyDelta` → ④ `projectCodexToRuntimeState` 刷新缓存。
- 复用同一审批 UI（reconciler 的身份发现仍经用户 approve）。〔原稿误引 `state.ts:638` —— 那是 `SummaryConsolidationSchema` 注释（`state.ts:634-640`），与 codex 无关，已删。〕

**preview vs approve 时序（bela-r3，硬约束）**：`routeDelta` **不得 mutate CodexStore**。proposal 创建期的 `runtimeDelta` 由**纯预览**算出 —— `previewEntries = previewApplyCodexOps(store.entries(), codexOps)`（纯函数，不落盘），codex-owned 字段取自 preview。approve 时在 `CodexStore.applyOps` **之后**、`applyDelta` **之前**用已提交的 store **重算** `runtimeDelta`。测试断言：① `routeDelta` 调用后 store 不变；② approve 重算结果与 proposal 期 preview 一致。

### 3.4 投影

```typescript
// packages/writing-core/src/codex/project.ts
export function projectCodexToRuntimeState(
  codex: readonly CodexEntry[],
  runtime: Pick<RuntimeState, 'characters' | 'hooks' | 'cheatProgress'>,
): { characters: Character[]; hooks: Hook[] };
```

- 按 id（codex 逻辑 id ↔ `legacyKeys`/确定性 id）join：Codex 提供权威身份+深度，`runtime.characters/hooks` 提供 runtime-owned 动态字段，合成旧 `CharacterSchema`/`HookSchema` 形状供现有消费者（Composer/Writer/Auditor）**无感**读取。
- **投影默认值（bela-M6，hand-authored 条目无 runtime 行时）**：
  - hook：`status='planted'`、`lastAdvancedChapter = data.startChapter`、`expectedPayoff = data.expectedPayoff ?? ''`、`payoffTiming = data.payoffTiming ?? 'near-term'`（Codex 侧保持 optional，缺失在投影补默认以满足旧 `HookSchema` 必填）。
  - character：runtime 缺失时 `currentLocation/currentState = undefined`、`knownInfo/unknownInfo = []`。
- **缓存/权威不变量**：`characters[]/hooks[]` 里 codex-owned 字段是缓存，每次投影由 Codex 刷新；runtime-owned 字段以 RuntimeState 为权威并保留。投影触发：`event:codex-changed`、章节加载、pipeline 启动。
- 等价测试（§11，S2 gate）：迁移前后投影对旧消费者**等价**（身份 round-trip + 动态保留 + 默认值合法性）。

---

## 4. 存储设计（per-entry，决策②）

### 4.1 布局 + 逻辑 ID

```
<bookRoot>/.swarm/
  codex/
    <safeName>.json          # 每条目一文件（live）
    .history/<safeName>/<version>.json   # 版本历史（§5/HR4）
    .corrupt/<safeName>.json # 坏条目隔离（§4.3）
  outline.json               # P8-1 已有
  book.json                  # 不变
  chapters/<NNNN>/truth.json # 不变；codex 不进 per-chapter 快照
```

逻辑 id 确定性格式：`codex:<kind>:<uuid>`（迁移时 `codex:character:<character.id>` 闭合 codexLinks）。**codex.json 不进 `truth.json` 快照树** —— Codex 是 book-level 作者数据，时间维度靠 `revealChapter` 门控（§6.2），不随章节快照。

### 4.2 ID Sanitize（HR2 — Windows 冒号坑）

逻辑 id 含冒号（`codex:character:...`），**冒号在 Windows 文件名非法**（项目跑 `/mnt/e` Windows，参见 CLAUDE.md 编码坑历史）。磁盘文件名必须 sanitize；逻辑 id 仍存在文件内 `entry.id`、用于 codexLinks。

```typescript
// packages/writing-core/src/codex/fs-codex-store.ts
const WIN_RESERVED = /[<>:"/\\|?*\x00-\x1f]/g;
export function codexEntryFilename(id: string): string {
  const safe = id.replace(WIN_RESERVED, '-');   // codex:character:abc → codex-character-abc
  return `${safe}.json`;
}
```

- 权威 id 在文件 `id` 字段；内存索引（§4.4）以**逻辑 id** 为 key、值含 `filename`。
- sanitize 后碰撞（罕见）→ 追加短 hash 后缀，索引仍以逻辑 id 唯一。

### 4.3 一致性 + 引用完整性（HR3）

- **目录为准、索引为 cache**：`CodexStore` load 时扫 `.swarm/codex/*.json` 重建索引（rebuild-from-dir），抗 git merge / 手改导致的索引漂移。
- **原子写**：写 `<file>.tmp` 后 `fs.renameSync(tmp, file)`（强于现 snapshot store 的 `writeFileSync`，防半写损坏）。
- **坏条目隔离**：load 时逐文件 zod parse，失败者 `move → .swarm/codex/.corrupt/` + log warn，**不整体崩** Codex（mirror 现有容错风格）。
- **引用完整性**（bela-r3，区分 link-id vs entry-id）：`CodexLink.targetId`、`OutlineDocument.codexLinks[].entryId`、`UsedContext.codexEntryIds` **引用 codex entry id**；`Beat.codexLinkIds` **引用 outline link id**，完整性检查须经 `OutlineDocument.codexLinks[linkId].entryId` 间接校验（同 §6.2 解析链）。

```typescript
export interface CodexIntegrityReport {
  danglingLinks: Array<{ from: string; targetId: string; where: 'codex' | 'outline' }>;
  orphanEntries: string[];      // status='archived' 且无任何引用
}
export function checkCodexIntegrity(
  store: CodexStore, outline: OutlineDocument,
): CodexIntegrityReport;
```

删除流程（bela-M8，分层）：`CodexStore.delete` **仅做本体删除 + 返回 Codex 内链 dangling**（不读 outline）；**outline-aware 完整性检查在 IPC/service 层**（`codex-handlers` 同时持 CodexStore + OutlineStore）调 `checkCodexIntegrity(store, outline)`。`codex:delete` 默认 **archive 不物理删**；物理删前由 service 层跑完整性检查，有 dangling 则 IPC 返回 `report` 让 Renderer 警示，不静默断链。参考 `outline-manager.ts` 删节点 filter `codexLinks` 的先例。

### 4.4 内存索引（HR7）

```typescript
export interface CodexIndexEntry {
  id: string; filename: string; kind: CodexKind; name: string; version: number;
}
export interface CodexIndex {
  byId: Map<string, CodexIndexEntry>;
  byKind: Map<CodexKind, string[]>;       // kind → id[]
  byName: Map<string, string[]>;          // name/alias → id[]（bela-M9：一对多，防重名/别名被覆盖）
}
export class CodexStore {
  static load(bookRoot: string): CodexStore;          // rebuild-from-dir
  list(): CodexEntry[];
  get(id: string): CodexEntry | null;
  byKind(kind: CodexKind): CodexEntry[];
  // bela-M9：多命中返回全部；调用方按 kind/active status 排序或报 ambiguous diagnostic
  resolveName(nameOrAlias: string): CodexEntry[];
  upsert(input: CodexEntryInput): CodexEntry;         // version bump + history snapshot（§5）
  applyOps(ops: CodexOp[]): CodexEntry[];             // routeDelta 审批后调用
  archive(id: string): void;
  // bela-M8：store 层只做本体删除 + 返回 Codex 内链 dangling，不读 outline
  delete(id: string): { deleted: boolean; internalDangling: string[] };
  history(id: string): CodexEntryVersionRef[];
}
```

索引随 CRUD 增量更新；以目录为单一事实源。

---

## 5. entryVersion 历史机制（HR4）

**方案锁定：per-entry 历史文件**（镜像现有 `chapters/<NNNN>/history/` 的 text.md 历史先例，`fs-snapshot-store.ts`）。

- `version` 单调递增整数，从 1 起。
- `CodexStore.upsert`：bump 前把**当前 live 文件**快照到 `.swarm/codex/.history/<safeName>/<oldVersion>.json`，再原子写新 live 文件（`version = old + 1`）。
- `history(id)` 列 `.history/<safeName>/` 下版本：

```typescript
export interface CodexEntryVersionRef {
  id: string; version: number; updatedAt: string; path: string;
}
```

- 不在 live 文件内嵌 versions 数组（避免膨胀）；历史可独立清理。`OutlineCodexLink.entryVersion` 引用某次快照版本以做"按当时设定"回溯。

---

## 6. Pipeline 消费路径

### 6.1 ContextSourceKind 扩展

`packages/writing-contracts/src/context.ts`：`ContextSourceKind` 加 `'codex'`（现：`bible|summary|hook|character|fact`）。`ContextItem.sourceId` 格式 `codex/<kind>/<id>`。

### 6.2 compileContext + reveal 门控（统一过滤）

`packages/writing-core/src/memory/compile.ts` 增 `buildCodexLayer`：

```typescript
function buildCodexLayer(
  codex: readonly CodexEntry[],
  plan: PlannerOutput,
  atChapter: number,
): ContextItem[];
```

- 选择（bela-M7，link-id ≠ entry-id）：`Beat.codexLinkIds[]` 是 **link id** → 经 `OutlineDocument.codexLinks[linkId].entryId` 解析出 entry id → `CodexStore.get(entryId)`；`UsedContext.codexEntryIds[]` **本身即 entry id**，直接 `get`。再并入 `plan` 实体（planEntityIds）命中的条目。
- **reveal 门控（compile 期统一）**：过滤掉 `revealChapter > atChapter` 或 `visibilityRange` 不含 `atChapter` 的条目 —— 单点过滤，不散落各 agent（sumi 决策⑦同源）。
- 产出为 `longTerm` 层 `ContextItem`（与 bible/character 同档优先级）。

### 6.3 各 agent 消费

- **Composer**（`composer.ts`）：新 helper `renderCodexForWriter(entries)`（`packages/writing-core/src/memory/codex-render.ts`，镜像 `renderSecretsForWriter`/`renderTasteSpec`）→ `contextPackage.relevantCharacters` 改为携带 Codex 深度字段（voice/motivation），新增 `relevantWorldRules`/`relevantCheats`。投影后旧字段仍在，向后兼容。
- **Auditor**（`auditor.ts:562` `buildModuleTail`）：prose-surface 读 `voice.forbiddenWords` 查 OOC（新 `renderCodexVoiceForAuditor`）；fair-play 走 reveal 门控；structural 读 `world_rule.constraints`/`forbiddenAbilities` 作越界检查。
- **Planner**（`planner.ts`）：`PlannerInput` 增 `codexConstraints?: string`（由 `planner-context.ts` 注入 worldLimits/genre_contract），作为规划约束。

---

## 7. 迁移策略（HR5）

### 7.1 首开触发 + 非破坏 + 幂等

```typescript
// packages/writing-core/src/codex/seed.ts
export function seedCodexFromRuntime(
  state: RuntimeState, store: CodexStore,
): { seeded: number };
```

1. 用户首次打开 Codex 面板 → IPC `codex:seed` 触发（书级一次）。
2. `characters[]` → 播种 `CharacterCodexEntry`：身份（id/name/role/aliases/contrastDetail）填入，深度字段留空待作者填；`legacyKeys=['characters/<id>']`；`source='migrated'`；id=`codex:character:<character.id>`。
3. `bookBible.bookRules` → best-effort 解析为 `WorldRuleCodexEntry`，原文存 `data.raw` 兜底。
4. `hooks[]` → 播种 `HookCodexEntry`（定义字段）；动态（status/lastAdvancedChapter）留 RuntimeState。
5. **不删 RuntimeState 任何数据**；pipeline 继续读投影。
6. **幂等**：按确定性 id 跳过已播种条目，可重复安全调用。

### 7.2 bookBible.roles 归属（HR5）

- 迁移后 `bookBible.roles`（prose）**deprecate-not-delete**：原文保留（rollback 安全），但**不再注入 Writer**。
- 切换闸：`RuntimeState` 增 `codexSeeded?: boolean`（书级，同步 `RuntimeStateSchema` + `emptyRuntimeState` 默认 falsy）。`codexSeeded === true` 后，Composer 的 Writer 角色来源**从 `parseRoles(bookBible.roles)` 切到 Codex character 渲染**，避免 roles + codex 双注入。
- 未播种的旧书 `codexSeeded` 缺省 falsy → 维持旧 roles 路径，零行为变化，直到用户首开 Codex。

### 7.3 投影回桥

`projectCodexToRuntimeState`（§3.4）是迁移的对称面：旧消费者读投影。S2 等价测试是迁移验收门（§11）。

---

## 8. IPC Contract

`packages/desktop/shared/ipc-contract.ts`（镜像 `outline:*`/`session:*` 命名）：

```typescript
// 请求 map 增项
'codex:list':      { bookId: string }
'codex:read':      { bookId: string; id: string }
'codex:upsert':    { bookId: string; entry: CodexEntryInput }
'codex:delete':    { bookId: string; id: string }
'codex:history':   { bookId: string; id: string }
'codex:seed':      { bookId: string }
'codex:integrity': { bookId: string }

// 响应 map 增项
'codex:list':      CodexEntry[]
'codex:read':      CodexEntry | null
'codex:upsert':    CodexEntry            // 含 bump 后 version
'codex:delete':    { deleted: boolean; report: CodexIntegrityReport }
'codex:history':   CodexEntryVersionRef[]
'codex:seed':      { seeded: number }
'codex:integrity': CodexIntegrityReport

// 事件（镜像 event:outliner-*）
'event:codex-changed': { bookId: string; id?: string; reason: 'upsert' | 'delete' | 'seed' }
```

- Handlers：新 `packages/desktop/main/ipc/codex-handlers.ts`（镜像 `pipeline-handlers.ts` 风格），注册进 IPC 表。
- Preload：`window.muses.codex.{ list, read, upsert, delete, history, seed, integrity, onChange }`（`onChange` 订阅 `event:codex-changed`，返回 unsubscribe disposer，同 `onOutlinerComplete` 模式）。

---

## 9. Renderer 设计（决策⑤ Modal）

### 9.1 useCodex hook

`packages/desktop/renderer/src/components/canvas/outline-workshop/hooks/useCodex.ts`（镜像 `useOutline`）：

```typescript
export function useCodex(bookId: string): {
  entries: CodexEntry[]; loading: boolean; error: string | null; reload: () => void;
};
```

订阅 `event:codex-changed`（`window.muses.codex.onChange`），保证速览与 Modal **单一数据源**、无双面板 staleness。

### 9.2 Scratchpad Codex tab（速览）

`scratchpad/CodexTab.tsx`（`NotesTab.tsx` 兄弟，挂入 `ScratchpadDrawer.tsx`）：kind 分组只读速览列表（沿用 `.codex-entry`/`.codex-k`/`.codex-v` 原型样式 + 项目 tokens）。点条目 → 开 `CodexEntryModal`。

### 9.3 CodexEntryModal（结构化编辑 + dirty guard，HR6）

`components/canvas/outline-workshop/CodexEntryModal.tsx`，镜像 `components/book/AdoptToBookModal.tsx`（已有 `AdoptToBookModal.dirty-guard.test.tsx` 先例）：

- per-kind 结构化控件（双层动机对比卡 / 弱点·盲区·口癖 Tag-Chip / voice segmented+滑杆 / world_rule Constraint Block `--ow-status-warning` / cheat 定义+「进度只读·来自 RuntimeState」标注 / glossary KV）。参见 illustrative mock `2026-06-18-p8-2-codex-illustrative-mock.html`。
- **dirty guard（HR6）**：track dirty；关闭/esc/遮罩点击时若 dirty 弹确认（mirror AdoptToBookModal dirty-guard）。
- **dead-control 降级**：编辑/保存控件在无对应 handler（如只读上下文）时隐藏降级为静态视图，不渲染空壳按钮（CLAUDE.md dead-control guard）。
- a11y：`role="dialog"` + `aria-modal` + focus-trap + esc。

---

## 10. OutlineNode 扩展（不归 Codex）

`packages/writing-contracts/src/outline.ts` `OutlineNodeSchema`（:78）增：

```typescript
export interface GoldenThreeScore {
  hookStrength: number;       // 0-100
  clarityOfStakes: number;
  voiceDistinctiveness: number;
  notes?: string;
  scoredAtChapter: number;
}
export interface ChapterSelfCheck {
  passed: boolean;
  findings: string[];
  checkedAtVersion: number;
}
// OutlineNode 增 optional：
//   openingScore?: GoldenThreeScore   // 仅开篇前 3 章
//   selfCheck?: ChapterSelfCheck      // 写后自检
```

绑定特定章节、章删则随之消失 —— 非跨章节可引用世界知识，故归 OutlineNode 不归 Codex。Auditor 评分写入这两字段。

---

## 11. 测试策略

- **writing-contracts**：CodexEntry zod 校验（六 kind 判别）、输入类型、信封默认值。
- **writing-core / store**：`codexEntryFilename` Windows 保留字 sanitize（含 `:`、`?`、`*` 等）+ 碰撞 hash；rebuild-from-dir；原子写（temp+rename）；坏条目隔离到 `.corrupt/`；版本 bump + history 快照；`checkCodexIntegrity` dangling 检出。
- **routing/projection（HR1 核心）**：`routeDelta` 对 `characterOps`/`hookOps` 的 codex/runtime 拆分正确；archive-not-delete；`projectCodexToRuntimeState` **身份 round-trip + 动态保留** 等价（S2 验收门）；cheat 进度不进 Codex 断言。
- **preview/approve 一致性（bela watchpoint, S2）**：proposal 期 preview `runtimeDelta` 与 approve 重算必须复用**同一 pure projection 路径**（`projectCodexToRuntimeState`/`previewApplyCodexOps`），**不得各自 ad-hoc render**；测试断言两者逐字段一致 + `routeDelta` 调用后 store 不变。
- **pipeline**：`buildCodexLayer` 选择 + **reveal 门控**（revealChapter/visibilityRange 边界）；Composer `renderCodexForWriter`；Auditor 读 `forbiddenWords`/`world_rule`。
- **迁移**：`seedCodexFromRuntime` 幂等（重复调用不重复播种）；`codexSeeded` 切换后 Writer 不再双注入 roles（HR5 回归断言）。
- **IPC + renderer**：`codex:*` CRUD 往返；`CodexTab` 速览；`CodexEntryModal` dirty-guard（mirror AdoptToBookModal 测试）；`useCodex` 单源响应 `event:codex-changed`。

---

## 12. Ship 分解建议

| Ship | 内容 | 依赖 | 评审 |
|------|------|------|------|
| **S1 Schema + Store** | `codex.ts` schema + `CodexStore`（CRUD/索引/原子写/sanitize HR2/一致性 HR3/索引 HR7/历史 HR4） | — | bela 数据层自审 + tuna 终审闸 |
| **S2 Migration + Projection** | `seedCodexFromRuntime` + `projectCodexToRuntimeState` + routeDelta（HR1）+ `codexSeeded`/roles 切换（HR5）；**等价测试为验收门** | S1 | bela 一审 + tuna 终审闸 |
| **S3 Pipeline Integration** | `ContextSourceKind:'codex'` + `buildCodexLayer` + reveal 门控 + Composer/Auditor/Planner 消费 | S2 | bela + tuna |
| **S4 IPC + Renderer** | `codex:*` handlers + preload + `useCodex` + `CodexTab` + `CodexEntryModal`（dirty guard HR6） | S1（可与 S3 并行） | tuna 前端闸 |
| **S5 OutlineNode 扩展** | `openingScore` + `selfCheck` 字段 + Auditor 评分写入 | 独立（仅依赖 P8-1 OutlineNode） | tuna |

依赖链：S1 → S2 → S3；S4 在 S1 后可与 S3 并行；S5 基本独立。每 ship 收尾即 commit 代码+测试；plan 走 writing-plans 各自展开。

---

## 参与方

| 角色 | 贡献 |
|------|------|
| tuna | 架构全景、schema 信封/判别联合、HR1 ownership+routing、HR2/HR3/HR4/HR7 存储、消费路径、HR5 迁移、风险闸 |
| bela | 数据迁移路径、字段归类、消费者影响面、迁移函数、codexLinks 关联、落地顺序 |
| meme | B 桶 per-category typed profile、CodexKind 扩展、GoldenThreeScore/ChapterSelfCheck 归属 |
| sumi | 5 决策点拍板 |
