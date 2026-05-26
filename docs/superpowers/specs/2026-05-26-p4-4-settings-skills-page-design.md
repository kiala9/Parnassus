# P4-4 — Settings Skills page (CC SKILL.md paradigm)

**Status**: draft
**Author**: brainstorm transcript 2026-05-26
**Sub-project of**: Parnassus UI overhaul (P4 phase)
**Parent design ref**: Anthropic Claude Code SKILL.md paradigm + user-provided Claude Desktop Skills Manager screenshots 2026-05-26
**Order**: 4th after P4-1 Providers (cdde258) + P4-2 Logs (324d495 BC1) + P4-3 Prompts (ea99fc1 BC1)

---

## 1. Overview

Add a Skills page to the Settings modal (4th nav entry: Providers / 提示词 / **Skills** / 日志) that manages a file-backed catalog of "writing skill packs" in the **CC SKILL.md paradigm**: each skill is a single `.md` file with a tiny YAML frontmatter + markdown instruction body.

Replace the existing `SkillsMenu.tsx` composer chip's 4 hardcoded mock items (节奏分析师 / 文风审校 / 人物原型师 / 章节结构师) with a real data hook, and seed those same 4 names as built-in skills (`builtin/`) with expanded `.md` bodies. Custom skills live in `custom/`. Users can toggle enable/disable globally, edit body + frontmatter, reveal the file in their OS file manager, and delete custom skills.

**Out of scope (defer to a follow-up sub-project)**: runtime injection of enabled skills into chat agent / pipeline agent system prompts. This sub-project sets up the management UI + persistence + frontmatter contract; the "agent actually reads the skill list and picks one" mechanism is left for a separate brainstorm because it requires deciding prompt assembly strategy, token budget, debug observability.

UI mirrors **Claude Desktop Skills Manager** (per user screenshots): left list with `▾ Personal skills / ▾ Built-in skills` two-segment grouping; right detail with a readonly **Frontmatter card** (Added by / Last updated / Trigger / Description) + body view that toggles between 👁 markdown render and `</>` source code; top-right Enabled toggle + ⋮ action menu (Edit / Reveal in folder / Delete).

---

## 2. Background

### 2.1 Current state (feat/gui-rewrite tip after P4-3 BC1 `ea99fc1`)

- `packages/desktop/renderer/src/components/composer-menus/SkillsMenu.tsx`: 4 hardcoded `CmItem` mock items, footer button `<button className="cm-footer-link">管理 Skills →</button>` not wired to any handler.
- `Composer.tsx`: `openMenu === 'skills' && <SkillsMenu align="right" />` — no `onOpenSettings` callback passed; the menu has no way to escalate to a settings page.
- No backend skills infrastructure: no `main/skills/`, no `skills:*` IPC, no preload bridge, no `SkillsContext`.
- `SettingsModal.tsx` `PAGES` array has 3 entries (`providers` / `prompts` / `logs`); page union: `'providers' | 'prompts' | 'logs'`.
- LLM agents (`packages/writing-agents/*`) do not read any skill list — agent system prompts are still hardcoded.

### 2.2 CC SKILL.md paradigm reference

Skills follow Anthropic's Claude Code SKILL.md format:

- Each skill = one `.md` file with YAML frontmatter at top + markdown body below.
- Frontmatter required fields: `name` (stable slug identifier) + `description` (a natural-language "Use when ..." trigger hint).
- Body = full instruction the agent reads when the skill is invoked.
- Discovery / invocation: LLM agent sees the list of `description` strings and semantically matches the current task to decide which (if any) skill to invoke. No keyword matching, no regex.

P4-4 follows this paradigm for storage + frontmatter shape but does **not** implement the agent-side discovery / invocation; that is deferred.

### 2.3 Claude Desktop Skills Manager (user reference)

User provided 2 screenshots of Claude Desktop's Skills Manager. Key visual / interaction features adopted into P4-4:

- Left list: `▾ Personal skills` / `▾ Built-in skills` two collapsible segments; rows show file slug (kebab-case, monospace) only, no inline toggle.
- Right detail header: Title = file slug (large), top-right Enabled toggle + `⋮` overflow menu.
- Frontmatter as a **readonly information card** with labeled fields (`Added by` / `Last updated` / `Trigger` / `Description`).
- Body area: separate panel with `👁` (markdown rendered preview) and `</>` (source code view) toggle in upper-right; both modes are **readonly** — editing requires entering Edit mode.
- ⋮ menu: Try in chat / Edit / Edit with Claude / Replace / Download / Uninstall.

