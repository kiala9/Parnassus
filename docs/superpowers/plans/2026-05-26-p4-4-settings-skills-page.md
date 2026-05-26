# P4-4 Settings · Skills Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Skills page to the Settings modal (4th nav entry: Providers / 提示词 / Skills / 日志) that manages file-backed CC SKILL.md-style skill packs (frontmatter + markdown body), and wire the existing composer `SkillsMenu` chip to real data.

**Architecture:** Mirror the P4-3 Prompts pattern (factory `createSkillStore` + filesystem-backed `.md` files + tiny inline YAML parser + `event:skills-changed` broadcast + React Context provider + master-detail Settings page). Diverges in two places: UI follows Claude Desktop Skills Manager (readonly frontmatter card + 👁/`</>` body view toggle + ⋮ overflow menu) rather than P4-3's all-form layout, and runtime injection into agent system prompts is deferred to a follow-up sub-project.

**Tech Stack:** Electron 33, TypeScript 5.6, React 18.3.1, Vite, Vitest, electron-builder. No new dependencies (use inline YAML parser like P4-3).

**Spec reference:** `docs/superpowers/specs/2026-05-26-p4-4-settings-skills-page-design.md`

**Branch:** `feat/gui-rewrite` (do NOT create new branch unless user requests)

---

## File Structure

### Files to create

```
packages/desktop/
├─ main/
│   ├─ skills/
│   │   ├─ skill-store.ts                       # Factory createSkillStore + parseFrontmatter reuse
│   │   ├─ skill-store.test.ts                  # Unit tests for store
│   │   └─ builtin/
│   │       ├─ rhythm-analyst.md                # Builtin seed × 4
│   │       ├─ style-reviewer.md
│   │       ├─ character-archetype.md
│   │       └─ chapter-structure.md
│   └─ ipc/
│       ├─ skills-handlers.ts                   # wireSkillsHandlers + 7 ipcMain.handle
│       └─ skills-handlers.test.ts              # Integration test for handlers
└─ renderer/src/
    ├─ contexts/
    │   └─ SkillsContext.tsx                    # Provider + useSkills hook
    └─ components/
        ├─ settings/
        │   ├─ SettingsSkillsPage.tsx           # Top-level master-detail page
        │   ├─ SkillList.tsx                    # Left list (Personal / Built-in segments)
        │   ├─ SkillDetail.tsx                  # Right detail composer (view ↔ edit state)
        │   ├─ SkillFrontmatterCard.tsx         # Readonly metadata card (view mode)
        │   ├─ SkillBodyView.tsx                # Body display with 👁/</> toggle (view mode)
        │   ├─ SkillEditForm.tsx                # Form for name/description/body (edit mode)
        │   └─ SettingsSkillsPage.test.tsx      # Renders 4 builtins + toggle test
        └─ composer-menus/
            └─ SkillsMenu.test.tsx              # Renders enabled skills + footer click
```

### Files to modify

```
packages/desktop/
├─ shared/
│   └─ ipc-contract.ts                          # Add Skill/SkillMeta/SkillListItem types + IpcRequest/Response/RendererEvents entries
├─ main/
│   └─ index.ts                                 # Import wireSkillsHandlers + resolveBuiltinSkillsDir + invoke after wirePromptsHandlers
├─ preload/
│   └─ index.ts                                 # window.muses.skills.{list,get,update,addCustom,deleteCustom,setEnabled,revealInFolder} + events.onSkillsChanged
├─ electron-builder.yml                         # extraResources add { from: main/skills/builtin, to: skills-builtin }
├─ electron.vite.config.ts                      # Extend existing vite copy plugin closeBundle to mirror skills builtin
└─ renderer/src/
    ├─ App.tsx                                  # Wrap children in <SkillsProvider> sibling to PromptsProvider
    ├─ components/
    │   ├─ settings/
    │   │   └─ SettingsModal.tsx                # PAGES array adds 'skills' entry; Page union + body switch
    │   ├─ composer-menus/
    │   │   └─ SkillsMenu.tsx                   # Rewrite from hardcoded mock to useSkills()-driven
    │   └─ canvas/
    │       └─ Composer.tsx                     # Pass onOpenSettings={() => onOpenSettings?.({page:'skills'})} to SkillsMenu
    └─ styles/
        └─ p1-additions.css                     # Add .settings-skills-page / .skill-row / .skill-fm-card / etc tokens
```

---

## Pre-flight checks

Before starting Task 1, confirm these exist (they all do as of `ea99fc1`):

```bash
ls packages/desktop/main/prompts/prompt-store.ts                     # template to mirror
ls packages/desktop/main/ipc/prompts-handlers.ts                     # template to mirror
ls packages/desktop/renderer/src/contexts/PromptsContext.tsx         # template to mirror
ls packages/desktop/renderer/src/components/settings/SettingsPromptsPage.tsx
ls packages/desktop/renderer/src/components/composer-menus/SkillsMenu.tsx
cat packages/desktop/shared/ipc-contract.ts | head -10                # confirm shared types live here, NOT in writing-contracts
```

Expected: all paths exist. If any are missing, do **not** proceed — earlier P4-* work may have been reverted; check `git log --oneline | head -10` for `ea99fc1` (P4-3 BC1 ship).

---

## Task 1: Schema + Store + Builtin × 4 + Store tests

**Files:**
- Create: `packages/desktop/main/skills/skill-store.ts`
- Create: `packages/desktop/main/skills/skill-store.test.ts`
- Create: `packages/desktop/main/skills/builtin/rhythm-analyst.md`
- Create: `packages/desktop/main/skills/builtin/style-reviewer.md`
- Create: `packages/desktop/main/skills/builtin/character-archetype.md`
- Create: `packages/desktop/main/skills/builtin/chapter-structure.md`
- Modify: `packages/desktop/shared/ipc-contract.ts` (append new section after PromptMeta block)

- [ ] **Step 1: Add Skill types to shared/ipc-contract.ts**

Edit `packages/desktop/shared/ipc-contract.ts`. Locate the `// ── P4-3 prompts ─` section (around line 125–145). Insert after the `RoleBindings` interface, **before** the `AuditGateSummary` interface:

```typescript
// ── P4-4 skills ─────────────────────────────────────────────────────────────

export interface SkillMeta {
  name: string                              // file slug, kebab-case, equals filename minus .md
  description: string                       // one-sentence "Use when ..." trigger hint
  enabled: boolean                          // global toggle: is this skill in the candidate pool
}

export interface Skill extends SkillMeta {
  body: string
  filePath: string                          // relative to skills root, e.g. 'builtin/rhythm-analyst.md'
  builtin: boolean                          // inferred: filePath.startsWith('builtin/')
  lastUpdated: string                       // ISO timestamp from fs.statSync(filePath).mtime
}

export type SkillListItem = SkillMeta & Pick<Skill, 'filePath' | 'builtin' | 'lastUpdated'>
```

Then locate the `IpcRequest` / `IpcResponse` / `RendererEvents` interfaces (search for `IpcRequest` to find them — they group all channels by name). Add these entries to each:

`IpcRequest`:
```typescript
  'skills:list': void
  'skills:get': { name: string }
  'skills:update': {
    name: string
    body: string
    metaPatch?: Partial<Pick<SkillMeta, 'name' | 'description'>>
  }
  'skills:add-custom': { name: string; description: string; body: string }
  'skills:delete-custom': { name: string }
  'skills:set-enabled': { name: string; enabled: boolean }
  'skills:reveal-in-folder': { name: string }
```

`IpcResponse`:
```typescript
  'skills:list': SkillListItem[]
  'skills:get': Skill
  'skills:update': Skill
  'skills:add-custom': Skill
  'skills:delete-custom': void
  'skills:set-enabled': Skill
  'skills:reveal-in-folder': void
```

`RendererEvents`:
```typescript
  'event:skills-changed': void
```

- [ ] **Step 2: Run typecheck — expect new types compile**

```bash
pnpm -F desktop typecheck
```

Expected: PASS (new types are syntactically valid, no consumers yet).

- [ ] **Step 3: Write the failing store test**

Create `packages/desktop/main/skills/skill-store.test.ts`:

```typescript
import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createSkillStore } from './skill-store'

function makeTempDirs(): { userData: string; builtinSrc: string; cleanup: () => void } {
  const root = mkdtempSync(path.join(tmpdir(), 'p4-4-skills-'))
  const userData = path.join(root, 'userData')
  const builtinSrc = path.join(root, 'builtin-src')
  mkdirSync(userData, { recursive: true })
  mkdirSync(builtinSrc, { recursive: true })
  // Seed a fake builtin source
  writeFileSync(
    path.join(builtinSrc, 'demo.md'),
    `---\nname: demo\ndescription: A test skill.\nenabled: true\n---\n# Demo body\n`,
    'utf-8',
  )
  return { userData, builtinSrc, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

describe('createSkillStore', () => {
  let dirs: ReturnType<typeof makeTempDirs>
  beforeEach(() => {
    dirs = makeTempDirs()
  })

  it('init seeds builtin/ on first run', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    expect(existsSync(path.join(dirs.userData, 'skills', 'builtin', 'demo.md'))).toBe(true)
    expect(existsSync(path.join(dirs.userData, 'skills', 'custom'))).toBe(true)
    dirs.cleanup()
  })

  it('init second run respects user delete (does not re-create deleted builtin)', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    rmSync(path.join(dirs.userData, 'skills', 'builtin', 'demo.md'))
    const store2 = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store2.init()
    expect(existsSync(path.join(dirs.userData, 'skills', 'builtin', 'demo.md'))).toBe(false)
    dirs.cleanup()
  })

  it('list returns parsed skills', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    const items = await store.list()
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ name: 'demo', description: 'A test skill.', enabled: true, builtin: true })
    dirs.cleanup()
  })

  it('setEnabled persists across new store instance', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    await store.setEnabled('demo', false)
    const store2 = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store2.init()
    const items = await store2.list()
    expect(items[0]?.enabled).toBe(false)
    dirs.cleanup()
  })

  it('addCustom writes to custom/ and creates correct slug', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    const created = await store.addCustom({ name: 'my-skill', description: 'test', body: 'body content' })
    expect(created.name).toBe('my-skill')
    expect(created.filePath).toBe('custom/my-skill.md')
    expect(existsSync(path.join(dirs.userData, 'skills', 'custom', 'my-skill.md'))).toBe(true)
    dirs.cleanup()
  })

  it('addCustom rejects invalid slug (path traversal / non-kebab)', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    await expect(store.addCustom({ name: '../etc/passwd', description: 'x', body: 'x' })).rejects.toThrow()
    await expect(store.addCustom({ name: 'Foo Bar', description: 'x', body: 'x' })).rejects.toThrow()
    await expect(store.addCustom({ name: '中文', description: 'x', body: 'x' })).rejects.toThrow()
    dirs.cleanup()
  })

  it('addCustom auto-appends -2 on slug collision', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    await store.addCustom({ name: 'foo', description: 'a', body: 'a' })
    const second = await store.addCustom({ name: 'foo', description: 'b', body: 'b' })
    expect(second.name).toBe('foo-2')
    dirs.cleanup()
  })

  it('update metaPatch whitelist drops unknown fields', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    const updated = await store.update('demo', 'new body', { description: 'new desc', evil: 'x' } as never)
    expect(updated.description).toBe('new desc')
    expect((updated as Record<string, unknown>).evil).toBeUndefined()
    dirs.cleanup()
  })

  it('update can rename via metaPatch.name (file moves)', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    const updated = await store.update('demo', 'body', { name: 'renamed' })
    expect(updated.name).toBe('renamed')
    expect(updated.filePath).toBe('builtin/renamed.md')
    expect(existsSync(path.join(dirs.userData, 'skills', 'builtin', 'demo.md'))).toBe(false)
    expect(existsSync(path.join(dirs.userData, 'skills', 'builtin', 'renamed.md'))).toBe(true)
    dirs.cleanup()
  })

  it('deleteCustom removes custom file', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    await store.addCustom({ name: 'foo', description: 'x', body: 'x' })
    await store.deleteCustom('foo')
    expect(existsSync(path.join(dirs.userData, 'skills', 'custom', 'foo.md'))).toBe(false)
    dirs.cleanup()
  })

  it('deleteCustom throws on builtin', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    await expect(store.deleteCustom('demo')).rejects.toThrow(/builtin/)
    dirs.cleanup()
  })

  it('absolutePathOf returns abs path under skills root', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    const abs = await store.absolutePathOf('demo')
    expect(abs).toBe(path.join(dirs.userData, 'skills', 'builtin', 'demo.md'))
    dirs.cleanup()
  })
})
```

- [ ] **Step 4: Run the test to verify it fails**

```bash
pnpm -F desktop vitest run main/skills/skill-store.test.ts
```

Expected: FAIL with `Cannot find module './skill-store'` (file doesn't exist yet).

- [ ] **Step 5: Implement skill-store.ts**

Create `packages/desktop/main/skills/skill-store.ts`:

```typescript
import {
  existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync, renameSync, statSync,
} from 'node:fs'
import path from 'node:path'
import type { Skill, SkillListItem, SkillMeta } from '../../shared/ipc-contract'
import { parseFrontmatter, serializeWithFrontmatter } from '../prompts/prompt-store'

