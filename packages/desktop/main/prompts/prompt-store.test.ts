import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// We'll import dynamically per-test so vi.mock can intercept paths.
let tmpRoot: string
let userDataDir: string

beforeEach(() => {
  tmpRoot = mkdtempSync(path.join(tmpdir(), 'p4-3-prompts-'))
  userDataDir = path.join(tmpRoot, 'userData')
  mkdirSync(userDataDir, { recursive: true })
})

afterEach(() => {
  rmSync(tmpRoot, { recursive: true, force: true })
})

describe('parseFrontmatter (P4-3 T1)', () => {
  it('parses simple flat frontmatter + body', async () => {
    const { parseFrontmatter } = await import('./prompt-store')
    const out = parseFrontmatter('---\nlabel: Test\nkind: bundled\n---\nbody text\n')
    expect(out.meta).toEqual({ label: 'Test', kind: 'bundled' })
    expect(out.body).toBe('body text\n')
  })

  it('returns empty meta + raw body when no frontmatter', async () => {
    const { parseFrontmatter } = await import('./prompt-store')
    const out = parseFrontmatter('just body\n')
    expect(out.meta).toEqual({})
    expect(out.body).toBe('just body\n')
  })

  it('returns empty meta + raw body when malformed frontmatter (no closing ---)', async () => {
    const { parseFrontmatter } = await import('./prompt-store')
    const out = parseFrontmatter('---\nlabel: Test\nbody without close\n')
    expect(out.meta).toEqual({})
    expect(out.body).toBe('---\nlabel: Test\nbody without close\n')
  })

  it('parses role field on role-type prompt', async () => {
    const { parseFrontmatter } = await import('./prompt-store')
    const out = parseFrontmatter('---\nlabel: System\nkind: bundled\nrole: system\n---\nbody\n')
    expect(out.meta.role).toBe('system')
  })
})

