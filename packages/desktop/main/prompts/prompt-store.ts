import {
  existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync,
} from 'node:fs'
import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import type { Prompt, PromptMeta } from '../../shared/ipc-contract'

// ── frontmatter parser (intentionally tiny) ─────────────────────────────────

export function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const normalized = raw.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) return { meta: {}, body: raw }
  const end = normalized.indexOf('\n---\n', 4)
  if (end === -1) return { meta: {}, body: raw }
  const fmYaml = normalized.slice(4, end)
  const body = normalized.slice(end + 5)
  const meta: Record<string, string> = {}
  for (const line of fmYaml.split('\n')) {
    const m = line.match(/^(\w+):\s*(.*)$/)
    if (m && m[1] && m[2] !== undefined) meta[m[1]] = m[2].trim()
  }
  return { meta, body }
}

export function serializeWithFrontmatter(meta: Record<string, string | undefined>, body: string): string {
  const lines = Object.entries(meta)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}: ${v}`)
  return `---\n${lines.join('\n')}\n---\n${body}`
}

// ── store ───────────────────────────────────────────────────────────────────

const BUNDLED_DIR = 'bundled'
const EDITOR_DIR = 'editor-presets'
const CUSTOM_DIR = 'custom'
// Records the builtin content hash that was last seeded for each file, so init()
// can re-seed builtin presets the user has NOT modified when the packaged builtin
// changes — without clobbering edits or re-creating deletes. Lives at the prompts
// root (outside the bundled/editor/custom dirs so it is never loaded as a prompt).
const SEED_MANIFEST = '.seed-manifest.json'

function hashContent(content: string): string {
  return createHash('sha1').update(content, 'utf-8').digest('hex')
}

export interface PromptStoreOptions {
  userDataDir: string                    // <userData>, will store at <userData>/prompts/...
  builtinDir: string                     // path to packaged builtin .md tree
}

export function createPromptStore(options: PromptStoreOptions) {
  const promptsRoot = path.join(options.userDataDir, 'prompts')

  function fileAbs(filePath: string): string {
    return path.join(promptsRoot, filePath)
  }

  async function init(): Promise<void> {
    // Seed: if <userData>/prompts/ doesn't exist, copy all builtin trees and
    // record a baseline manifest. If it exists, re-seed builtin presets the user
    // has not modified (do NOT re-seed deleted files; do NOT clobber edits).
    const promptsExists = existsSync(promptsRoot)
    if (!promptsExists) {
      mkdirSync(path.join(promptsRoot, BUNDLED_DIR), { recursive: true })
      mkdirSync(path.join(promptsRoot, EDITOR_DIR), { recursive: true })
      mkdirSync(path.join(promptsRoot, CUSTOM_DIR), { recursive: true })
      copyDir(path.join(options.builtinDir, BUNDLED_DIR), path.join(promptsRoot, BUNDLED_DIR))
      copyDir(path.join(options.builtinDir, EDITOR_DIR), path.join(promptsRoot, EDITOR_DIR))
      writeManifest(buildBuiltinManifest())
    } else {
      // Ensure custom dir exists even on partial install
      mkdirSync(path.join(promptsRoot, CUSTOM_DIR), { recursive: true })
      reseedUnmodified()
    }
  }

  // ── seed manifest + re-seed-if-untouched ──────────────────────────────────

  function builtinFiles(): Array<{ relPath: string; abs: string }> {
    const out: Array<{ relPath: string; abs: string }> = []
    for (const dir of [BUNDLED_DIR, EDITOR_DIR]) {
      const absDir = path.join(options.builtinDir, dir)
      if (!existsSync(absDir)) continue
      for (const name of readdirSync(absDir)) {
        if (!name.endsWith('.md')) continue
        out.push({ relPath: `${dir}/${name}`, abs: path.join(absDir, name) })
      }
    }
    return out
  }

  function manifestPath(): string {
    return path.join(promptsRoot, SEED_MANIFEST)
  }

  function readManifest(): Record<string, string> {
    if (!existsSync(manifestPath())) return {}
    try {
      const parsed = JSON.parse(readFileSync(manifestPath(), 'utf-8'))
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
    } catch {
      return {}
    }
  }

  function writeManifest(manifest: Record<string, string>): void {
    writeFileSync(manifestPath(), `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8')
  }

  function buildBuiltinManifest(): Record<string, string> {
    const manifest: Record<string, string> = {}
    for (const f of builtinFiles()) {
      manifest[f.relPath] = hashContent(readFileSync(f.abs, 'utf-8'))
    }
    return manifest
  }

  function reseedUnmodified(): void {
    const prev = readManifest()
    const next: Record<string, string> = { ...prev }
    for (const f of builtinFiles()) {
      const builtinContent = readFileSync(f.abs, 'utf-8')
      const builtinHash = hashContent(builtinContent)
      const userAbs = path.join(promptsRoot, f.relPath)
      if (!existsSync(userAbs)) {
        // User deleted this builtin — respect the delete, never re-create.
        delete next[f.relPath]
        continue
      }
      const userHash = hashContent(readFileSync(userAbs, 'utf-8'))
      const seededHash = prev[f.relPath]
      if (seededHash !== undefined && userHash === seededHash && builtinHash !== seededHash) {
        // Untouched since the last seed AND the builtin changed → propagate.
        writeFileSync(userAbs, builtinContent, 'utf-8')
        next[f.relPath] = builtinHash
      } else if (seededHash === undefined) {
        // Legacy install (no baseline): establish one without overwriting, so
        // future builtin changes are detectable. A file that differs from the
        // current builtin (user-edited OR stale) is treated as user-owned.
        next[f.relPath] = builtinHash
      }
      // else: user-modified (userHash !== seededHash) → leave; keep old baseline.
    }
    writeManifest(next)
  }

  function copyDir(src: string, dest: string): void {
    if (!existsSync(src)) return
    mkdirSync(dest, { recursive: true })
    for (const name of readdirSync(src)) {
      const srcFile = path.join(src, name)
      const destFile = path.join(dest, name)
      const data = readFileSync(srcFile, 'utf-8')
      writeFileSync(destFile, data, 'utf-8')
    }
  }

  function loadDirAsPrompts(relDir: string, kind: PromptMeta['kind']): Prompt[] {
    const absDir = path.join(promptsRoot, relDir)
    if (!existsSync(absDir)) return []
    const result: Prompt[] = []
    for (const name of readdirSync(absDir)) {
      if (!name.endsWith('.md')) continue
      const id = name.slice(0, -3)
      const raw = readFileSync(path.join(absDir, name), 'utf-8')
      const { meta, body } = parseFrontmatter(raw)
      const label = meta.label ?? id
      // Custom files write `kind: custom` in their frontmatter; for builtin dirs the kind is implied
      const effectiveKind: PromptMeta['kind'] = kind === 'custom' ? 'custom' : kind
      const p: Prompt = {
        id,
        label,
        kind: effectiveKind,
        filePath: `${relDir}/${name}`,
        body,
      }
      if (meta.role === 'system' || meta.role === 'plan' || meta.role === 'sideChat') {
        p.role = meta.role
      }
      if (meta.desc) p.desc = meta.desc
      if (meta.group) p.group = meta.group
      if (meta.dispatch === 'rewrite' || meta.dispatch === 'compose') p.dispatch = meta.dispatch
      result.push(p)
    }
    return result
  }

  async function list(): Promise<Prompt[]> {
    return [
      ...loadDirAsPrompts(BUNDLED_DIR, 'bundled'),
      ...loadDirAsPrompts(EDITOR_DIR, 'editor-preset'),
      ...loadDirAsPrompts(CUSTOM_DIR, 'custom'),
    ]
  }

  async function get(id: string): Promise<Prompt | null> {
    const all = await list()
    return all.find((p) => p.id === id) ?? null
  }

  async function update(
    id: string,
    body: string,
    metaPatch?: Partial<Pick<PromptMeta, 'label' | 'desc' | 'group'>>,
  ): Promise<Prompt> {
    const cur = await get(id)
    if (!cur) throw new Error(`PromptStore.update: not found: ${id}`)
    // BL2 hotfix: whitelist renderer-supplied metadata. IPC payload types are
    // erased at runtime, so frozen fields must be preserved here.
    const safePatch: Partial<Pick<PromptMeta, 'label' | 'desc' | 'group'>> = {}
    if (metaPatch && typeof metaPatch.label === 'string') safePatch.label = metaPatch.label
    if (metaPatch && typeof metaPatch.desc === 'string') safePatch.desc = metaPatch.desc
    if (metaPatch && typeof metaPatch.group === 'string') safePatch.group = metaPatch.group
    const next: Prompt = { ...cur, body, ...safePatch }
    const frontmatter: Record<string, string | undefined> = {
      label: next.label,
      kind: next.kind,
    }
    if (next.role) frontmatter.role = next.role
    if (next.desc) frontmatter.desc = next.desc
    if (next.group) frontmatter.group = next.group
    if (next.dispatch) frontmatter.dispatch = next.dispatch
    writeFileSync(fileAbs(cur.filePath), serializeWithFrontmatter(frontmatter, body), 'utf-8')
    return next
  }

  async function addCustom(input: {
    kind: 'role' | 'editor-preset'
    label: string
    body: string
    role?: 'system' | 'plan' | 'sideChat'
    desc?: string
    group?: string
  }): Promise<Prompt> {
    const id = `custom-${randomUUID().slice(0, 8)}`
    const fileName = `${id}.md`
    const frontmatter: Record<string, string | undefined> = {
      label: input.label,
      kind: 'custom',
    }
    if (input.role) frontmatter.role = input.role
    if (input.desc) frontmatter.desc = input.desc
    if (input.group) frontmatter.group = input.group
    writeFileSync(
      path.join(promptsRoot, CUSTOM_DIR, fileName),
      serializeWithFrontmatter(frontmatter, input.body),
      'utf-8',
    )
    const p: Prompt = {
      id,
      label: input.label,
      kind: 'custom',
      filePath: `${CUSTOM_DIR}/${fileName}`,
      body: input.body,
    }
    if (input.role) p.role = input.role
    if (input.desc) p.desc = input.desc
    if (input.group) p.group = input.group
    return p
  }

  async function deleteCustom(id: string): Promise<void> {
    const cur = await get(id)
    if (!cur) return
    if (cur.kind !== 'custom') {
      throw new Error(`PromptStore.deleteCustom: cannot delete ${cur.kind}: ${id}`)
    }
    rmSync(fileAbs(cur.filePath), { force: true })
  }

  async function reset(id: string): Promise<Prompt> {
    const cur = await get(id)
    if (!cur) throw new Error(`PromptStore.reset: not found: ${id}`)
    if (cur.kind === 'custom') {
      throw new Error(`PromptStore.reset: cannot reset custom prompt: ${id}`)
    }
    // Find builtin source and copy back
    const builtinDir = cur.kind === 'bundled' ? BUNDLED_DIR : EDITOR_DIR
    const builtinFile = path.join(options.builtinDir, builtinDir, path.basename(cur.filePath))
    if (!existsSync(builtinFile)) {
      throw new Error(`PromptStore.reset: builtin source missing for ${id}`)
    }
    const data = readFileSync(builtinFile, 'utf-8')
    writeFileSync(fileAbs(cur.filePath), data, 'utf-8')
    const reloaded = await get(id)
    if (!reloaded) throw new Error('PromptStore.reset: reload failed')
    return reloaded
  }

  function absolutePathOf(id: string): Promise<string | null> {
    return get(id).then((p) => (p ? fileAbs(p.filePath) : null))
  }

  return { init, list, get, update, addCustom, deleteCustom, reset, absolutePathOf }
}

export type PromptStore = ReturnType<typeof createPromptStore>