const BUILTIN_DIR = 'builtin'
const CUSTOM_DIR = 'custom'
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/

export interface SkillStoreOptions {
  userDataDir: string                                  // <userData>; store lives at <userData>/skills/
  builtinDir: string                                   // path to packaged builtin .md source dir
}

export function createSkillStore(options: SkillStoreOptions) {
  const skillsRoot = path.join(options.userDataDir, 'skills')

  function fileAbs(filePath: string): string {
    return path.join(skillsRoot, filePath)
  }

  async function init(): Promise<void> {
    const exists = existsSync(skillsRoot)
    if (!exists) {
      mkdirSync(path.join(skillsRoot, BUILTIN_DIR), { recursive: true })
      mkdirSync(path.join(skillsRoot, CUSTOM_DIR), { recursive: true })
      copyDir(options.builtinDir, path.join(skillsRoot, BUILTIN_DIR))
    } else {
      mkdirSync(path.join(skillsRoot, CUSTOM_DIR), { recursive: true })
      mkdirSync(path.join(skillsRoot, BUILTIN_DIR), { recursive: true })
    }
  }

  function copyDir(src: string, dest: string): void {
    if (!existsSync(src)) return
    mkdirSync(dest, { recursive: true })
    for (const name of readdirSync(src)) {
      if (!name.endsWith('.md')) continue
      writeFileSync(path.join(dest, name), readFileSync(path.join(src, name), 'utf-8'), 'utf-8')
    }
  }

  function loadFile(filePath: string): Skill | null {
    const abs = fileAbs(filePath)
    if (!existsSync(abs)) return null
    const raw = readFileSync(abs, 'utf-8')
    const { meta, body } = parseFrontmatter(raw)
    const name = (meta.name && typeof meta.name === 'string') ? meta.name : path.basename(filePath, '.md')
    const description = (meta.description && typeof meta.description === 'string') ? meta.description : ''
    const enabled = String(meta.enabled).toLowerCase() !== 'false'    // defaults to true unless explicitly 'false'
    const mtime = statSync(abs).mtime.toISOString()
    return {
      name,
      description,
      enabled,
      body,
      filePath,
      builtin: filePath.startsWith(`${BUILTIN_DIR}/`),
      lastUpdated: mtime,
    }
  }

  function listDir(dir: 'builtin' | 'custom'): Skill[] {
    const abs = path.join(skillsRoot, dir)
    if (!existsSync(abs)) return []
    const result: Skill[] = []
    for (const name of readdirSync(abs)) {
      if (!name.endsWith('.md')) continue
      const sk = loadFile(`${dir}/${name}`)
      if (sk) result.push(sk)
    }
    return result
  }

  async function list(): Promise<SkillListItem[]> {
    const all = [...listDir('builtin'), ...listDir('custom')]
    return all
      .sort((a, b) => {
        if (a.builtin !== b.builtin) return a.builtin ? -1 : 1
        return a.name.localeCompare(b.name)
      })
      .map(({ body: _b, ...meta }) => meta)
  }

  async function get(name: string): Promise<Skill | null> {
    const builtinPath = `${BUILTIN_DIR}/${name}.md`
    if (existsSync(fileAbs(builtinPath))) return loadFile(builtinPath)
    const customPath = `${CUSTOM_DIR}/${name}.md`
    if (existsSync(fileAbs(customPath))) return loadFile(customPath)
    return null
  }

  function writeSkill(skill: Skill): void {
    const fm: Record<string, string | undefined> = {
      name: skill.name,
      description: skill.description,
      enabled: skill.enabled ? 'true' : 'false',
    }
    writeFileSync(fileAbs(skill.filePath), serializeWithFrontmatter(fm, skill.body), 'utf-8')
  }

  function uniqueSlug(base: string, dir: 'builtin' | 'custom'): string {
    let candidate = base
    let n = 2
    while (existsSync(fileAbs(`${dir}/${candidate}.md`))) {
      candidate = `${base}-${n}`
      n += 1
    }
    return candidate
  }

  async function setEnabled(name: string, enabled: boolean): Promise<Skill> {
    const cur = await get(name)
    if (!cur) throw new Error(`SkillStore.setEnabled: not found: ${name}`)
    const next: Skill = { ...cur, enabled }
    writeSkill(next)
    next.lastUpdated = statSync(fileAbs(next.filePath)).mtime.toISOString()
    return next
  }

  async function update(
    name: string,
    body: string,
    metaPatch?: Partial<Pick<SkillMeta, 'name' | 'description'>>,
  ): Promise<Skill> {
    const cur = await get(name)
    if (!cur) throw new Error(`SkillStore.update: not found: ${name}`)
    // Whitelist patch fields (BL2 pattern from P4-3 BC1)
    const safePatch: { name?: string; description?: string } = {}
    if (metaPatch && typeof metaPatch.name === 'string') safePatch.name = metaPatch.name
    if (metaPatch && typeof metaPatch.description === 'string') safePatch.description = metaPatch.description

    let nextName = cur.name
    let nextFilePath = cur.filePath
    if (safePatch.name && safePatch.name !== cur.name) {
      if (!SLUG_RE.test(safePatch.name)) {
        throw new Error(`SkillStore.update: invalid slug: ${safePatch.name}`)
      }
      const dir = cur.builtin ? 'builtin' : 'custom'
      const unique = uniqueSlug(safePatch.name, dir)
      nextName = unique
      nextFilePath = `${dir}/${unique}.md`
      renameSync(fileAbs(cur.filePath), fileAbs(nextFilePath))
    }

    const next: Skill = {
      ...cur,
      name: nextName,
      filePath: nextFilePath,
      body,
      description: safePatch.description ?? cur.description,
    }
    writeSkill(next)
    next.lastUpdated = statSync(fileAbs(next.filePath)).mtime.toISOString()
    return next
  }

  async function addCustom(input: { name: string; description: string; body: string }): Promise<Skill> {
    if (!SLUG_RE.test(input.name)) {
      throw new Error(`SkillStore.addCustom: invalid slug: ${input.name}`)
    }
    const unique = uniqueSlug(input.name, 'custom')
    const filePath = `${CUSTOM_DIR}/${unique}.md`
    const skill: Skill = {
      name: unique,
      description: input.description,
      enabled: true,
      body: input.body,
      filePath,
      builtin: false,
      lastUpdated: new Date().toISOString(),
    }
    writeSkill(skill)
    skill.lastUpdated = statSync(fileAbs(filePath)).mtime.toISOString()
    return skill
  }

  async function deleteCustom(name: string): Promise<void> {
    const cur = await get(name)
    if (!cur) return
    if (cur.builtin) throw new Error(`SkillStore.deleteCustom: cannot delete builtin: ${name}`)
    rmSync(fileAbs(cur.filePath), { force: true })
  }

  async function absolutePathOf(name: string): Promise<string | null> {
    const cur = await get(name)
    return cur ? fileAbs(cur.filePath) : null
  }

  return { init, list, get, setEnabled, update, addCustom, deleteCustom, absolutePathOf }
}

export type SkillStore = ReturnType<typeof createSkillStore>
```

- [ ] **Step 6: Run tests — verify all pass**

```bash
pnpm -F desktop vitest run main/skills/skill-store.test.ts
```

Expected: PASS, 11 tests green.

- [ ] **Step 7: Write builtin × 4 .md files**

Create `packages/desktop/main/skills/builtin/rhythm-analyst.md`:

```markdown
---
name: rhythm-analyst
description: 用于审阅章节草稿时识别叙事节奏断点——信息倾倒后跟着冗长对话冷场、过场缺失、场景拖过钩子的失速段。
enabled: true
---

# 节奏分析师

## 任务

读一段章节草稿，找出节奏不稳的地方：信息密度突变、对话过长、场景缺乏推力、钩子没有及时回收。把问题点标出来并给出短小建议，不要重写原文。

## 检查清单

- 单段超 4 行连续描写而无动作/对话变奏的位置
- 大段对白（>6 来回）中是否插入动作/内心戏调剂
- 信息倾倒（设定/世界观/履历）连续超 2 段未推进剧情
- 场景结束前是否埋好下一场景的钩子或情绪牵引
- 镜头切换（POV / 时间 / 地点）是否有过渡，避免突兀跳切

## 输出格式

按"位置 · 问题 · 建议"三段式列出 ≤ 5 条，每条不超过 80 字。最后用一句话总结整章节奏松紧分布。
```

Create `packages/desktop/main/skills/builtin/style-reviewer.md`:

```markdown
---
name: style-reviewer
description: 用于检查章节内文风一致性——人称口吻、句长波动、修辞密度、词汇层次是否符合本书既定基调。
enabled: true
---

# 文风审校

## 任务

审阅本章是否偏离本书既定文风（语气、人称、修辞层次、用词雅俗）。指出偏离段落与基调要求的差距，给修改方向，不替写。

## 检查清单

- 第三人称限知 vs 全知 vs 第一人称是否混用
- 文白比例突变（突然过度书面 / 突然过度口语）
- 修辞密度（比喻/象征/排比）是否符合本章场景张力
- 角色对白用词是否贴合其身份与场景
- 重复词、口头禅、AI 味套句（"他知道""一股 XX 涌上心头""值得注意的是"）

## 输出格式

按"段落引用（前 15 字…后 15 字） · 偏离点 · 调整方向"列出 ≤ 5 条。末尾一句话评本章整体文风稳定度。
```

Create `packages/desktop/main/skills/builtin/character-archetype.md`:

```markdown
---
name: character-archetype
description: 用于分析角色塑造时识别原型对照——这个人物在符号学上对应哪种原型、行为是否贴合、是否落入扁平刻板。
enabled: true
---

# 人物原型师