**P4-4 deliberate divergences from Claude Desktop**:
- ⋮ menu trimmed to **Edit / Reveal in folder / Delete (custom only)** — Try in chat / Edit with Claude / Replace / Download cut as out-of-scope or YAGNI.
- "Trigger" field in Frontmatter card displays fixed placeholder text `"Auto (when description matches)"` — schema has **no `trigger` field**; the placeholder is hardcoded UI text since runtime is not wired this sub-project.
- New skill creation: `+` button creates an `untitled-N` skill + auto-selects + enters Edit mode (no AddSkillModal); simpler than Claude's flow.

---

## 3. Sub-project roadmap context (updated)

| Sub | What | Order | Status |
|---|---|---|---|
| **A (P4-1)** | Settings shell + Providers full | 1st | done @ cdde258 |
| **C (P4-2)** | Logs page + LogsProvider context | 2nd | done @ 324d495 BC1 |
| **B (P4-3)** | Prompts page + editor preset wiring | 3rd | done @ ea99fc1 BC1 |
| **F (P4-4, this)** | Skills page (CC SKILL.md paradigm) | 4th | spec |
| **G (P4-5)** | Routing page (per-agent provider+model + Composer chip per-message override) | 5th (pushed to last) | future |

G was pushed to last per user (2026-05-26): "router 这里最后再处理". F (this) is now 4th.

A follow-up sub-project (post-P4) will tackle **runtime skill injection** — wiring enabled skills into chat / pipeline agent system prompts based on `description` matching. Out of scope here.

---

## 4. Page layout (Claude Skills Manager aligned)

```
┌──── Skills ─────────────────────────────────────────────────────────┐
│ ┌── list 260px ──────────┐ ┌── detail flex ─────────────────────┐   │
│ │ Skills    [🔍] [+]     │ │ rhythm-analyst          [●━ on][⋮] │   │
│ │                        │ │                                    │   │
│ │ ▼ Personal skills      │ │ ┌─ Frontmatter card (readonly) ──┐ │   │
│ │   (empty initial)      │ │ │ Added by    Last updated       │ │   │
│ │                        │ │ │ System      May 26, 2026       │ │   │
│ │ ▼ Built-in skills      │ │ │                                │ │   │
│ │   rhythm-analyst    ★  │ │ │ Trigger                        │ │   │
│ │   style-reviewer       │ │ │ Auto (when description matches)│ │   │
│ │   character-archetype  │ │ │                                │ │   │
│ │   chapter-structure    │ │ │ Description ⓘ                  │ │   │
│ │                        │ │ │ 用于审阅章节草稿时识别叙事节奏  │ │   │
│ │                        │ │ │ 断点……                          │ │   │
│ │                        │ │ └────────────────────────────────┘ │   │
│ │                        │ │                                    │   │
│ │                        │ │ ┌─────────────────[👁] [</>]────┐ │   │
│ │                        │ │ │  # 节奏分析师                  │ │   │
│ │                        │ │ │                                │ │   │
│ │                        │ │ │  ## 任务                        │ │   │
│ │                        │ │ │  你的工作是 ...                 │ │   │
│ │                        │ │ │  ...                           │ │   │
│ │                        │ │ └────────────────────────────────┘ │   │
│ └────────────────────────┘ └────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────┘
```

### View mode vs Edit mode

- **View mode (default)**: Frontmatter card readonly; body area readonly with 👁 / `</>` toggle (both readonly views of body, just different presentation).
- **Edit mode** (entered via ⋮ → Edit):
  - Frontmatter card → frontmatter form (name + description + enabled inputs).
  - Body area → plain textarea (no 👁 / `</>` toggle in edit mode; just raw markdown text).
  - Top-right `Enabled toggle` + `⋮` replaced with `[取消]` `[保存]` action bar.
  - Save disabled when no dirty changes.
  - `name` (slug) editing: allow rename; on save, store renames the file. If new slug collides, append `-2` / `-3`.

### Empty state

- When `custom/` is empty: `Personal skills` section shows hint text `"暂无自定义 skill — 点 + 新建"`.
- When no skill selected: detail pane shows centered `"← 从左侧选择 skill"`.

