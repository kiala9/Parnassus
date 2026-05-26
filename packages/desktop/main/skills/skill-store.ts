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