## 任务

对一个角色（用户指明姓名或当前章节主要登场者）做原型分析：他/她最接近哪种叙事原型（导师 / 阴影 / 守门人 / 骗徒 / 英雄 等），行为是否贴合该原型应有的张力，是否落入"完美无缺"或"无脑反派"的扁平模板。

## 检查清单

- 该角色本章动作驱动力是什么（欲望 / 恐惧 / 责任）
- 是否有 1-2 处弱点、犹豫、反差让人物立体
- 与对手 / 同伴的关系是符号意义上互补还是雷同
- 对白与行动是否一致；有无 "说一套做一套" 的张力
- 是否落入纯善 / 纯恶 / 圣母 / 杀人狂等扁平刻板

## 输出格式

三段：① 原型判断 + 理由（≤ 80 字）② 本章表现贴合度（高/中/低 + 1-2 例证）③ 一句改进建议。
```

Create `packages/desktop/main/skills/builtin/chapter-structure.md`:

```markdown
---
name: chapter-structure
description: 用于检查章节宏观结构——是否符合三幕 / 起承转合 / 场景—序列编排，钩子与回收是否到位。
enabled: true
---

# 章节结构师

## 任务

审阅本章宏观结构：是否有清晰的"起 → 承 → 转 → 合"或三幕节拍，开头钩子是否抓住，结尾钩子是否埋下，场景—序列（scene-sequel）编排是否完整。

## 检查清单

- 开篇 200 字内是否有"钩子"（悬念 / 冲突 / 异常）
- 中段是否有 1-2 处"转"（信息揭露 / 反转 / 决定）推动节奏
- 结尾 200 字是否埋下次章诱因，避免"完整收束 + 无续动力"
- 场景（角色目标 + 冲突 + 灾难）后是否有序列（反应 + 困境 + 决定）配套
- 是否有 1-2 段对前章伏笔的呼应或对未来伏笔的播种

## 输出格式

按"开 / 中 / 末 / 伏笔"四段列出本章对应内容（每段 ≤ 60 字）+ 一句话评本章结构完整度。
```

- [ ] **Step 8: Run typecheck — verify build clean**

```bash
pnpm -F desktop typecheck
```

Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add packages/desktop/shared/ipc-contract.ts packages/desktop/main/skills/
git commit -m "$(cat <<'EOF'
P4-4 T1: skill-store factory + 4 builtin SKILL.md + types

- Add Skill/SkillMeta/SkillListItem types to shared/ipc-contract.ts
- Add IpcRequest/Response/RendererEvents entries for skills:* channels
- createSkillStore factory: init+list+get+setEnabled+update+addCustom+deleteCustom+absolutePathOf
- 4 builtin .md seeds with frontmatter (name/description/enabled) + 200-300 字 body
- Whitelist metaPatch (name/description only) — BL2 pattern from P4-3 BC1
- Slug validation /^[a-z0-9][a-z0-9-]*$/ rejects path traversal / non-kebab

11 unit tests pass.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 2: IPC handlers + preload bridge + main wire

**Files:**
- Create: `packages/desktop/main/ipc/skills-handlers.ts`
- Create: `packages/desktop/main/ipc/skills-handlers.test.ts`
- Modify: `packages/desktop/main/index.ts:16` (import) and after `wirePromptsHandlers` block (call)
- Modify: `packages/desktop/preload/index.ts:147` (add `skills:` block alongside `prompts:`) and the `events:` block

- [ ] **Step 1: Write the failing IPC integration test**

Create `packages/desktop/main/ipc/skills-handlers.test.ts`:

```typescript
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// Mock electron BEFORE importing handlers
const handlers = new Map<string, (e: unknown, payload: unknown) => unknown>()
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: {
    handle: (channel: string, fn: (e: unknown, payload: unknown) => unknown) => {
      handlers.set(channel, fn)
    },
  },
  shell: { showItemInFolder: vi.fn() },
}))

import { wireSkillsHandlers } from './skills-handlers'