---

## 5. Frontmatter schema + storage layout

### 5.1 Frontmatter schema

```yaml
---
name: rhythm-analyst              # file slug, kebab-case, must match filename minus .md
description: 用于审阅章节草稿时识别叙事节奏断点——信息倾倒后跟着冗长对话冷场、过场缺失、场景拖过钩子的失速段。
enabled: true                     # global toggle: is this skill in the candidate pool
---

[markdown instruction body, 200-400 字]
```

Three fields only:

- `name`: file slug (kebab-case), stable identifier; equals the filename minus `.md`. Used as UI Title.
- `description`: one-sentence "Use when ..." trigger hint in Chinese; what (future) agent reads to decide invocation.
- `enabled`: global on/off; whether this skill enters the candidate pool. Default `true` for builtin seed, `true` for new custom.

**No `label`** (UI uses slug as Title; user accepts the slug-as-display tradeoff for CC alignment).
**No `group`** (UI groups by builtin/custom inferred from filesystem path).
**No `trigger`** (UI shows fixed placeholder string; schema field added when runtime injection sub-project ships).
**No `keywords` / `examples` / `model`** (YAGNI).

### 5.2 Storage layout

```
<userData>/skills/                                  ← app.getPath('userData')
├─ builtin/                                          ← seeded from packaged builtin on first launch (respects user delete)
│   ├─ rhythm-analyst.md
│   ├─ style-reviewer.md
│   ├─ character-archetype.md
│   └─ chapter-structure.md
└─ custom/                                           ← user-created skills
    └─ <name>.md
```

- `builtin/` first-launch seeding: copy from packaged builtin source if the destination file does **not** exist (user delete is respected — deleted file does not get re-created on next launch).
- `custom/` starts empty on first launch.

### 5.3 Packaged builtin source

```
packages/desktop/main/skills/builtin/         ← source in repo
├─ rhythm-analyst.md
├─ style-reviewer.md
├─ character-archetype.md
└─ chapter-structure.md
```

Built into production package via:

- `electron-builder.yml` `extraResources`: `{ from: 'main/skills/builtin', to: 'skills-builtin' }` → ends up in `process.resourcesPath/skills-builtin/`.
- `electron.vite.config.ts` vite copy plugin (`closeBundle` hook): mirror `main/skills/builtin → dist/main/skills-builtin` so dev `app.isPackaged === false` branch finds the source.

Store resolves seed source as `app.isPackaged ? path.join(process.resourcesPath, 'skills-builtin') : path.join(__dirname, '../skills/builtin')`. Same pattern as P4-3 BC1 fixed for prompts packaging.

### 5.4 Builtin × 4 frontmatter (body authored during plan/implementation)

```yaml
# rhythm-analyst.md
---
name: rhythm-analyst
description: 用于审阅章节草稿时识别叙事节奏断点——信息倾倒后跟着冗长对话冷场、过场缺失、场景拖过钩子的失速段。
enabled: true
---
```

```yaml
# style-reviewer.md
---
name: style-reviewer
description: 用于检查章节内文风一致性——人称口吻、句长波动、修辞密度、词汇层次是否符合本书既定基调。
enabled: true
---
```

```yaml
# character-archetype.md
---
name: character-archetype
description: 用于分析角色塑造时识别原型对照——这个人物在符号学上对应哪种原型、行为是否贴合、是否落入扁平刻板。
enabled: true
---
```

```yaml
# chapter-structure.md
---
name: chapter-structure
description: 用于检查章节宏观结构——是否符合三幕 / 起承转合 / 场景—序列编排，钩子与回收是否到位。
enabled: true
---
```

Body (200-400 字Markdown instructions per skill) authored during T1 by the implementer; suggested structure per skill:

- `# <label>` H1 (any human-friendly name in body; `name` slug is still the canonical ID)
- `## 任务` — what the skill does at a high level
- `## 检查清单` — concrete inspection rules
- `## 输出格式` — how the result should be structured

---

## 6. IPC channels + contracts

### 6.1 Channel table

