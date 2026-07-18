import {
  existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync, renameSync, statSync,
} from 'node:fs'
import path from 'node:path'
import type { Skill, SkillListItem, SkillMeta } from '../../shared/ipc-contract'
import { parseFrontmatter, serializeWithFrontmatter } from '../prompts/prompt-store'

const BUILTIN_DIR = 'builtin'
const CUSTOM_DIR = 'custom'
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/
const SHORT_RE = /^[A-Z0-9]{1,3}$/

export interface SkillStoreOptions {
  userDataDir: string                                  // <userData>; store lives at <userData>/skills/
  builtinDir: string                                   // path to packaged builtin .md source dir
}

export function createSkillStore(options: SkillStoreOptions) {
  const skillsRoot = path.join(options.userDataDir, 'skills')

  function fileAbs(filePath: string): string {
    return path.join(skillsRoot, filePath)
  }

  function parseArrayField(raw: string | undefined): string[] {
    if (!raw) return []
    const trimmed = raw.trim()
    if (trimmed.startsWith('[')) {
      try {
        const value: unknown = JSON.parse(trimmed)
        return Array.isArray(value)
          ? value.filter((item: unknown): item is string => typeof item === 'string')
          : []
      } catch {
        return []
      }
    }
    return []
  }

  function deriveShort(slug: string): string {
    // take leading [a-z0-9] chars, max 3, uppercase
    const ascii = slug.replace(/[^a-z0-9]/g, '').slice(0, 3).toUpperCase()
    return ascii || 'SK'
  }

  function normalizeShort(raw: string | undefined, slug: string): string {
    const normalized = raw?.trim().toUpperCase()
    return normalized && SHORT_RE.test(normalized) ? normalized : deriveShort(slug)
  }

  async function init(): Promise<void> {
    mkdirSync(path.join(skillsRoot, BUILTIN_DIR), { recursive: true })
    mkdirSync(path.join(skillsRoot, CUSTOM_DIR), { recursive: true })
    // Fill-missing only: copy each packaged builtin when destination is absent.
    // Never overwrite user-edited existing builtins.
    copyMissingBuiltins(options.builtinDir, path.join(skillsRoot, BUILTIN_DIR))
  }

  function copyMissingBuiltins(src: string, dest: string): void {
    if (!existsSync(src)) return
    mkdirSync(dest, { recursive: true })
    for (const name of readdirSync(src)) {
      if (!name.endsWith('.md')) continue
      const destFile = path.join(dest, name)
      if (existsSync(destFile)) continue
      writeFileSync(destFile, readFileSync(path.join(src, name), 'utf-8'), 'utf-8')
    }
  }

  function loadFile(filePath: string): Skill | null {
    const abs = fileAbs(filePath)
    if (!existsSync(abs)) return null
    const raw = readFileSync(abs, 'utf-8')
    const { meta, body } = parseFrontmatter(raw)
    const name = (meta.name && typeof meta.name === 'string') ? meta.name : path.basename(filePath, '.md')
    const label = (meta.label && typeof meta.label === 'string') ? meta.label : name
    const short = normalizeShort(meta.short, name)
    const description = (meta.description && typeof meta.description === 'string') ? meta.description : ''
    const triggers = parseArrayField(meta.triggers)
    const tools = parseArrayField(meta.tools)
    const enabled = String(meta.enabled).toLowerCase() !== 'false'    // defaults to true unless explicitly 'false'
    const mtime = statSync(abs).mtime.toISOString()
    return {
      name,
      label,
      short,
      description,
      triggers,
      tools,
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
    // BC1 BL1: gate by SLUG_RE here — every downstream op (setEnabled / update /
    // deleteCustom / absolutePathOf) routes through get(), so this single check
    // closes the path-traversal surface for arbitrary read/write/delete via the
    // first `name` argument. (metaPatch.name was already SLUG_RE-validated in update.)
    if (!SLUG_RE.test(name)) return null
    const builtinPath = `${BUILTIN_DIR}/${name}.md`
    if (existsSync(fileAbs(builtinPath))) return loadFile(builtinPath)
    const customPath = `${CUSTOM_DIR}/${name}.md`
    if (existsSync(fileAbs(customPath))) return loadFile(customPath)
    return null
  }

  function writeSkill(skill: Skill): void {
    const fm: Record<string, string | undefined> = {
      name: skill.name,
      label: skill.label,
      short: skill.short,
      description: skill.description,
      triggers: skill.triggers.length > 0 ? JSON.stringify(skill.triggers) : undefined,
      tools: skill.tools.length > 0 ? JSON.stringify(skill.tools) : undefined,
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
    metaPatch?: Partial<Pick<SkillMeta, 'name' | 'label' | 'short' | 'description' | 'triggers' | 'tools'>>,
  ): Promise<Skill> {
    const cur = await get(name)
    if (!cur) throw new Error(`SkillStore.update: not found: ${name}`)
    // Whitelist patch fields (BL2 pattern from P4-3 BC1)
    const safePatch: {
      name?: string
      label?: string
      short?: string
      description?: string
      triggers?: string[]
      tools?: string[]
    } = {}
    if (metaPatch && typeof metaPatch.name === 'string') safePatch.name = metaPatch.name
    if (metaPatch && typeof metaPatch.label === 'string') safePatch.label = metaPatch.label
    if (metaPatch && typeof metaPatch.short === 'string' && SHORT_RE.test(metaPatch.short.trim().toUpperCase())) {
      safePatch.short = metaPatch.short.trim().toUpperCase()
    }
    if (metaPatch && typeof metaPatch.description === 'string') safePatch.description = metaPatch.description
    if (metaPatch && Array.isArray(metaPatch.triggers) && metaPatch.triggers.every((t) => typeof t === 'string')) {
      safePatch.triggers = metaPatch.triggers
    }
    if (metaPatch && Array.isArray(metaPatch.tools) && metaPatch.tools.every((t) => typeof t === 'string')) {
      safePatch.tools = metaPatch.tools
    }

    let nextName = cur.name
    let nextFilePath = cur.filePath
    if (safePatch.name && safePatch.name !== cur.name) {
      if (!SLUG_RE.test(safePatch.name)) {
        throw new Error(`SkillStore.update: invalid slug: ${safePatch.name}`)
      }
      // BC1 BL2: prevent cross-directory shadowing — if the target slug already
      // exists in the OTHER dir, renaming would produce duplicate names in
      // list() (React key collision + ghost skill). uniqueSlug only handles
      // same-dir collision; we hard-reject cross-dir collisions instead of
      // auto-renaming (silent rename would surprise the user).
      const dir = cur.builtin ? 'builtin' : 'custom'
      const otherDir = cur.builtin ? 'custom' : 'builtin'
      if (existsSync(fileAbs(`${otherDir}/${safePatch.name}.md`))) {
        throw new Error(`SkillStore.update: name collides with ${otherDir}/${safePatch.name}.md`)
      }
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
      label: safePatch.label ?? cur.label,
      short: safePatch.short ?? cur.short,
      description: safePatch.description ?? cur.description,
      triggers: safePatch.triggers ?? cur.triggers,
      tools: safePatch.tools ?? cur.tools,
    }
    writeSkill(next)
    next.lastUpdated = statSync(fileAbs(next.filePath)).mtime.toISOString()
    return next
  }

  async function addCustom(input: {
    name: string
    label: string
    short?: string
    description: string
    body: string
    triggers?: string[]
    tools?: string[]
  }): Promise<Skill> {
    if (!SLUG_RE.test(input.name)) {
      throw new Error(`SkillStore.addCustom: invalid slug: ${input.name}`)
    }
    const unique = uniqueSlug(input.name, 'custom')
    const filePath = `${CUSTOM_DIR}/${unique}.md`
    const skill: Skill = {
      name: unique,
      label: input.label,
      short: normalizeShort(input.short, unique),
      description: input.description,
      triggers: input.triggers ?? [],
      tools: input.tools ?? [],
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