function setupTempBuiltin(): { userData: string; builtinSrc: string; cleanup: () => void } {
  const root = mkdtempSync(path.join(tmpdir(), 'p4-4-ipc-'))
  const userData = path.join(root, 'userData')
  const builtinSrc = path.join(root, 'builtin')
  mkdirSync(userData, { recursive: true })
  mkdirSync(builtinSrc, { recursive: true })
  writeFileSync(
    path.join(builtinSrc, 'demo.md'),
    `---\nname: demo\ndescription: Test.\nenabled: true\n---\nbody`,
    'utf-8',
  )
  return { userData, builtinSrc, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

describe('skills IPC handlers', () => {
  beforeEach(() => {
    handlers.clear()
  })

  it('skills:set-enabled rejects extra fields (boolean-only path)', async () => {
    const dirs = setupTempBuiltin()
    await wireSkillsHandlers({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    const fn = handlers.get('skills:set-enabled')!
    const result = await fn({}, { name: 'demo', enabled: false, evil: 'inject' })
    expect(result).toMatchObject({ enabled: false })
    expect((result as Record<string, unknown>).evil).toBeUndefined()
    dirs.cleanup()
  })

  it('skills:update with malformed metaPatch.name rejects', async () => {
    const dirs = setupTempBuiltin()
    await wireSkillsHandlers({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    const fn = handlers.get('skills:update')!
    await expect(
      fn({}, { name: 'demo', body: 'x', metaPatch: { name: '../../passwd' } }),
    ).rejects.toThrow()
    dirs.cleanup()
  })

  it('skills:list returns SkillListItem array (no body)', async () => {
    const dirs = setupTempBuiltin()
    await wireSkillsHandlers({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    const fn = handlers.get('skills:list')!
    const items = await fn({}, undefined) as Array<Record<string, unknown>>
    expect(items).toHaveLength(1)
    expect(items[0]).not.toHaveProperty('body')
    expect(items[0]).toMatchObject({ name: 'demo', enabled: true })
    dirs.cleanup()
  })

  it('skills:add-custom + skills:delete-custom roundtrip', async () => {
    const dirs = setupTempBuiltin()
    await wireSkillsHandlers({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    const add = handlers.get('skills:add-custom')!
    const del = handlers.get('skills:delete-custom')!
    const list = handlers.get('skills:list')!
    await add({}, { name: 'mine', description: 'x', body: 'x' })
    let items = await list({}, undefined) as Array<unknown>
    expect(items).toHaveLength(2)
    await del({}, { name: 'mine' })
    items = await list({}, undefined) as Array<unknown>
    expect(items).toHaveLength(1)
    dirs.cleanup()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
pnpm -F desktop vitest run main/ipc/skills-handlers.test.ts
```

Expected: FAIL with `Cannot find module './skills-handlers'`.

- [ ] **Step 3: Implement skills-handlers.ts**

Create `packages/desktop/main/ipc/skills-handlers.ts`:

```typescript
import { BrowserWindow, ipcMain, shell } from 'electron'
import type { IpcRequest, IpcResponse } from '../../shared/ipc-contract'
import { createSkillStore } from '../skills/skill-store'

function broadcastSkillsChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue
    win.webContents.send('event:skills-changed', undefined)
  }
}

export interface WireSkillsHandlersOptions {
  userDataDir: string
  builtinDir: string
}

let store: ReturnType<typeof createSkillStore> | null = null

function requireStore(): NonNullable<typeof store> {
  if (!store) throw new Error('skills IPC handlers are not wired')
  return store
}

export async function wireSkillsHandlers(options: WireSkillsHandlersOptions): Promise<void> {
  store = createSkillStore(options)
  await store.init()

  ipcMain.handle('skills:list', async (): Promise<IpcResponse['skills:list']> => {
    return requireStore().list()
  })

  ipcMain.handle(
    'skills:get',
    async (_e, input: IpcRequest['skills:get']): Promise<IpcResponse['skills:get']> => {
      const sk = await requireStore().get(input.name)
      if (!sk) throw new Error(`skills:get: not found: ${input.name}`)
      return sk
    },
  )

  ipcMain.handle(
    'skills:update',
    async (_e, input: IpcRequest['skills:update']): Promise<IpcResponse['skills:update']> => {
      const out = await requireStore().update(input.name, input.body, input.metaPatch)
      broadcastSkillsChanged()
      return out
    },
  )

  ipcMain.handle(
    'skills:add-custom',
    async (_e, input: IpcRequest['skills:add-custom']): Promise<IpcResponse['skills:add-custom']> => {
      const out = await requireStore().addCustom({
        name: input.name,
        description: input.description,
        body: input.body,
      })
      broadcastSkillsChanged()
      return out
    },
  )

  ipcMain.handle(
    'skills:delete-custom',
    async (_e, input: IpcRequest['skills:delete-custom']): Promise<IpcResponse['skills:delete-custom']> => {
      await requireStore().deleteCustom(input.name)
      broadcastSkillsChanged()
    },
  )

  ipcMain.handle(
    'skills:set-enabled',
    async (_e, input: IpcRequest['skills:set-enabled']): Promise<IpcResponse['skills:set-enabled']> => {
      // Boolean-only path: ignore any extra fields beyond name + enabled
      const out = await requireStore().setEnabled(input.name, input.enabled === true)
      broadcastSkillsChanged()
      return out
    },
  )

  ipcMain.handle(
    'skills:reveal-in-folder',
    async (_e, input: IpcRequest['skills:reveal-in-folder']): Promise<IpcResponse['skills:reveal-in-folder']> => {
      const abs = await requireStore().absolutePathOf(input.name)
      if (abs) shell.showItemInFolder(abs)
    },
  )
}
```

- [ ] **Step 4: Wire handlers into main/index.ts**

Edit `packages/desktop/main/index.ts`.

After line 16 (`import { wirePromptsHandlers }`), add:

```typescript
import { wireSkillsHandlers } from './ipc/skills-handlers'
```

After the existing `resolveBuiltinPromptsDir` function (around line 58), add a sibling:

```typescript
function resolveBuiltinSkillsDir(): string {
  const appPath = app.getAppPath()
  const candidates = app.isPackaged
    ? [
        join(process.resourcesPath, 'skills-builtin'),
        join(appPath, 'main', 'skills', 'builtin'),
      ]
    : [
        join(appPath, 'main', 'skills', 'builtin'),
        join(__dirname, '..', '..', 'main', 'skills', 'builtin'),
        join(process.cwd(), 'main', 'skills', 'builtin'),
        join(process.cwd(), 'packages', 'desktop', 'main', 'skills', 'builtin'),
      ]
  return (
    candidates.find((candidate) => existsSync(candidate)) ??
    candidates[0] ??
    join(appPath, 'main', 'skills', 'builtin')
  )
}
```

After the existing `await wirePromptsHandlers({...})` block (around line 192), add:

```typescript
  await wireSkillsHandlers({
    userDataDir: app.getPath('userData'),
    builtinDir: resolveBuiltinSkillsDir(),
  })
```

- [ ] **Step 5: Add preload bridge for skills**

Edit `packages/desktop/preload/index.ts`.

Locate the `prompts: { ... }` block (around line 147). After its closing `}`, add:

```typescript
  skills: {
    list: (): Promise<IpcResponse['skills:list']> =>
      ipcRenderer.invoke('skills:list'),
    get: (name: string): Promise<IpcResponse['skills:get']> =>
      ipcRenderer.invoke('skills:get', { name } satisfies IpcRequest['skills:get']),
    update: (
      name: string,
      body: string,
      metaPatch?: IpcRequest['skills:update']['metaPatch'],
    ): Promise<IpcResponse['skills:update']> =>
      ipcRenderer.invoke('skills:update', { name, body, metaPatch } satisfies IpcRequest['skills:update']),
    addCustom: (
      input: IpcRequest['skills:add-custom'],
    ): Promise<IpcResponse['skills:add-custom']> =>
      ipcRenderer.invoke('skills:add-custom', input),
    deleteCustom: (name: string): Promise<IpcResponse['skills:delete-custom']> =>
      ipcRenderer.invoke('skills:delete-custom', { name } satisfies IpcRequest['skills:delete-custom']),
    setEnabled: (name: string, enabled: boolean): Promise<IpcResponse['skills:set-enabled']> =>
      ipcRenderer.invoke('skills:set-enabled', { name, enabled } satisfies IpcRequest['skills:set-enabled']),
    revealInFolder: (name: string): Promise<IpcResponse['skills:reveal-in-folder']> =>
      ipcRenderer.invoke('skills:reveal-in-folder', { name } satisfies IpcRequest['skills:reveal-in-folder']),
  },
```

Then locate the `events:` block (around line 360 — has `onPromptsChanged`). After `onPromptsChanged`, add:

```typescript
    onSkillsChanged: (cb: () => void): (() => void) =>
      subscribe('event:skills-changed', cb),
```

- [ ] **Step 6: Run all tests + typecheck**

```bash
pnpm -F desktop vitest run main/ipc/skills-handlers.test.ts
pnpm -F desktop vitest run main/skills/
pnpm -F desktop typecheck
```

Expected: 4 IPC tests pass, 11 store tests pass, typecheck green.

- [ ] **Step 7: Commit**

```bash
git add packages/desktop/main/ipc/skills-handlers.ts packages/desktop/main/ipc/skills-handlers.test.ts packages/desktop/main/index.ts packages/desktop/preload/index.ts
git commit -m "$(cat <<'EOF'
P4-4 T2: skills IPC handlers + preload bridge + main wire

- wireSkillsHandlers: 7 ipcMain.handle (list/get/update/add-custom/delete-custom/set-enabled/reveal-in-folder)
- broadcastSkillsChanged after mutations → event:skills-changed
- set-enabled boolean-only path: input.enabled === true coercion ignores injection attempts
- preload window.muses.skills.* surface + events.onSkillsChanged
- main/index.ts: resolveBuiltinSkillsDir + invoke wireSkillsHandlers after prompts

4 IPC integration tests pass.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: SkillsContext + Provider mount in App

**Files:**
- Create: `packages/desktop/renderer/src/contexts/SkillsContext.tsx`
- Modify: `packages/desktop/renderer/src/App.tsx` (wrap children in `<SkillsProvider>` sibling to `<PromptsProvider>`)

- [ ] **Step 1: Implement SkillsContext.tsx**

Create `packages/desktop/renderer/src/contexts/SkillsContext.tsx`:

```typescript
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Skill, SkillListItem, SkillMeta } from '../../../shared/ipc-contract'

export interface SkillsContextValue {
  list: SkillListItem[]
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
  get: (name: string) => Promise<Skill | null>
  update: (
    name: string,
    body: string,
    metaPatch?: Partial<Pick<SkillMeta, 'name' | 'description'>>,
  ) => Promise<Skill>
  addCustom: (input: { name: string; description: string; body: string }) => Promise<Skill>
  deleteCustom: (name: string) => Promise<void>
  setEnabled: (name: string, enabled: boolean) => Promise<Skill>
  revealInFolder: (name: string) => Promise<void>
}

const noProvider = (): never => { throw new Error('SkillsContext: no provider') }

export const SkillsContext = createContext<SkillsContextValue>({
  list: [],
  loading: true,
  error: null,
  refresh: async () => {},
  get: async () => null,
  update: async () => noProvider(),
  addCustom: async () => noProvider(),
  deleteCustom: async () => {},
  setEnabled: async () => noProvider(),
  revealInFolder: async () => {},
})

export function SkillsProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<SkillListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const items = await window.muses?.skills.list()
      if (items) setList(items)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const off = window.muses?.events.onSkillsChanged(() => void refresh())
    return () => { off?.() }
  }, [refresh])

  const get = useCallback<SkillsContextValue['get']>(async (name) => {
    if (!window.muses) return null
    try {
      return await window.muses.skills.get(name)
    } catch {
      return null
    }
  }, [])

  const update = useCallback<SkillsContextValue['update']>(async (name, body, metaPatch) => {
    return window.muses!.skills.update(name, body, metaPatch)
  }, [])

  const addCustom = useCallback<SkillsContextValue['addCustom']>(async (input) => {
    return window.muses!.skills.addCustom(input)
  }, [])

  const deleteCustom = useCallback<SkillsContextValue['deleteCustom']>(async (name) => {
    await window.muses!.skills.deleteCustom(name)
  }, [])

  const setEnabled = useCallback<SkillsContextValue['setEnabled']>(async (name, enabled) => {
    return window.muses!.skills.setEnabled(name, enabled)
  }, [])

  const revealInFolder = useCallback<SkillsContextValue['revealInFolder']>(async (name) => {
    await window.muses!.skills.revealInFolder(name)
  }, [])

  const value: SkillsContextValue = useMemo(() => ({
    list, loading, error, refresh, get, update, addCustom, deleteCustom, setEnabled, revealInFolder,
  }), [list, loading, error, refresh, get, update, addCustom, deleteCustom, setEnabled, revealInFolder])

  return <SkillsContext.Provider value={value}>{children}</SkillsContext.Provider>
}

export function useSkills(): SkillsContextValue {
  return useContext(SkillsContext)
}
```

- [ ] **Step 2: Mount SkillsProvider in App.tsx**

Open `packages/desktop/renderer/src/App.tsx`. Locate the `<PromptsProvider>` JSX block (use Grep). Wrap children as a sibling:

Before:
```tsx
<PromptsProvider>
  {/* ...rest of tree... */}
</PromptsProvider>
```

After:
```tsx
<PromptsProvider>
  <SkillsProvider>
    {/* ...rest of tree... */}
  </SkillsProvider>
</PromptsProvider>
```

Add import at top of file:

```typescript
import { SkillsProvider } from './contexts/SkillsContext'
```

- [ ] **Step 3: Run typecheck**

```bash
pnpm -F desktop typecheck
```

Expected: PASS. If typecheck fails because `window.muses.skills` is not on the global type, confirm preload bridge in T2 is committed and `window.muses` global type definition picks it up automatically via the api object inference. If still failing, the global `window.muses` type may be augmented explicitly in `packages/desktop/preload/global.d.ts` or `renderer/src/global.d.ts` — find via `grep -r "interface Muses" packages/desktop/preload packages/desktop/renderer` and extend.

- [ ] **Step 4: Commit**

```bash
git add packages/desktop/renderer/src/contexts/SkillsContext.tsx packages/desktop/renderer/src/App.tsx
git commit -m "$(cat <<'EOF'
P4-4 T3: SkillsContext provider + App mount

- SkillsProvider hooks into window.muses.skills + events.onSkillsChanged
- useSkills returns { list, loading, error, refresh, get, update, addCustom, deleteCustom, setEnabled, revealInFolder }
- Mounted sibling-to PromptsProvider in App.tsx tree

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 4: SettingsModal nav entry + SettingsSkillsPage skeleton (list pane only)

**Files:**
- Modify: `packages/desktop/renderer/src/components/settings/SettingsModal.tsx` (add 'skills' to PAGES, Page union, body switch)
- Create: `packages/desktop/renderer/src/components/settings/SettingsSkillsPage.tsx`
- Create: `packages/desktop/renderer/src/components/settings/SkillList.tsx`

- [ ] **Step 1: Patch SettingsModal.tsx**

Edit `packages/desktop/renderer/src/components/settings/SettingsModal.tsx`:

Add import near the top:
```typescript
import { SettingsSkillsPage } from './SettingsSkillsPage'
```

Locate the `IconSettings, IconSparkle, IconTerminal, IconX` import. Check if `IconBolt` exists in `../icons`:

```bash
grep -n "IconBolt\|IconZap\|IconLightning" packages/desktop/renderer/src/components/icons/*
```

If `IconBolt` exists, add to import. If not, reuse `IconSparkle` for Skills (acceptable — same visual family as Prompts).

Update `Page` union from:
```typescript
type Page = 'providers' | 'prompts' | 'logs'
```
to:
```typescript
type Page = 'providers' | 'prompts' | 'skills' | 'logs'
```

Update `PAGES` array. Insert between `prompts` and `logs`:
```typescript
const PAGES: PageMeta[] = [
  { id: 'providers', label: 'Providers', hint: '模型来源、API key、采样参数', Icon: IconSettings },
  { id: 'prompts',   label: '提示词',     hint: '内置预设 + 自定义指令',         Icon: IconSparkle },
  { id: 'skills',    label: 'Skills',    hint: '可激活的写作技能包',           Icon: IconSparkle }, // or IconBolt if available
  { id: 'logs',      label: '日志',       hint: '请求记录与错误追踪',           Icon: IconTerminal },
]
```

In the body switch (after the `prompts` case, around line 95):

```tsx
{page === 'skills' && (
  <SettingsSkillsPage
    {...(initialSelectedId !== undefined ? { initialSelectedId } : {})}
  />
)}
```

- [ ] **Step 2: Implement SettingsSkillsPage skeleton (list pane only, no detail yet)**

Create `packages/desktop/renderer/src/components/settings/SettingsSkillsPage.tsx`:

```typescript
import { useEffect, useState } from 'react'
import { useSkills } from '../../contexts/SkillsContext'
import { SkillList } from './SkillList'

export interface SettingsSkillsPageProps {
  initialSelectedId?: string
}

export function SettingsSkillsPage({ initialSelectedId }: SettingsSkillsPageProps = {}) {
  const { list, loading, error } = useSkills()
  const [activeName, setActiveName] = useState<string | null>(initialSelectedId ?? null)

  // Pick default selection if none
  useEffect(() => {
    if (activeName !== null) return
    if (list.length > 0 && list[0]) setActiveName(list[0].name)
  }, [activeName, list])

  if (loading) return <div className="settings-skills-page settings-skills-loading">加载中…</div>
  if (error) return <div className="settings-skills-page settings-skills-error">加载失败：{error}</div>

  return (
    <div className="settings-skills-page">
      <SkillList items={list} activeName={activeName} onSelect={setActiveName} />
      <div className="settings-skills-detail-placeholder">
        {activeName ? `[detail of ${activeName} — pending T5]` : '← 从左侧选择 skill'}
      </div>
    </div>
  )
}
```

- [ ] **Step 3: Implement SkillList.tsx**

Create `packages/desktop/renderer/src/components/settings/SkillList.tsx`:

```typescript
import { useMemo, useState } from 'react'
import type { SkillListItem } from '../../../../shared/ipc-contract'
import { IconChevronDown, IconChevronRight, IconSearch } from '../icons'

export interface SkillListProps {
  items: SkillListItem[]
  activeName: string | null
  onSelect: (name: string) => void
  onAdd?: () => void                   // wired in T7
}

interface Section {
  id: 'custom' | 'builtin'
  label: string
  items: SkillListItem[]
}

function classify(items: SkillListItem[]): Section[] {
  const personal = items.filter((s) => !s.builtin)
  const builtin = items.filter((s) => s.builtin)
  return [
    { id: 'custom', label: 'Personal skills', items: personal },
    { id: 'builtin', label: 'Built-in skills', items: builtin },
  ]
}

export function SkillList({ items, activeName, onSelect, onAdd }: SkillListProps) {
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<Record<Section['id'], boolean>>({ custom: true, builtin: true })

  const sections = useMemo(() => {
    const all = classify(items)
    const q = search.trim().toLowerCase()
    if (!q) return all
    return all.map((s) => ({ ...s, items: s.items.filter((it) => it.name.toLowerCase().includes(q)) }))
  }, [items, search])

  return (
    <aside className="skill-list">
      <header className="skill-list-head">
        <span className="skill-list-title">Skills</span>
        <div className="skill-list-actions">
          <button className="skill-list-icon-btn" aria-label="搜索" onClick={() => {/* search input always shown */}}>
            <IconSearch size={12} />
          </button>
          <button className="skill-list-icon-btn" aria-label="新建" onClick={onAdd}>+</button>
        </div>
      </header>
      <div className="skill-list-search">
        <input
          type="text"
          placeholder="搜索 skill…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <div className="skill-list-body">
        {sections.map((section) => (
          <div key={section.id} className="skill-list-section">
            <button
              className="skill-list-section-head"
              onClick={() => setOpen((o) => ({ ...o, [section.id]: !o[section.id] }))}
            >
              {open[section.id] ? <IconChevronDown size={11} /> : <IconChevronRight size={11} />}
              <span>{section.label}</span>
              <span className="skill-list-section-count">{section.items.length}</span>
            </button>
            {open[section.id] && (
              section.items.length === 0 ? (
                <div className="skill-list-empty">
                  {section.id === 'custom' ? '暂无自定义 skill — 点 + 新建' : '（空）'}
                </div>
              ) : (
                <ul className="skill-list-items">
                  {section.items.map((s) => (
                    <li key={s.name}>
                      <button
                        className={`skill-row${activeName === s.name ? ' skill-row-active' : ''}`}
                        onClick={() => onSelect(s.name)}
                      >
                        {s.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )
            )}
          </div>
        ))}
      </div>
    </aside>
  )
}
```

- [ ] **Step 4: Run typecheck + tests**

```bash
pnpm -F desktop typecheck
pnpm -F desktop vitest run
```

Expected: PASS. Existing 447 tests still green.

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/renderer/src/components/settings/SettingsModal.tsx packages/desktop/renderer/src/components/settings/SettingsSkillsPage.tsx packages/desktop/renderer/src/components/settings/SkillList.tsx
git commit -m "$(cat <<'EOF'
P4-4 T4: SettingsModal Skills nav entry + page skeleton + list

- SettingsModal PAGES gains 'skills' between 'prompts' and 'logs'
- Page union extended; conditional render passes initialSelectedId
- SettingsSkillsPage shell with SkillList + placeholder detail pane
- SkillList: collapsible Personal/Built-in segments + search input + + button (onAdd wired later)
- Empty state for custom segment

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 5: SkillDetail view mode (Frontmatter card + Body view + ⋮ menu shell)

**Files:**
- Create: `packages/desktop/renderer/src/components/settings/SkillDetail.tsx`
- Create: `packages/desktop/renderer/src/components/settings/SkillFrontmatterCard.tsx`
- Create: `packages/desktop/renderer/src/components/settings/SkillBodyView.tsx`
- Modify: `packages/desktop/renderer/src/components/settings/SettingsSkillsPage.tsx` (use SkillDetail instead of placeholder)

- [ ] **Step 1: Implement SkillFrontmatterCard.tsx**

Create `packages/desktop/renderer/src/components/settings/SkillFrontmatterCard.tsx`:

```typescript
import type { Skill } from '../../../../shared/ipc-contract'

export interface SkillFrontmatterCardProps {
  skill: Skill
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
  } catch {
    return iso
  }
}

export function SkillFrontmatterCard({ skill }: SkillFrontmatterCardProps) {
  return (
    <section className="skill-fm-card" aria-label="Frontmatter">
      <div className="skill-fm-grid">
        <div className="skill-fm-field">
          <span className="skill-fm-label">Added by</span>
          <span className="skill-fm-value">{skill.builtin ? 'System' : 'You'}</span>
        </div>
        <div className="skill-fm-field">
          <span className="skill-fm-label">Last updated</span>
          <span className="skill-fm-value">{formatDate(skill.lastUpdated)}</span>
        </div>
        <div className="skill-fm-field">
          <span className="skill-fm-label">Trigger</span>
          <span className="skill-fm-value">Auto (when description matches)</span>
        </div>
      </div>
      <div className="skill-fm-desc">
        <span className="skill-fm-label">Description</span>
        <p>{skill.description}</p>
      </div>
    </section>
  )
}
```

- [ ] **Step 2: Implement SkillBodyView.tsx**

Create `packages/desktop/renderer/src/components/settings/SkillBodyView.tsx`:

```typescript
import { useState } from 'react'

export interface SkillBodyViewProps {
  body: string
}

type Mode = 'preview' | 'source'

function renderMarkdown(md: string): string {
  // Tiny inline markdown → HTML. Intentionally minimal — full markdown lib is YAGNI here.
  // Handles: # / ## / ### headings, **bold**, *italic*, - / 1. lists, paragraphs.
  // For unsupported syntax, falls back to escaped text inside <p>.
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const lines = md.split('\n')
  const out: string[] = []
  let inList: 'ul' | 'ol' | null = null
  const closeList = () => { if (inList) { out.push(`</${inList}>`); inList = null } }
  for (const raw of lines) {
    const line = raw.trimEnd()
    if (!line.trim()) { closeList(); continue }
    const h = line.match(/^(#{1,3})\s+(.*)$/)
    if (h) { closeList(); out.push(`<h${h[1]!.length}>${escape(h[2]!)}</h${h[1]!.length}>`); continue }
    const ul = line.match(/^- (.*)$/)
    if (ul) {
      if (inList !== 'ul') { closeList(); out.push('<ul>'); inList = 'ul' }
      out.push(`<li>${escape(ul[1]!)}</li>`)
      continue
    }
    const ol = line.match(/^\d+\. (.*)$/)
    if (ol) {
      if (inList !== 'ol') { closeList(); out.push('<ol>'); inList = 'ol' }
      out.push(`<li>${escape(ol[1]!)}</li>`)
      continue
    }
    closeList()
    let inline = escape(line)
    inline = inline.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    inline = inline.replace(/(?<![\*])\*([^*]+)\*(?![\*])/g, '<em>$1</em>')
    out.push(`<p>${inline}</p>`)
  }
  closeList()
  return out.join('\n')
}

export function SkillBodyView({ body }: SkillBodyViewProps) {
  const [mode, setMode] = useState<Mode>('preview')
  return (
    <section className="skill-body-view">
      <div className="skill-body-view-toolbar">
        <button
          className={`skill-body-view-mode${mode === 'preview' ? ' is-active' : ''}`}
          aria-label="渲染预览"
          onClick={() => setMode('preview')}
        >
          👁
        </button>
        <button
          className={`skill-body-view-mode${mode === 'source' ? ' is-active' : ''}`}
          aria-label="源码视图"
          onClick={() => setMode('source')}
        >
          {'</>'}
        </button>
      </div>
      {mode === 'preview' ? (
        <div className="skill-body-rendered" dangerouslySetInnerHTML={{ __html: renderMarkdown(body) }} />
      ) : (
        <pre className="skill-body-source"><code>{body}</code></pre>
      )}
    </section>
  )
}
```

- [ ] **Step 3: Implement SkillDetail.tsx (view mode only, ⋮ menu shell)**

Create `packages/desktop/renderer/src/components/settings/SkillDetail.tsx`:

```typescript
import { useEffect, useState } from 'react'
import { useSkills } from '../../contexts/SkillsContext'
import type { Skill } from '../../../../shared/ipc-contract'
import { SkillFrontmatterCard } from './SkillFrontmatterCard'
import { SkillBodyView } from './SkillBodyView'

export interface SkillDetailProps {
  name: string
}

export function SkillDetail({ name }: SkillDetailProps) {
  const ctx = useSkills()
  const [skill, setSkill] = useState<Skill | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    void ctx.get(name).then((sk) => { if (!cancelled) setSkill(sk) })
    return () => { cancelled = true }
  }, [ctx, name])

  if (!skill) return <div className="skill-detail-loading">加载中…</div>

  const handleToggleEnabled = async () => {
    const updated = await ctx.setEnabled(skill.name, !skill.enabled)
    setSkill(updated)
  }

  return (
    <section className="skill-detail">
      <header className="skill-detail-head">
        <h2 className="skill-detail-title" title={skill.name}>{skill.name}</h2>
        <div className="skill-detail-actions">
          <button
            className={`skill-toggle${skill.enabled ? ' is-on' : ''}`}
            onClick={handleToggleEnabled}
            aria-label={skill.enabled ? '禁用' : '启用'}
          >
            <span className="skill-toggle-knob" />
          </button>
          <button
            className="skill-detail-menu-btn"
            aria-label="更多操作"
            onClick={() => setMenuOpen((v) => !v)}
          >⋮</button>
          {menuOpen && (
            <div className="skill-detail-menu" role="menu">
              <button role="menuitem" disabled>Edit (T6)</button>
              <button role="menuitem" disabled>Reveal in folder (T6)</button>
              <button role="menuitem" disabled>Delete (T6)</button>
            </div>
          )}
        </div>
      </header>
      <SkillFrontmatterCard skill={skill} />
      <SkillBodyView body={skill.body} />
    </section>
  )
}
```

- [ ] **Step 4: Wire SkillDetail into SettingsSkillsPage**

Edit `packages/desktop/renderer/src/components/settings/SettingsSkillsPage.tsx`. Replace the placeholder div with `SkillDetail`:

```typescript
import { useEffect, useState } from 'react'
import { useSkills } from '../../contexts/SkillsContext'
import { SkillList } from './SkillList'
import { SkillDetail } from './SkillDetail'

export interface SettingsSkillsPageProps {
  initialSelectedId?: string
}

export function SettingsSkillsPage({ initialSelectedId }: SettingsSkillsPageProps = {}) {
  const { list, loading, error } = useSkills()
  const [activeName, setActiveName] = useState<string | null>(initialSelectedId ?? null)

  useEffect(() => {
    if (activeName !== null) return
    if (list.length > 0 && list[0]) setActiveName(list[0].name)
  }, [activeName, list])

  if (loading) return <div className="settings-skills-page settings-skills-loading">加载中…</div>
  if (error) return <div className="settings-skills-page settings-skills-error">加载失败：{error}</div>

  return (
    <div className="settings-skills-page">
      <SkillList items={list} activeName={activeName} onSelect={setActiveName} />
      {activeName ? (
        <SkillDetail name={activeName} />
      ) : (
        <div className="skill-detail-empty">← 从左侧选择 skill</div>
      )}
    </div>
  )
}
```

- [ ] **Step 5: Run typecheck + all tests**

```bash
pnpm -F desktop typecheck
pnpm -F desktop vitest run
```

Expected: PASS. 447+ tests still green.

- [ ] **Step 6: Commit**

```bash
git add packages/desktop/renderer/src/components/settings/SkillDetail.tsx packages/desktop/renderer/src/components/settings/SkillFrontmatterCard.tsx packages/desktop/renderer/src/components/settings/SkillBodyView.tsx packages/desktop/renderer/src/components/settings/SettingsSkillsPage.tsx
git commit -m "$(cat <<'EOF'
P4-4 T5: SkillDetail view mode + Frontmatter card + Body 👁/</> toggle

- SkillFrontmatterCard: readonly Added by / Last updated / Trigger (hardcoded "Auto (when description matches)") / Description
- SkillBodyView: tiny inline markdown renderer for preview + source mode toggle
- SkillDetail: title + Enabled toggle (live) + ⋮ menu shell (Edit/Reveal/Delete disabled until T6)
- SettingsSkillsPage wires SkillDetail in place of placeholder

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 6: Edit mode + Reveal + Delete + SkillEditForm

**Files:**
- Create: `packages/desktop/renderer/src/components/settings/SkillEditForm.tsx`
- Modify: `packages/desktop/renderer/src/components/settings/SkillDetail.tsx` (add edit state + actions)

- [ ] **Step 1: Implement SkillEditForm.tsx**

Create `packages/desktop/renderer/src/components/settings/SkillEditForm.tsx`:

```typescript
export interface SkillEditFormProps {
  name: string
  description: string
  body: string
  onChange: (patch: { name?: string; description?: string; body?: string }) => void
}

export function SkillEditForm({ name, description, body, onChange }: SkillEditFormProps) {
  return (
    <div className="skill-edit-form">
      <label className="skill-edit-field">
        <span className="skill-edit-label">Name (slug)</span>
        <input
          type="text"
          value={name}
          onChange={(e) => onChange({ name: e.target.value })}
          placeholder="kebab-case-slug"
        />
      </label>
      <label className="skill-edit-field">
        <span className="skill-edit-label">Description</span>
        <textarea
          value={description}
          onChange={(e) => onChange({ description: e.target.value })}
          rows={3}
          placeholder="用于…时触发；一句话 Use-when 描述"
        />
      </label>
      <label className="skill-edit-field">
        <span className="skill-edit-label">Body (markdown)</span>
        <textarea
          value={body}
          onChange={(e) => onChange({ body: e.target.value })}
          rows={18}
          className="skill-edit-body"
          placeholder="# 标题&#10;&#10;## 任务&#10;..."
        />
      </label>
    </div>
  )
}
```

- [ ] **Step 2: Extend SkillDetail with edit mode + actions**

Replace `packages/desktop/renderer/src/components/settings/SkillDetail.tsx` with:

```typescript
import { useEffect, useState } from 'react'
import { useSkills } from '../../contexts/SkillsContext'
import type { Skill } from '../../../../shared/ipc-contract'
import { SkillFrontmatterCard } from './SkillFrontmatterCard'
import { SkillBodyView } from './SkillBodyView'
import { SkillEditForm } from './SkillEditForm'

export interface SkillDetailProps {
  name: string
  onDeleted?: () => void           // notify parent so it can clear selection
}

interface Draft {
  name: string
  description: string
  body: string
}

export function SkillDetail({ name, onDeleted }: SkillDetailProps) {
  const ctx = useSkills()
  const [skill, setSkill] = useState<Skill | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [editMode, setEditMode] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    void ctx.get(name).then((sk) => {
      if (cancelled) return
      setSkill(sk)
      setEditMode(false)
      setDraft(null)
      setMenuOpen(false)
    })
    return () => { cancelled = true }
  }, [ctx, name])

  if (!skill) return <div className="skill-detail-loading">加载中…</div>

  const enterEdit = () => {
    setMenuOpen(false)
    setDraft({ name: skill.name, description: skill.description, body: skill.body })
    setEditMode(true)
  }

  const cancelEdit = () => {
    setEditMode(false)
    setDraft(null)
  }

  const handleSave = async () => {
    if (!draft) return
    setSaving(true)
    try {
      const updated = await ctx.update(
        skill.name,
        draft.body,
        {
          ...(draft.name !== skill.name ? { name: draft.name } : {}),
          ...(draft.description !== skill.description ? { description: draft.description } : {}),
        },
      )
      setSkill(updated)
      setEditMode(false)
      setDraft(null)
    } finally {
      setSaving(false)
    }
  }

  const handleToggleEnabled = async () => {
    const updated = await ctx.setEnabled(skill.name, !skill.enabled)
    setSkill(updated)
  }

  const handleReveal = async () => {
    setMenuOpen(false)
    await ctx.revealInFolder(skill.name)
  }

  const handleDelete = async () => {
    setMenuOpen(false)
    if (skill.builtin) return
    if (!window.confirm(`删除 ${skill.name}？此操作不可撤销。`)) return
    await ctx.deleteCustom(skill.name)
    onDeleted?.()
  }

  const isDirty = !!draft && (
    draft.name !== skill.name ||
    draft.description !== skill.description ||
    draft.body !== skill.body
  )

  return (
    <section className="skill-detail">
      <header className="skill-detail-head">
        <h2 className="skill-detail-title" title={skill.name}>{editMode && draft ? draft.name : skill.name}</h2>
        <div className="skill-detail-actions">
          {editMode ? (
            <>
              <button className="settings-btn-ghost" onClick={cancelEdit} disabled={saving}>取消</button>
              <button
                className="settings-btn-primary"
                onClick={handleSave}
                disabled={!isDirty || saving}
              >{saving ? '保存中…' : '保存'}</button>
            </>
          ) : (
            <>
              <button
                className={`skill-toggle${skill.enabled ? ' is-on' : ''}`}
                onClick={handleToggleEnabled}
                aria-label={skill.enabled ? '禁用' : '启用'}
              >
                <span className="skill-toggle-knob" />
              </button>
              <button
                className="skill-detail-menu-btn"
                aria-label="更多操作"
                onClick={() => setMenuOpen((v) => !v)}
              >⋮</button>
              {menuOpen && (
                <div className="skill-detail-menu" role="menu" onMouseLeave={() => setMenuOpen(false)}>
                  <button role="menuitem" onClick={enterEdit}>Edit</button>
                  <button role="menuitem" onClick={handleReveal}>Reveal in folder</button>
                  {!skill.builtin && (
                    <button role="menuitem" className="skill-detail-menu-danger" onClick={handleDelete}>Delete</button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </header>
      {editMode && draft ? (
        <SkillEditForm
          name={draft.name}
          description={draft.description}
          body={draft.body}
          onChange={(patch) => setDraft((d) => (d ? { ...d, ...patch } : d))}
        />
      ) : (
        <>
          <SkillFrontmatterCard skill={skill} />
          <SkillBodyView body={skill.body} />
        </>
      )}
    </section>
  )
}
```

- [ ] **Step 3: Wire onDeleted in SettingsSkillsPage**

Edit `packages/desktop/renderer/src/components/settings/SettingsSkillsPage.tsx`. Change the `<SkillDetail name={activeName} />` line to:

```typescript
<SkillDetail name={activeName} onDeleted={() => setActiveName(null)} />
```

- [ ] **Step 4: Run typecheck + all tests + manual build**

```bash
pnpm -F desktop typecheck
pnpm -F desktop vitest run
pnpm -F desktop build
```

Expected: PASS on all. Build PASS confirms no Vite production-mode breakage.

- [ ] **Step 5: Commit**

```bash
git add packages/desktop/renderer/src/components/settings/SkillEditForm.tsx packages/desktop/renderer/src/components/settings/SkillDetail.tsx packages/desktop/renderer/src/components/settings/SettingsSkillsPage.tsx
git commit -m "$(cat <<'EOF'
P4-4 T6: SkillDetail edit mode + Reveal + Delete actions

- SkillEditForm: name (slug) / description / body fields
- Edit mode entered via ⋮ → Edit; replaces FrontmatterCard + BodyView with form
- Save: ctx.update with conditional spread for name/description patches (only changed fields)
- Cancel: discard draft, return to view mode
- Reveal in folder: ctx.revealInFolder → main shell.showItemInFolder
- Delete (custom only): window.confirm + ctx.deleteCustom + parent clears selection via onDeleted

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 7: SkillsMenu rewrite + Composer wire + onAdd new skill flow

**Files:**
- Modify: `packages/desktop/renderer/src/components/composer-menus/SkillsMenu.tsx` (rewrite from hardcoded mock)
- Modify: `packages/desktop/renderer/src/components/canvas/Composer.tsx` (pass onOpenSettings to SkillsMenu)
- Modify: `packages/desktop/renderer/src/components/settings/SettingsSkillsPage.tsx` (wire SkillList onAdd)
- Create: `packages/desktop/renderer/src/components/composer-menus/SkillsMenu.test.tsx`

- [ ] **Step 1: Write the failing SkillsMenu test**

Create `packages/desktop/renderer/src/components/composer-menus/SkillsMenu.test.tsx`:

```typescript
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SkillsContext, type SkillsContextValue } from '../../contexts/SkillsContext'
import { SkillsMenu } from './SkillsMenu'

function makeCtx(overrides: Partial<SkillsContextValue> = {}): SkillsContextValue {
  return {
    list: [],
    loading: false,
    error: null,
    refresh: async () => {},
    get: async () => null,
    update: async () => { throw new Error() },
    addCustom: async () => { throw new Error() },
    deleteCustom: async () => {},
    setEnabled: vi.fn().mockResolvedValue({}),
    revealInFolder: async () => {},
    ...overrides,
  }
}

describe('SkillsMenu', () => {
  it('renders skills from context (including disabled)', () => {
    const ctx = makeCtx({
      list: [
        { name: 'a', description: 'A skill', enabled: true, filePath: 'builtin/a.md', builtin: true, lastUpdated: '2026-05-26T00:00:00Z' },
        { name: 'b', description: 'B skill', enabled: false, filePath: 'builtin/b.md', builtin: true, lastUpdated: '2026-05-26T00:00:00Z' },
      ],
    })
    render(
      <SkillsContext.Provider value={ctx}>
        <SkillsMenu />
      </SkillsContext.Provider>,
    )
    expect(screen.getByText('a')).toBeTruthy()
    expect(screen.getByText('b')).toBeTruthy()
    expect(screen.getByText('打开')).toBeTruthy()
    expect(screen.getByText('关闭')).toBeTruthy()
  })

  it('clicking pill calls setEnabled with toggle value', () => {
    const setEnabled = vi.fn().mockResolvedValue({})
    const ctx = makeCtx({
      list: [{ name: 'a', description: 'x', enabled: true, filePath: 'builtin/a.md', builtin: true, lastUpdated: '2026-05-26T00:00:00Z' }],
      setEnabled,
    })
    render(
      <SkillsContext.Provider value={ctx}>
        <SkillsMenu />
      </SkillsContext.Provider>,
    )
    fireEvent.click(screen.getByText('打开'))
    expect(setEnabled).toHaveBeenCalledWith('a', false)
  })

  it('footer button calls onOpenSettings', () => {
    const onOpenSettings = vi.fn()
    const ctx = makeCtx()
    render(
      <SkillsContext.Provider value={ctx}>
        <SkillsMenu onOpenSettings={onOpenSettings} />
      </SkillsContext.Provider>,
    )
    fireEvent.click(screen.getByText('管理 Skills →'))
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
  })

  it('empty state shows hint', () => {
    const ctx = makeCtx({ list: [] })
    render(
      <SkillsContext.Provider value={ctx}>
        <SkillsMenu />
      </SkillsContext.Provider>,
    )
    expect(screen.getByText(/暂无 skill/)).toBeTruthy()
  })
})
```

- [ ] **Step 2: Run test — expect failure**

```bash
pnpm -F desktop vitest run renderer/src/components/composer-menus/SkillsMenu.test.tsx
```

Expected: FAIL — current SkillsMenu has hardcoded mocks, doesn't read from context, doesn't accept `onOpenSettings`.

- [ ] **Step 3: Rewrite SkillsMenu.tsx**

Replace `packages/desktop/renderer/src/components/composer-menus/SkillsMenu.tsx` with:

```typescript
import { ChipMenu, CmItem } from './ChipMenu'
import { IconSparkle } from '../icons'
import { useSkills } from '../../contexts/SkillsContext'

export interface SkillsMenuProps {
  align?: 'left' | 'right'
  onOpenSettings?: () => void
}

export function SkillsMenu({ align = 'right', onOpenSettings }: SkillsMenuProps) {
  const { list, setEnabled } = useSkills()

  const handleToggle = (e: React.MouseEvent, name: string, current: boolean) => {
    e.stopPropagation()
    void setEnabled(name, !current)
  }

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
                onClick={(e) => handleToggle(e, s.name, s.enabled)}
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

- [ ] **Step 4: Wire Composer to pass onOpenSettings to SkillsMenu**

Edit `packages/desktop/renderer/src/components/canvas/Composer.tsx`. Locate the line `{openMenu === 'skills' && <SkillsMenu align="right" />}` (around line 320). Change to:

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

Confirm `onOpenSettings` prop exists on `Composer` (P4-3 added it for EditorPromptPanel). If absent, the search will guide where it was added. If still absent, fall back to: add `onOpenSettings?: (init?: { page?: string; selectedId?: string }) => void` to ComposerProps and let parent thread it through (mirror P4-3 wiring path).

- [ ] **Step 5: Wire SkillList onAdd in SettingsSkillsPage**

Edit `packages/desktop/renderer/src/components/settings/SettingsSkillsPage.tsx`. Add the new-skill flow:

```typescript
import { useEffect, useState } from 'react'
import { useSkills } from '../../contexts/SkillsContext'
import { SkillList } from './SkillList'
import { SkillDetail } from './SkillDetail'

export interface SettingsSkillsPageProps {
  initialSelectedId?: string
}

function makeUntitledSlug(existing: string[]): string {
  let n = 1
  while (existing.includes(`untitled-${n}`)) n += 1
  return `untitled-${n}`
}

export function SettingsSkillsPage({ initialSelectedId }: SettingsSkillsPageProps = {}) {
  const ctx = useSkills()
  const [activeName, setActiveName] = useState<string | null>(initialSelectedId ?? null)
  const [pendingEditName, setPendingEditName] = useState<string | null>(null)

  useEffect(() => {
    if (activeName !== null) return
    if (ctx.list.length > 0 && ctx.list[0]) setActiveName(ctx.list[0].name)
  }, [activeName, ctx.list])

  const handleAdd = async () => {
    const slug = makeUntitledSlug(ctx.list.map((s) => s.name))
    const created = await ctx.addCustom({ name: slug, description: '描述这个 skill 何时触发。', body: '# 新 skill\n\n指令正文……\n' })
    setActiveName(created.name)
    setPendingEditName(created.name)        // SkillDetail honors this and enters edit mode automatically
  }

  if (ctx.loading) return <div className="settings-skills-page settings-skills-loading">加载中…</div>
  if (ctx.error) return <div className="settings-skills-page settings-skills-error">加载失败：{ctx.error}</div>

  return (
    <div className="settings-skills-page">
      <SkillList items={ctx.list} activeName={activeName} onSelect={setActiveName} onAdd={() => void handleAdd()} />
      {activeName ? (
        <SkillDetail
          name={activeName}
          onDeleted={() => setActiveName(null)}
          {...(pendingEditName === activeName ? { startInEditMode: true } : {})}
        />
      ) : (
        <div className="skill-detail-empty">← 从左侧选择 skill</div>
      )}
    </div>
  )
}
```

- [ ] **Step 6: Extend SkillDetail to honor startInEditMode prop**

Edit `packages/desktop/renderer/src/components/settings/SkillDetail.tsx`. Add to props:

```typescript
export interface SkillDetailProps {
  name: string
  onDeleted?: () => void
  startInEditMode?: boolean
}
```

In `useEffect` that loads the skill, after `setSkill(sk)` lines:

```typescript
useEffect(() => {
  let cancelled = false
  void ctx.get(name).then((sk) => {
    if (cancelled) return
    setSkill(sk)
    if (sk && startInEditMode) {
      setDraft({ name: sk.name, description: sk.description, body: sk.body })
      setEditMode(true)
    } else {
      setEditMode(false)
      setDraft(null)
    }
    setMenuOpen(false)
  })
  return () => { cancelled = true }
}, [ctx, name, startInEditMode])
```

Update destructuring at component signature accordingly.

- [ ] **Step 7: Run typecheck + all tests**

```bash
pnpm -F desktop typecheck
pnpm -F desktop vitest run
```

Expected: 4 SkillsMenu tests pass, 447+ existing tests still green, typecheck clean.

- [ ] **Step 8: Commit**

```bash
git add packages/desktop/renderer/src/components/composer-menus/SkillsMenu.tsx packages/desktop/renderer/src/components/composer-menus/SkillsMenu.test.tsx packages/desktop/renderer/src/components/canvas/Composer.tsx packages/desktop/renderer/src/components/settings/SettingsSkillsPage.tsx packages/desktop/renderer/src/components/settings/SkillDetail.tsx
git commit -m "$(cat <<'EOF'
P4-4 T7: SkillsMenu rewrite (real data) + Composer wire + new-skill flow

- SkillsMenu: hardcoded 4 mocks deleted; reads useSkills().list (all skills, including disabled)
- Pill button toggles enabled via ctx.setEnabled with stopPropagation
- Footer "管理 Skills →" calls onOpenSettings (passed from Composer)
- Composer wires onOpenSettings → onOpenSettings?.({ page: 'skills' }) closing menu first
- SettingsSkillsPage onAdd: makeUntitledSlug + ctx.addCustom + auto-select + startInEditMode
- SkillDetail accepts startInEditMode prop for auto-enter on creation

4 SkillsMenu tests pass.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 8: CSS additions

**Files:**
- Modify: `packages/desktop/renderer/src/styles/p1-additions.css` (append new section at end)

- [ ] **Step 1: Append new CSS rules**

Open `packages/desktop/renderer/src/styles/p1-additions.css`. Append at end of file:

```css
/* ─── P4-4 Skills page ─────────────────────────────────────────────────── */

.settings-skills-page {
  display: grid;
  grid-template-columns: 260px 1fr;
  gap: 12px;
  height: 100%;
  min-height: 0;
}

.settings-skills-loading,
.settings-skills-error {
  padding: 24px;
  color: var(--text-3);
  text-align: center;
}

/* Left list */
.skill-list {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-right: 1px solid var(--border-subtle);
  padding-right: 8px;
}

.skill-list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 6px;
}

.skill-list-title {
  font-weight: 600;
  font-size: 13px;
  color: var(--text-1);
}

.skill-list-actions {
  display: flex;
  gap: 4px;
}

.skill-list-icon-btn {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: var(--text-3);
  cursor: pointer;
  border-radius: 4px;
}

.skill-list-icon-btn:hover {
  background: var(--surface-hover);
  color: var(--text-1);
}

.skill-list-search {
  padding: 0 6px 8px;
}

.skill-list-search input {
  width: 100%;
  padding: 4px 8px;
  font-size: 12px;
  border: 1px solid var(--border-subtle);
  border-radius: 4px;
  background: var(--color-sidebar);
  color: var(--text-1);
}

.skill-list-body {
  overflow-y: auto;
  min-height: 0;
  flex: 1;
}

.skill-list-section-head {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  padding: 4px 6px;
  background: transparent;
  border: none;
  color: var(--text-3);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  cursor: pointer;
}

.skill-list-section-count {
  margin-left: auto;
  color: var(--text-4);
}

.skill-list-empty {
  padding: 8px 12px;
  color: var(--text-4);
  font-size: 11px;
  font-style: italic;
}

.skill-list-items {
  list-style: none;
  margin: 0;
  padding: 0;
}

.skill-row {
  display: block;
  width: 100%;
  text-align: left;
  padding: 6px 12px;
  background: transparent;
  border: none;
  color: var(--text-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  cursor: pointer;
  border-radius: 4px;
}

.skill-row:hover {
  background: var(--surface-hover);
  color: var(--text-1);
}

.skill-row-active {
  background: var(--surface-hover-strong);
  color: var(--text-1);
  font-weight: 600;
}

/* Right detail */
.skill-detail {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 24px;
  gap: 16px;
}

.skill-detail-loading,
.skill-detail-empty {
  padding: 24px;
  color: var(--text-3);
  text-align: center;
}

.skill-detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  position: relative;
}

.skill-detail-title {
  margin: 0;
  font-size: 18px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: var(--text-1);
  overflow: hidden;
  text-overflow: ellipsis;
}

.skill-detail-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  position: relative;
}

.skill-detail-menu-btn {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  color: var(--text-3);
  font-size: 16px;
  cursor: pointer;
  border-radius: 4px;
}

.skill-detail-menu-btn:hover {
  background: var(--surface-hover);
  color: var(--text-1);
}

.skill-detail-menu {
  position: absolute;
  top: 100%;
  right: 0;
  margin-top: 4px;
  min-width: 160px;
  background: var(--color-panel);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 4px;
  box-shadow: 0 4px 16px rgba(0,0,0,0.4);
  z-index: 100;
  display: flex;
  flex-direction: column;
}

.skill-detail-menu button {
  display: block;
  width: 100%;
  text-align: left;
  padding: 6px 10px;
  background: transparent;
  border: none;
  color: var(--text-1);
  font-size: 12px;
  cursor: pointer;
  border-radius: 4px;
}

.skill-detail-menu button:hover:not(:disabled) {
  background: var(--surface-hover);
}

.skill-detail-menu button:disabled {
  color: var(--text-4);
  cursor: not-allowed;
}

.skill-detail-menu-danger {
  color: var(--accent-red, #ef4444) !important;
}

/* Frontmatter card */
.skill-fm-card {
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  padding: 12px 16px;
  background: var(--color-panel);
}

.skill-fm-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 16px;
  margin-bottom: 12px;
}

.skill-fm-field {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.skill-fm-label {
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-4);
}

.skill-fm-value {
  font-size: 12px;
  color: var(--text-2);
}

.skill-fm-desc {
  border-top: 1px solid var(--border-subtle);
  padding-top: 10px;
}

.skill-fm-desc p {
  margin: 4px 0 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-2);
}

/* Body view */
.skill-body-view {
  position: relative;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  background: var(--color-panel);
  overflow: hidden;
}

.skill-body-view-toolbar {
  position: absolute;
  top: 8px;
  right: 8px;
  display: flex;
  gap: 4px;
  z-index: 1;
}

.skill-body-view-mode {
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--color-sidebar);
  border: 1px solid var(--border-subtle);
  color: var(--text-3);
  font-size: 11px;
  cursor: pointer;
  border-radius: 4px;
}

.skill-body-view-mode.is-active {
  background: var(--brand-soft);
  color: var(--brand);
  border-color: var(--brand);
}

.skill-body-rendered {
  padding: 16px 20px 20px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-1);
}

.skill-body-rendered h1 {
  font-size: 18px;
  margin: 0 0 12px;
}

.skill-body-rendered h2 {
  font-size: 15px;
  margin: 16px 0 8px;
  color: var(--text-1);
}

.skill-body-rendered h3 {
  font-size: 13px;
  margin: 12px 0 6px;
  color: var(--text-2);
}

.skill-body-rendered ul,
.skill-body-rendered ol {
  padding-left: 22px;
  margin: 6px 0;
}

.skill-body-rendered li {
  margin: 4px 0;
}

.skill-body-rendered p {
  margin: 8px 0;
}

.skill-body-source {
  margin: 0;
  padding: 16px 20px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-2);
  white-space: pre-wrap;
  overflow-x: auto;
}

/* Edit form */
.skill-edit-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.skill-edit-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.skill-edit-label {
  font-size: 11px;
  color: var(--text-3);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.skill-edit-field input,
.skill-edit-field textarea {
  padding: 8px 10px;
  font-size: 12px;
  background: var(--color-panel);
  color: var(--text-1);
  border: 1px solid var(--border);
  border-radius: 4px;
  font-family: inherit;
}

.skill-edit-field input {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.skill-edit-body {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  resize: vertical;
}

/* Chip menu empty state (also used by SkillsMenu) */
.cm-empty {
  padding: 12px 14px;
  color: var(--text-4);
  font-size: 12px;
  font-style: italic;
  text-align: center;
}
```

- [ ] **Step 2: Verify no obvious style breakage**

```bash
pnpm -F desktop typecheck
pnpm -F desktop vitest run
```

Expected: PASS.

- [ ] **Step 3: Manual visual sanity check** (no automated test for CSS)

Run `pnpm -F desktop dev`. Open Settings → Skills → confirm:
- List shows Personal/Built-in segments
- Detail Frontmatter card visible with grid layout
- Body view toolbar buttons (👁 / `</>`) visible top-right
- ⋮ menu drops down from header
- No overlap, no missing-token gray boxes

Note any visual issue but do **not** spawn fix-it here — defer to T9 packaging or a hotfix iter if needed.

- [ ] **Step 4: Commit**

```bash
git add packages/desktop/renderer/src/styles/p1-additions.css
git commit -m "$(cat <<'EOF'
P4-4 T8: CSS for Skills page (list/detail/fm-card/body-view/edit-form)

Tokens used from project (--text-1..4, --brand, --brand-soft, --border, --border-subtle,
--color-panel, --color-sidebar, --surface-hover, --surface-hover-strong) — no
foreign tokens introduced.

Layout: 260px list + 1fr detail grid; detail vertical flex with FM card +
body view; edit form fields stacked. Body view markdown rendered + source
mode toggle styled.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 9: Packaging — electron-builder.yml + vite copy plugin

**Files:**
- Modify: `packages/desktop/electron-builder.yml` (add extraResources entry for skills builtin)
- Modify: `packages/desktop/electron.vite.config.ts` (extend existing vite copy plugin closeBundle)

- [ ] **Step 1: Read current electron-builder.yml**

```bash
cat packages/desktop/electron-builder.yml
```

Identify the `extraResources` block (added in P4-3 BC1 for `prompts-builtin`). It should look approximately:

```yaml
extraResources:
  - from: main/prompts/builtin
    to: prompts-builtin
    filter:
      - "**/*.md"
```

- [ ] **Step 2: Add skills entry to extraResources**

Edit `packages/desktop/electron-builder.yml`. Append to `extraResources` (keep existing entries intact):

```yaml
  - from: main/skills/builtin
    to: skills-builtin
    filter:
      - "**/*.md"
```

- [ ] **Step 3: Read current vite config**

```bash
cat packages/desktop/electron.vite.config.ts
```

Locate the existing vite copy plugin added in P4-3 BC1. It will have `closeBundle()` hook that mirrors `main/prompts/builtin` to `dist/main/prompts-builtin`.

- [ ] **Step 4: Extend vite copy plugin to mirror skills builtin**

In the `closeBundle` hook of the existing copy plugin, add a sibling copy after the prompts copy:

```typescript
// Inside the existing closeBundle hook, after the prompts copy:
const skillsSrc = path.join(__dirname, 'main', 'skills', 'builtin')
const skillsDest = path.join(__dirname, 'dist', 'main', 'skills-builtin')
if (existsSync(skillsSrc)) {
  cpSync(skillsSrc, skillsDest, { recursive: true })
}
```

(Imports `existsSync`, `cpSync`, `path` are already in scope from P4-3 BC1; if not, add `import { cpSync, existsSync } from 'node:fs'` and `import path from 'node:path'` at top.)

- [ ] **Step 5: Run production build**

```bash
pnpm -F desktop build
```

Expected: PASS. Then verify `dist/main/skills-builtin/` exists with 4 `.md` files:

```bash
ls packages/desktop/dist/main/skills-builtin/
```

Expected output:
```
character-archetype.md  chapter-structure.md  rhythm-analyst.md  style-reviewer.md
```

- [ ] **Step 6: Commit**

```bash
git add packages/desktop/electron-builder.yml packages/desktop/electron.vite.config.ts
git commit -m "$(cat <<'EOF'
P4-4 T9: package skills builtin for production

- electron-builder.yml extraResources: main/skills/builtin → skills-builtin/ (matches P4-3 prompts pattern)
- vite copy plugin closeBundle mirror: main/skills/builtin → dist/main/skills-builtin
- main/index.ts resolveBuiltinSkillsDir already picks process.resourcesPath/skills-builtin when app.isPackaged

Build PASS; dist/main/skills-builtin contains 4 .md files.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 10: Cross-commit Opus DRB (Deep Review Block)

**Files:** (no code modification — review pass; fix-forward commits land separately if blockers found)

- [ ] **Step 1: Compute commit range**

```bash
git log --oneline | head -15
```

Identify the SHA of the commit immediately before T1 ("the last commit on `ea99fc1` or whatever was tip when this plan started"). Call it `BASE_SHA`. The DRB scope is `BASE_SHA..HEAD`.

- [ ] **Step 2: Dispatch Opus subagent for DRB**

Use the Agent tool with `model: "opus"`. Prompt template:

```
Read GEMINI.md at project root first — design conventions + 反例 cheatsheet 都在里面.

Then deep-review the P4-4 Settings · Skills Page sub-project, commits BASE_SHA..HEAD (replace with actual SHA range).

Spec: docs/superpowers/specs/2026-05-26-p4-4-settings-skills-page-design.md
Plan: docs/superpowers/plans/2026-05-26-p4-4-settings-skills-page.md

Scope of review:
1. Security: skills:* IPC handlers — metaPatch whitelist, slug validation, path traversal defense, builtin protection, set-enabled boolean coercion. Compare against P4-3 BC1 BL1/BL2/BL3 lessons.
2. Type safety: any `as any` / `as never` / `as unknown` in production code? GEMINI §13 zero-tolerance.
3. Packaging: extraResources path correctness, vite copy plugin parity with dev/packaged resolution in main/index.ts resolveBuiltinSkillsDir.
4. Edge cases: rename collision, deleting active selection, edit while toggling enabled, empty list states.
5. CSS token usage: any `var(--surface)` / `var(--surface-sunken)` / `var(--text-primary)` foreign tokens that don't exist in tokens.css? (P4-1 BC1 trap.)
6. exactOptionalPropertyTypes compatibility — any `prop?: X` passed with possibly-undefined value without conditional spread.
7. Test coverage gaps for production-only code paths.

Return:
- BLOCKER list (BL1, BL2, ...) — each with file:line + concrete fix
- nit list (optional polish, not blocking ship)
- overall verdict: SHIP / FIX-FORWARD / REVERT

Be terse. Don't summarize what works — focus on what's broken or risky.
```

- [ ] **Step 3: Triage Opus report**

For each BLOCKER:
- If trivial (1-line fix), apply directly + commit `P4-4 BC1: <fix description>` with reference to Opus finding.
- If non-trivial, write a sub-task line: `- [ ] BL<N>: <description> → fix-forward commit pending`
- If false positive, document why in commit message of subsequent commits or in a streaming entry.

If overall verdict is REVERT, stop and bring findings back to user before any destructive operation.

- [ ] **Step 4: Re-run full check after fix-forward (if any)**

```bash
pnpm -F desktop typecheck
pnpm -F desktop vitest run
pnpm -F desktop build
```

Expected: PASS. If anything regresses, fix-forward another BC commit.

- [ ] **Step 5: Manual smoke checklist** (run after all BCs land)

Refer to spec §12 smoke checklist (10 items). Run all 10. User signs off — at this point the sub-project ships.

---

## Self-Review

After writing this plan, checking against spec:

**Spec coverage:**
- §4 Page layout → T4 + T5 + T6 (list + detail view + edit mode)
- §5.1 Frontmatter schema → T1 step 1 (types) + T1 step 5 (store), §5.2 storage layout → T1 step 5 (createSkillStore init)
- §5.3 packaged builtin source resolution → T2 step 4 (main wire) + T9 (packaging)
- §5.4 builtin × 4 → T1 step 7 (writes 4 .md files with bodies)
- §6 IPC + contracts → T1 step 1 (types in ipc-contract.ts) + T2 (handlers + preload)
- §6.4 security defense → T1 store impl + T2 IPC handler set-enabled boolean coercion + skill-store tests + ipc-handler tests
- §7 backend modules → T1 + T2
- §8 frontend components → T3 (Context) + T4 (Modal nav + page skeleton + list) + T5 (detail view) + T6 (edit mode)
- §9 wire-up → T7 (SkillsMenu rewrite + Composer)
- §10 packaging → T9
- §11 testing → T1 store tests + T2 IPC tests + T7 SkillsMenu test
- §12 smoke checklist → T10 step 5 manual smoke
- §13 Decision log → spec only, no plan task needed
- §14 open questions → addressed inline in tasks (plain textarea body editor T6, mtime from statSync T1, IconBolt fallback to IconSparkle T4, plain `<pre><code>` source view T5)

**Placeholder scan:** No "TBD" / "TODO" / "implement later" patterns found. Every step has either explicit code or explicit command + expected output.

**Type consistency check:**
- `SkillMeta` / `Skill` / `SkillListItem` declared in T1 step 1, used in T1 store, T2 IPC, T3 Context, T4-T7 UI — consistent across tasks.
- IPC channels: `skills:list / skills:get / skills:update / skills:add-custom / skills:delete-custom / skills:set-enabled / skills:reveal-in-folder` — used consistently in T1 step 1 (types), T2 (handlers + preload), T3 (context calls).
- `useSkills()` returns `{ list, loading, error, refresh, get, update, addCustom, deleteCustom, setEnabled, revealInFolder }` — declared in T3, consumed by T5 (SkillDetail) / T6 (extended SkillDetail) / T7 (SkillsMenu + SettingsSkillsPage).
- `Skill.filePath` field used in T1 store (write target), T5 (Card displays nothing from filePath), T6 (passed via update). Consistent.
- `Skill.lastUpdated` ISO string used in T1 (statSync.mtime.toISOString()) + T5 (formatDate). Consistent.

No issues found. Plan is ready for execution.

---

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-05-26-p4-4-settings-skills-page.md`. Two execution options:

**1. Subagent-Driven (recommended)** — Dispatch fresh subagent per task (Codex for T1/T2/T9 backend + packaging, agy for T3/T4/T5/T6/T7/T8 frontend + CSS), Opus DRB at T10. Two-stage review between tasks: per-task verify can be skipped per current routing decision, but cross-commit Opus DRB at T10 is mandatory.

**2. Inline Execution** — Execute tasks in this session using executing-plans, batch with checkpoints. Slower per-task but parent in control.

Which approach?