| Channel | Direction | Input | Output | Notes |
|---|---|---|---|---|
| `skills:list` | invoke | — | `SkillListItem[]` | called by SkillsProvider on mount + on `event:skills-changed` |
| `skills:read` | invoke | `name: string` | `Skill \| null` | called when detail pane needs full body (list returns only metadata) |
| `skills:create` | invoke | `{ name, description, body }` | `Skill` | writes to `custom/`; slug conflict → auto-append `-2` / `-3` |
| `skills:update` | invoke | `{ name, body, metaPatch? }` | `Skill` | **metaPatch whitelist**: `name` (= rename) / `description`; **never** accept arbitrary fields from renderer |
| `skills:delete` | invoke | `name: string` | `void` | builtin throws error (cannot delete builtin) |
| `skills:setEnabled` | invoke | `{ name, enabled }` | `Skill` | dedicated path for toggle (shorter than update) |
| `skills:reveal` | invoke | `name: string` | `void` | main calls `shell.showItemInFolder(fileAbs)` after store-resolved abs path |
| `event:skills-changed` | broadcast | — | — | main pushes after any create/update/delete/setEnabled |

### 6.2 Contracts (`packages/writing-contracts/src/desktop/skills.ts`)

```typescript
export interface SkillMeta {
  name: string
  description: string
  enabled: boolean
}

export interface Skill extends SkillMeta {
  body: string
  filePath: string                          // relative to skills root, e.g. 'builtin/rhythm-analyst.md'
  builtin: boolean                          // inferred: filePath.startsWith('builtin/')
  lastUpdated: string                       // ISO timestamp from fs.statSync(filePath).mtime
}

export type SkillListItem = SkillMeta & Pick<Skill, 'filePath' | 'builtin' | 'lastUpdated'>

export interface SkillsApi {
  list(): Promise<SkillListItem[]>
  read(name: string): Promise<Skill | null>
  create(input: { name: string; description: string; body: string }): Promise<Skill>
  update(input: {
    name: string
    body: string
    metaPatch?: Partial<Pick<SkillMeta, 'name' | 'description'>>
  }): Promise<Skill>
  delete(name: string): Promise<void>
  setEnabled(input: { name: string; enabled: boolean }): Promise<Skill>
  reveal(name: string): Promise<void>
}
```

### 6.3 Preload bridge (`packages/desktop/preload/index.ts`)

```typescript
window.muses.skills = {
  list:        ()   => ipcRenderer.invoke('skills:list'),
  read:        (n)  => ipcRenderer.invoke('skills:read', n),
  create:      (p)  => ipcRenderer.invoke('skills:create', p),
  update:      (p)  => ipcRenderer.invoke('skills:update', p),
  delete:      (n)  => ipcRenderer.invoke('skills:delete', n),
  setEnabled:  (p)  => ipcRenderer.invoke('skills:setEnabled', p),
  reveal:      (n)  => ipcRenderer.invoke('skills:reveal', n),
  onChanged:   (cb) => {
    const handler = () => cb()
    ipcRenderer.on('event:skills-changed', handler)
    return () => ipcRenderer.removeListener('event:skills-changed', handler)
  },
}
```

### 6.4 Security / correctness defense (kept from P4-3 BC1 lessons)

1. **`skills:update` metaPatch whitelist**: handler constructs `safePatch: Partial<Pick<SkillMeta, 'name' | 'description'>>` by per-field `typeof === 'string'` check; **never** spread the renderer-provided `metaPatch` object directly. (P4-3 BL2 root cause was this exact bug.)
2. **`skills:setEnabled` boolean-only**: only accept `enabled: boolean`; reject any extra fields in payload.
3. **`skills:create` slug validation**: `name` must match `/^[a-z0-9][a-z0-9-]*$/` (kebab-case); reject if contains `/`, `..`, or non-ASCII.
4. **`skills:reveal` path resolution via store**: store internally resolves to abs path and validates it stays under `<userData>/skills/`; main only calls `shell.showItemInFolder` with that validated abs path.
5. **Builtin protection**: `skills:delete` throws if `name` resolves to `builtin/*.md`. `skills:update` allows editing builtin (user override is OK, matches P4-3 prompts behavior).

---

## 7. Backend modules

### 7.1 `packages/desktop/main/skills/skill-schema.ts`

```typescript
export interface SkillMeta { name: string; description: string; enabled: boolean }
export interface Skill extends SkillMeta {
  body: string
  filePath: string
  builtin: boolean
  lastUpdated: string
}
export type SkillListItem = SkillMeta & Pick<Skill, 'filePath' | 'builtin' | 'lastUpdated'>
```