describe('promptStore.init seeding (P4-3 T1)', () => {
  it('seeds all 28 builtin files including Synopsis presets on first launch', async () => {
    const { createPromptStore } = await import('./prompt-store')
    const builtinDir = path.resolve(__dirname, 'builtin')
    const store = createPromptStore({ userDataDir, builtinDir })
    await store.init()

    expect(existsSync(path.join(userDataDir, 'prompts', 'bundled', 'system-default.md'))).toBe(true)
    expect(existsSync(path.join(userDataDir, 'prompts', 'editor-presets', 'expand.md'))).toBe(true)
    expect(existsSync(path.join(userDataDir, 'prompts', 'synopsis-presets', 'continue-after.md'))).toBe(true)
    expect(existsSync(path.join(userDataDir, 'prompts', 'custom'))).toBe(true)

    const all = await store.list()
    // 11 bundled + 9 chapter presets + 8 synopsis presets.
    expect(all.filter((p) => p.kind === 'bundled')).toHaveLength(11)
    expect(all.filter((p) => p.kind === 'editor-preset')).toHaveLength(17)
    expect(all.filter((p) => p.surface === 'synopsis')).toHaveLength(8)
    expect(all.filter((p) => p.kind === 'custom')).toHaveLength(0)
  })

  it('does NOT re-seed deleted bundled files (respects user delete)', async () => {
    const { createPromptStore } = await import('./prompt-store')
    const builtinDir = path.resolve(__dirname, 'builtin')
    const store = createPromptStore({ userDataDir, builtinDir })
    await store.init()
    // user manually deletes one
    rmSync(path.join(userDataDir, 'prompts', 'bundled', 'kimi-prov.md'))
    // re-init (simulate restart)
    await store.init()
    expect(existsSync(path.join(userDataDir, 'prompts', 'bundled', 'kimi-prov.md'))).toBe(false)
    await store.init()
    expect(existsSync(path.join(userDataDir, 'prompts', 'bundled', 'kimi-prov.md'))).toBe(false)
  })

  // ── re-seed-on-update (preset seed-once-never-update fix) ──────────────────
  // Helper: a controlled builtin tree we can mutate to simulate a shipped update.
  function makeFakeBuiltin(label: string, body: string): string {
    const builtinDir = path.join(tmpRoot, `builtin-${label}`)
    mkdirSync(path.join(builtinDir, 'bundled'), { recursive: true })
    mkdirSync(path.join(builtinDir, 'editor-presets'), { recursive: true })
    writeFileSync(
      path.join(builtinDir, 'editor-presets', 'expand.md'),
      `---\nlabel: Expand\nkind: editor-preset\n---\n${body}\n`,
      'utf-8',
    )
    return builtinDir
  }

  it('re-seeds an untouched builtin preset when the builtin content changes', async () => {
    const { createPromptStore } = await import('./prompt-store')
    const builtinDir = makeFakeBuiltin('reseed', 'OLD body')
    const store = createPromptStore({ userDataDir, builtinDir })
    await store.init()

    const userCopy = path.join(userDataDir, 'prompts', 'editor-presets', 'expand.md')
    expect(readFileSync(userCopy, 'utf-8')).toContain('OLD body')

    // user does NOT touch their copy; a new app version ships a new builtin body
    writeFileSync(
      path.join(builtinDir, 'editor-presets', 'expand.md'),
      '---\nlabel: Expand\nkind: editor-preset\n---\nNEW body {选区}\n',
      'utf-8',
    )
    await store.init()

    expect(readFileSync(userCopy, 'utf-8')).toContain('NEW body {选区}')
  })

  it('parses a dispatch frontmatter field into the prompt (rewrite/compose)', async () => {
    const { createPromptStore } = await import('./prompt-store')
    const builtinDir = path.join(tmpRoot, 'builtin-dispatch')
    mkdirSync(path.join(builtinDir, 'bundled'), { recursive: true })
    mkdirSync(path.join(builtinDir, 'editor-presets'), { recursive: true })
    writeFileSync(
      path.join(builtinDir, 'editor-presets', 'critique.md'),
      '---\nlabel: 评点\nkind: editor-preset\ndispatch: compose\n---\nbody\n',
      'utf-8',
    )
    writeFileSync(
      path.join(builtinDir, 'editor-presets', 'expand.md'),
      '---\nlabel: Expand\nkind: editor-preset\ndispatch: bogus\n---\nbody\n',
      'utf-8',
    )
    const store = createPromptStore({ userDataDir, builtinDir })
    await store.init()

    const critique = await store.get('critique')
    expect(critique?.dispatch).toBe('compose')
    // Invalid explicit values are ignored, then legacy Chapter presets normalize to rewrite.
    const expand = await store.get('expand')
    expect(expand?.dispatch).toBe('rewrite')
  })

  it('preserves a user-modified preset even when the builtin changes', async () => {
    const { createPromptStore } = await import('./prompt-store')
    const builtinDir = makeFakeBuiltin('preserve', 'OLD body')
    const store = createPromptStore({ userDataDir, builtinDir })
    await store.init()

    const userCopy = path.join(userDataDir, 'prompts', 'editor-presets', 'expand.md')
    // user edits their copy
    writeFileSync(userCopy, 'MY OWN edited body', 'utf-8')
    // builtin also ships a new version
    writeFileSync(
      path.join(builtinDir, 'editor-presets', 'expand.md'),
      '---\nlabel: Expand\nkind: editor-preset\n---\nNEW builtin body\n',
      'utf-8',
    )
    await store.init()

    // user's edit must win — never clobber a modified preset
    expect(readFileSync(userCopy, 'utf-8')).toBe('MY OWN edited body')
  })

  it('seeds a newly introduced Synopsis namespace into an existing profile without reviving deleted builtins', async () => {
    const { createPromptStore } = await import('./prompt-store')
    const builtinDir = path.resolve(__dirname, 'builtin')
    const store = createPromptStore({ userDataDir, builtinDir })
    await store.init()
    const synopsisDir = path.join(userDataDir, 'prompts', 'synopsis-presets')
    rmSync(synopsisDir, { recursive: true, force: true })
    const manifestPath = path.join(userDataDir, 'prompts', '.seed-manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as {
      schemaVersion: 2; files: Record<string, string>; tombstones: string[]
    }
    const legacyFiles = { ...manifest.files }
    for (const key of Object.keys(legacyFiles)) {
      if (key.startsWith('synopsis-presets/')) delete legacyFiles[key]
    }
    delete legacyFiles['editor-presets/continue.md']
    writeFileSync(manifestPath, JSON.stringify(legacyFiles), 'utf-8')
    rmSync(path.join(userDataDir, 'prompts', 'editor-presets', 'continue.md'))

    await store.init()
    expect(existsSync(path.join(synopsisDir, 'continue-after.md'))).toBe(true)
    expect(existsSync(path.join(userDataDir, 'prompts', 'editor-presets', 'continue.md'))).toBe(false)
  })
})