Re-export types from `writing-contracts/desktop/skills.ts` to avoid drift.

### 7.2 `packages/desktop/main/skills/skill-store.ts`

```typescript
export class SkillStore {
  constructor(private rootDir: string, private builtinSourceDir: string) {}

  init(): void {
    // ensure <rootDir>/builtin/ + <rootDir>/custom/ exist
    // seedBuiltinsIfMissing()
  }

  list(): SkillListItem[] {
    // glob both builtin/ and custom/, parse frontmatter only (not full body), sort by (builtin desc, name asc)
  }

  read(name: string): Skill | null
  setEnabled(name: string, enabled: boolean): Skill
  create(input: { name: string; description: string; body: string }): Skill
  update(name: string, body: string, metaPatch?: Partial<Pick<SkillMeta, 'name' | 'description'>>): Skill
  remove(name: string): void                          // throws if builtin
  reveal(name: string): string                        // returns validated abs path
  seedBuiltinsIfMissing(): void
  reload(): void                                      // re-list after external fs edit (no chokidar this iter)

  private resolveAbs(filePath: string): string        // validates result stays under rootDir
  private parseFrontmatter(raw: string): { meta: SkillMeta; body: string }
  private serialize(meta: SkillMeta, body: string): string
}
```

Frontmatter parser: reuse the **tiny inline YAML parser** from `packages/desktop/main/prompts/prompt-store.ts` (no `gray-matter` dep, same approach P4-3 took). Three string fields + one boolean is trivially parseable.

### 7.3 `packages/desktop/main/skills/builtin/*.md`

Authored during T1. Frontmatter from §5.4; body 200-400 字 markdown per skill.

### 7.4 `packages/desktop/main/ipc/skills.ts`

Standard IPC handler module, registered from `main/index.ts`. Each handler:

1. Validates input shape (reject malformed).
2. Calls SkillStore method.
3. After any mutation, calls `mainWindow.webContents.send('event:skills-changed')`.
4. Returns serialized result to renderer.

### 7.5 Store instantiation in `main/index.ts`

```typescript
const skillStore = new SkillStore(
  path.join(app.getPath('userData'), 'skills'),
  app.isPackaged
    ? path.join(process.resourcesPath, 'skills-builtin')
    : path.join(__dirname, '../skills/builtin'),
)
skillStore.init()
registerSkillsIpc(skillStore, mainWindow)
```

---

## 8. Frontend components

### 8.1 `packages/desktop/renderer/src/contexts/SkillsContext.tsx`

```typescript
interface SkillsContextValue {
  list: SkillListItem[]
  loading: boolean
  refresh(): Promise<void>
  read(name: string): Promise<Skill | null>
  create(input: { name: string; description: string; body: string }): Promise<Skill>
  update(input: { name: string; body: string; metaPatch?: Partial<Pick<SkillMeta, 'name' | 'description'>> }): Promise<Skill>
  delete(name: string): Promise<void>
  setEnabled(name: string, enabled: boolean): Promise<Skill>
  reveal(name: string): Promise<void>
}

export function SkillsProvider({ children })
export function useSkills(): SkillsContextValue
```

On mount: call `skills.list()`, subscribe to `onChanged` → re-call `list()`. Subscribe returns unsubscribe; cleanup on unmount.

Mounted at App root above `Composer` and `SettingsModal`, sibling to `PromptsProvider` / `LogsProvider`.

### 8.2 `packages/desktop/renderer/src/components/settings/SettingsSkillsPage.tsx`

Top-level component for the Skills settings page. Props: `{ initialSelectedId?: string }`.

State:
- `activeName: string | null` — current selection (initialized from `initialSelectedId`)
- `editMode: boolean` — view vs edit
- `editDraft: { name, description, body } | null` — uncommitted changes during edit mode (`enabled` not in form — top-right toggle drives it independently via `setEnabled` IPC, even in edit mode)
- `bodyViewMode: 'preview' | 'source'` — view-mode body presentation toggle

Layout: master-detail two-column flex (≈ 260px + flex 1), mirrors P4-3 `SettingsPromptsPage` shell.

### 8.3 `SkillList.tsx` (left pane)

- Header: title "Skills" + search input (filter by name substring) + `+` button (creates `untitled-N` in custom/, auto-selects, enters edit mode).
- Two collapsible sections: `▾ Personal skills` (custom/) + `▾ Built-in skills` (builtin/).
- Rows: just the slug (monospace, no inline toggle). Active row highlighted.
- Empty custom/ section: hint text per §4.

### 8.4 `SkillDetail.tsx` (right pane)

Composed of:

- `SkillDetailHeader` — Title (slug) + Enabled toggle + ⋮ menu (Edit / Reveal in folder / Delete-if-custom). In edit mode: `[取消] [保存]` action bar.
- `SkillFrontmatterCard` — readonly information card showing Added by (System for builtin / You for custom) / Last updated (formatted `lastUpdated`) / Trigger (fixed "Auto (when description matches)") / Description.
- `SkillBodyView` — view-mode body display with 👁 / `</>` toggle in upper-right.
- `SkillEditForm` (rendered only in edit mode, replaces `SkillFrontmatterCard` + `SkillBodyView`) — input row for name (slug) + description + textarea for body. `enabled` not editable here (top-right toggle handles it).
- Empty selection: centered "← 从左侧选择 skill".

### 8.5 `SettingsModal.tsx` patch

```typescript
const PAGES: PageMeta[] = [
  { id: 'providers', label: 'Providers', hint: '模型来源、API key、采样参数', Icon: IconSettings },
  { id: 'prompts',   label: '提示词',     hint: '内置预设 + 自定义指令',         Icon: IconSparkle },
  { id: 'skills',    label: 'Skills',    hint: '可激活的写作技能包',           Icon: IconBolt   },
  { id: 'logs',      label: '日志',       hint: '请求记录与错误追踪',           Icon: IconTerminal },
]

type Page = 'providers' | 'prompts' | 'skills' | 'logs'

// in body:
{page === 'skills' && (
  <SettingsSkillsPage
    {...(initialSelectedId !== undefined ? { initialSelectedId } : {})}
  />
)}
```

`IconBolt` may need adding to `../icons` if not present (Lucide `Bolt` or similar). If absent, reuse `IconSparkle` to avoid new icon import.

`{...(initialSelectedId !== undefined ? { initialSelectedId } : {})}` pattern is required for `exactOptionalPropertyTypes: true` compatibility — same trick P4-3 T4 had to apply.

---

## 9. Wire-up

### 9.1 `SkillsMenu.tsx` rewrite

```tsx
import { ChipMenu, CmItem } from './ChipMenu'
import { IconSparkle } from '../icons'
import { useSkills } from '../../contexts/SkillsContext'

export interface SkillsMenuProps {
  align?: 'left' | 'right'
  onOpenSettings?: () => void
}

export function SkillsMenu({ align = 'right', onOpenSettings }: SkillsMenuProps) {
  const { list, setEnabled } = useSkills()

  return (
    <ChipMenu
      title="当前 Skills"
      align={align}
      footer={
        <button className="cm-footer-link" onClick={onOpenSettings}>
          管理 Skills →
        </button>
      }
    >
      {list.length === 0 ? (
        <div className="cm-empty">暂无 skill — 点 "管理 Skills" 新建</div>
      ) : (
        list.map((s) => (
          <CmItem
            key={s.name}
            icon={<IconSparkle size={11} />}
            label={s.name}
            sub={s.description}
            status={
              <button
                className={`skill-pill ${s.enabled ? 'skill-pill-on' : ''}`}
                onClick={(e) => { e.stopPropagation(); setEnabled(s.name, !s.enabled) }}
                aria-label={s.enabled ? '禁用' : '启用'}
              >
                {s.enabled ? '打开' : '关闭'}
              </button>
            }
          />
        ))
      )}
    </ChipMenu>
  )
}
```

- Displays **all** skills (including disabled) so users can toggle from the chip.
- Footer button now wires `onOpenSettings` (passed from `Composer`).
- `setEnabled` triggers IPC + broadcast; SkillsContext re-fetches list; SettingsSkillsPage and chip stay in sync.

### 9.2 `Composer.tsx` patch

```tsx
{openMenu === 'skills' && (
  <SkillsMenu
    align="right"
    onOpenSettings={() => {
      setOpenMenu(null)
      onOpenSettings?.({ page: 'skills' })
    }}
  />
)}
```

`onOpenSettings` callback is the same one P4-3 wired through Composer for `EditorPromptPanel`. Page parameter set to `'skills'`; `selectedId` not passed (chip footer is generic entry).