describe('promptStore CRUD (P4-3 T1)', () => {
  async function freshStore() {
    const { createPromptStore } = await import('./prompt-store')
    const builtinDir = path.resolve(__dirname, 'builtin')
    const store = createPromptStore({ userDataDir, builtinDir })
    await store.init()
    return store
  }

  it('list returns all 28 with id/label/kind populated', async () => {
    const store = await freshStore()
    const all = await store.list()
    expect(all).toHaveLength(28)
    const sys = all.find((p) => p.id === 'system-default')
    expect(sys?.label).toBe('System Prompt')
    expect(sys?.kind).toBe('bundled')
    expect(sys?.role).toBe('system')
  })

  it('get returns prompt with body content', async () => {
    const store = await freshStore()
    const p = await store.get('expand')
    expect(p?.body).toContain('{选区}')
    expect(p?.body).toContain('{世界观}')
  })

  it('update modifies body and persists to disk', async () => {
    const store = await freshStore()
    const updated = await store.update('expand', '新的 expand prompt 内容')
    expect(updated?.body).toBe('新的 expand prompt 内容')
    const onDisk = readFileSync(path.join(userDataDir, 'prompts', 'editor-presets', 'expand.md'), 'utf-8')
    expect(onDisk).toContain('新的 expand prompt 内容')
  })

  it('addCustom creates new file under custom/', async () => {
    const store = await freshStore()
    const created = await store.addCustom({
      kind: 'editor-preset',
      label: 'My Custom',
      body: 'custom body',
      desc: 'a desc',
      group: '自定义',
    })
    expect(created.kind).toBe('custom')
    expect(created.label).toBe('My Custom')
    expect(created.surface).toBe('chapter')
    expect(existsSync(path.join(userDataDir, 'prompts', 'custom', `${created.id}.md`))).toBe(true)
  })

  it('round-trips custom Synopsis dispatch and insertion mode', async () => {
    const store = await freshStore()
    const created = await store.addCustom({
      kind: 'editor-preset', label: '补一句', body: '{选区}',
      surface: 'synopsis', dispatch: 'rewrite', applyMode: 'insert-after-selection',
    })
    expect(await store.get(created.id)).toMatchObject({
      surface: 'synopsis', dispatch: 'rewrite', applyMode: 'insert-after-selection',
    })
  })

  it('deleteCustom removes file', async () => {
    const store = await freshStore()
    const created = await store.addCustom({
      kind: 'editor-preset',
      label: 'To Delete',
      body: 'body',
    })
    await store.deleteCustom(created.id)
    expect(existsSync(path.join(userDataDir, 'prompts', 'custom', `${created.id}.md`))).toBe(false)
  })

  it('reset restores bundled file from builtin', async () => {
    const store = await freshStore()
    await store.update('system-default', 'user modified')
    const reset = await store.reset('system-default')
    expect(reset.body).toContain('你是 Parnassus')
    expect(reset.body).not.toBe('user modified')
  })

  it('reset throws for custom prompts', async () => {
    const store = await freshStore()
    const custom = await store.addCustom({
      kind: 'role',
      label: 'C',
      body: 'b',
      role: 'system',
    })
    await expect(store.reset(custom.id)).rejects.toThrow(/custom/i)
  })

  it('addCustom with role-type sets role field', async () => {
    const store = await freshStore()
    const created = await store.addCustom({
      kind: 'role',
      label: 'My System',
      body: 'body',
      role: 'system',
    })
    expect(created.role).toBe('system')
  })

  it('update with malicious metaPatch ignores frozen fields (BL2)', async () => {
    const store = await freshStore()
    const malicious = {
      label: 'Hacked',
      filePath: '../../escape.md',
      kind: 'bundled',
      role: 'system',
    } as any
    const updated = await store.update('expand', 'new body', malicious)
    expect(updated.filePath).toBe('editor-presets/expand.md')
    expect(updated.kind).toBe('editor-preset')
    expect(updated.label).toBe('Hacked')
    expect(existsSync(path.join(userDataDir, 'prompts', 'editor-presets', 'expand.md'))).toBe(true)
    expect(existsSync(path.join(userDataDir, 'prompts', '..', '..', 'escape.md'))).toBe(false)
  })
})

describe('roleBindingsStore (P4-3 T1)', () => {
  it('returns default bindings on first read', async () => {
    const { createRoleBindingsStore } = await import('./role-bindings-store')
    const store = createRoleBindingsStore({ storePath: path.join(userDataDir, 'parnassus-prompts.json') })
    const b = store.get()
    expect(b.system).toBe('system-default')
    expect(b.plan).toBe('plan-mode')
    expect(b.sideChat).toBe('side-chat')
  })

  it('set persists across instances', async () => {
    const { createRoleBindingsStore } = await import('./role-bindings-store')
    const storePath = path.join(userDataDir, 'parnassus-prompts.json')
    const s1 = createRoleBindingsStore({ storePath })
    s1.set('system', 'custom-xxx')

    const s2 = createRoleBindingsStore({ storePath })
    expect(s2.get().system).toBe('custom-xxx')
  })
})