### 9.3 `App.tsx` provider tree

```tsx
<ProvidersProvider>
  <LogsProvider>
    <PromptsProvider>
      <SkillsProvider>
        ...rest...
      </SkillsProvider>
    </PromptsProvider>
  </LogsProvider>
</ProvidersProvider>
```

---

## 10. Packaging

### 10.1 `packages/desktop/electron-builder.yml`

Add to `extraResources`:

```yaml
extraResources:
  - from: main/prompts/builtin            # existing from P4-3
    to: prompts-builtin
  - from: main/skills/builtin             # new
    to: skills-builtin
```

### 10.2 `packages/desktop/electron.vite.config.ts`

Extend the existing vite copy plugin (added in P4-3 BC1) to mirror skills:

```typescript
{
  name: 'copy-builtin-assets',
  closeBundle() {
    // existing: copy main/prompts/builtin → dist/main/prompts-builtin
    // new: copy main/skills/builtin → dist/main/skills-builtin
  }
}
```

Same `cpSync({ recursive: true })` pattern as P4-3.

---

## 11. Testing

### 11.1 Backend unit tests

`packages/desktop/main/skills/skill-store.test.ts`:

- `init()` seeds 4 builtin files on first run.
- `init()` second run: does not overwrite, does not re-create files user deleted.
- `list()` returns 4 items after init, sorted (builtin first, then by name).
- `setEnabled('rhythm-analyst', false)` → `read('rhythm-analyst').enabled === false`; persists across `new SkillStore(...)`.
- `create({ name: 'foo', description: 'bar', body: 'baz' })` writes `custom/foo.md`; slug collision auto-appends `-2`.
- `create({ name: 'evil/../../etc/passwd', ... })` rejects.
- `update('rhythm-analyst', body, { description: 'X', evil: true } as any)` only patches description; `evil` ignored (whitelist works).
- `update('rhythm-analyst', body, { name: 'new-name' })` renames file: `builtin/rhythm-analyst.md` → `builtin/new-name.md`; collision → auto-append.
- `remove('rhythm-analyst')` throws (builtin).
- `remove('foo')` removes `custom/foo.md`.

### 11.2 IPC integration test

`packages/desktop/main/ipc/skills.test.ts`:

- `skills:setEnabled` with `{ name: 'rhythm-analyst', enabled: false, evil: 'x' }` → handler strips `evil`, persists only enabled.
- `skills:update` with malformed `metaPatch: { name: '../../passwd' }` → rejected.

### 11.3 Frontend component tests

- `SettingsSkillsPage.test.tsx`: renders 4 builtin rows + empty custom hint; toggle changes pill state.
- `SkillsMenu.test.tsx`: renders skills from context, footer calls `onOpenSettings`.

### 11.4 Cross-cutting

- typecheck clean (run `pnpm -F desktop typecheck`).
- All existing 447 tests still pass.
- Production build PASS (`pnpm -F desktop build`).

---

## 12. Smoke checklist (manual after ship)

Run all of these after `pnpm -F desktop dev` boot:

1. **Open Settings → Skills tab**: 4 builtin rows visible under Built-in skills, custom empty hint shown.
2. **Toggle enable**: click toggle on `rhythm-analyst` → pill flips immediately; reopen settings → state persists.
3. **Edit builtin**: select `rhythm-analyst` → ⋮ → Edit → modify description → save → Frontmatter card shows updated description; close settings, reopen → still there.
4. **Body view toggle**: in view mode, click `</>` → body changes from rendered markdown to monospace source; click 👁 → renders back.
5. **Create custom skill**: click `+` → `untitled-1` appears under Personal skills, auto-selected, in edit mode → fill name/description/body → save → row updates to new name; toggle in chip menu reflects it.
6. **Reveal in folder**: ⋮ → Reveal in folder → OS file manager opens `<userData>/skills/builtin/` (or custom/) with the file selected.
7. **Delete custom**: ⋮ → Delete on a custom skill → confirm → row disappears; deleting builtin: ⋮ menu doesn't show Delete option (builtin protected).
8. **Composer chip integration**: open `Skills` chip in composer → all skills shown (including disabled) → toggling in chip syncs with settings; "管理 Skills →" footer opens Settings on Skills page.
9. **Seeding respects delete**: delete a builtin file from disk (or via Reveal then OS delete) → reload app → file does **not** regenerate.
10. **Slug rename**: edit `rhythm-analyst` → change name to `pacing-checker` → save → file at `builtin/pacing-checker.md`, list updates.

---

## 13. Decision log

| # | Decision | Alternatives | Rationale |
|---|---|---|---|
| D1 | **Scope = management only**: CRUD + Enable toggle + SkillsMenu wire-up. Runtime injection deferred. | Include chat-side auto-inject / pipeline-side auto-inject / full both | Runtime injection requires designing prompt assembly + token budget + observability — a separate brainstorm worth of work. Settings + schema first, runtime later. |
| D2 | **Builtin seed = 4 existing mock names expanded**: rhythm-analyst / style-reviewer / character-archetype / chapter-structure. | Brand-new generic skill set / start with empty catalog | Users already saw these 4 in SkillsMenu mock; zero cognitive break. 4 is enough to demonstrate SKILL.md form. New skills can be invented in a later iteration. |
| D3 | **`enabled` is global toggle** stored in frontmatter. | Per-book toggle / per-chat-session toggle | Consistent with P4-3 Prompts catalog (also global). Per-book override stays forward-compatible via a future `<bookRoot>/.parnassus/skill-overrides.json` file — schema does not pre-reserve. |
| D4 | **Frontmatter schema = `name` + `description` + `enabled`** (3 fields only) | + label / + group / + trigger / + keywords / + examples | Slug-as-Title aligns with CC SKILL.md paradigm; builtin/custom inferred from filesystem path replaces group; trigger handled by hardcoded UI placeholder; keywords/examples YAGNI. |
| D5 | **UI mirrors Claude Desktop Skills Manager**: readonly Frontmatter card + body view with 👁 / `</>` toggle + ⋮ overflow menu. | P4-3 SettingsPromptsPage all-form layout | User-provided screenshots specify this layout; cleaner than form-everywhere; edit mode still falls back to form (preserves P4-3 implementation path). |
| D6 | **Edit entry unified at ⋮ → Edit**; `</>` is **only** a readonly source view toggle. | `</>` doubles as edit affordance | User clarified: "`</>` just switches rendered → code view". view ↔ edit two-state split is clearer for diffing. |
| D7 | **`+` button creates `untitled-N` + auto-enters edit mode**; no AddSkillModal. | Add modal mirroring P4-3 AddPromptModal | Reduces a modal hop; closer to Claude's "create-then-edit-inline" UX. Slug collision auto-appends `-2`. |
| D8 | **SkillsMenu chip displays all skills** (including disabled), distinguished by toggle pill. | Show only enabled | Lets users toggle from the chip without jumping to settings; matches current SkillsMenu mock semantics (mock already showed 4 with mixed on/off). |
| D9 | **Wire `onOpenSettings({ page, selectedId? })` callback**, same channel P4-3 EditorPromptPanel uses. | New prop / app-level event bus | Zero new plumbing; P4-3 already proved the channel works. |
| D10 | **Packaging mirrors P4-3 BC1 BL3 fix**: `electron-builder.yml` `extraResources` + vite copy plugin in `closeBundle`. | Inline FS copy at runtime / fetch on demand | P4-3 already paid the cost of figuring out the right packaging pattern; reuse verbatim. |
| D11 | **Inline tiny YAML parser**, no `gray-matter` dep. | Add `gray-matter` to dependencies | Same approach P4-3 took; 3-field schema parses in ~20 lines. Avoids dep bloat. |

---

## 14. Open questions (resolve during plan / implementation)

- Body editor in edit mode: plain `<textarea>` (same as P4-3 prompts) vs. lightweight markdown editor (CodeMirror / Monaco). **Default: plain textarea**; switch only if user explicitly requests post-ship.
- `lastUpdated` source: `fs.statSync(filePath).mtime` (filesystem truth) vs. frontmatter `lastUpdated: <ISO>` field. **Default: filesystem mtime** (simpler, no schema field, but won't survive cross-machine syncs that don't preserve mtime).
- `IconBolt` availability: check `../icons/index.ts` during T6; if absent, reuse `IconSparkle` (same icon SkillsMenu chip already uses).
- Body source view (`</>`) rendering: plain `<pre><code>` vs. light syntax highlight. **Default: plain `<pre><code>`**; syntax highlight is YAGNI for markdown source.
