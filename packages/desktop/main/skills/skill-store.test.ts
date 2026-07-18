import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createSkillStore } from './skill-store'

function makeTempDirs(): { userData: string; builtinSrc: string; cleanup: () => void } {
  const root = mkdtempSync(path.join(tmpdir(), 'p4-4-skills-'))
  const userData = path.join(root, 'userData')
  const builtinSrc = path.join(root, 'builtin-src')
  mkdirSync(userData, { recursive: true })
  mkdirSync(builtinSrc, { recursive: true })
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

  it('init fill-missing: new packaged builtin is added without touching existing', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    const demoPath = path.join(dirs.userData, 'skills', 'builtin', 'demo.md')
    const original = await import('node:fs').then((fs) => fs.readFileSync(demoPath, 'utf-8'))
    // User edits existing builtin
    writeFileSync(demoPath, '---\nname: demo\ndescription: edited\nenabled: true\n---\n# USER EDIT\n', 'utf-8')
    // Package gains a new builtin (oracle)
    writeFileSync(
      path.join(dirs.builtinSrc, 'oracle.md'),
      `---\nname: oracle\ndescription: Market oracle.\nenabled: true\n---\n# Oracle\n`,
      'utf-8',
    )
    const store2 = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store2.init()
    expect(existsSync(path.join(dirs.userData, 'skills', 'builtin', 'oracle.md'))).toBe(true)
    // Edited demo preserved byte-for-byte
    const { readFileSync } = await import('node:fs')
    expect(readFileSync(demoPath, 'utf-8')).toBe(
      '---\nname: demo\ndescription: edited\nenabled: true\n---\n# USER EDIT\n',
    )
    expect(readFileSync(demoPath, 'utf-8')).not.toBe(original)
    dirs.cleanup()
  })

  it('init never overwrites an existing edited builtin', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    const demoPath = path.join(dirs.userData, 'skills', 'builtin', 'demo.md')
    const edited = '---\nname: demo\ndescription: keep-me\nenabled: true\n---\n# KEEP\n'
    writeFileSync(demoPath, edited, 'utf-8')
    // Packaged source changes
    writeFileSync(
      path.join(dirs.builtinSrc, 'demo.md'),
      `---\nname: demo\ndescription: NEW PACKAGE\nenabled: true\n---\n# NEW\n`,
      'utf-8',
    )
    await createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc }).init()
    const { readFileSync } = await import('node:fs')
    expect(readFileSync(demoPath, 'utf-8')).toBe(edited)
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
    const created = await store.addCustom({ name: 'my-skill', label: 'My Skill', description: 'test', body: 'body content' })
    expect(created.name).toBe('my-skill')
    expect(created.filePath).toBe('custom/my-skill.md')
    expect(existsSync(path.join(dirs.userData, 'skills', 'custom', 'my-skill.md'))).toBe(true)
    dirs.cleanup()
  })

  it('addCustom rejects invalid slug (path traversal / non-kebab)', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    await expect(store.addCustom({ name: '../etc/passwd', label: 'x', description: 'x', body: 'x' })).rejects.toThrow()
    await expect(store.addCustom({ name: 'Foo Bar', label: 'x', description: 'x', body: 'x' })).rejects.toThrow()
    await expect(store.addCustom({ name: '中文', label: 'x', description: 'x', body: 'x' })).rejects.toThrow()
    dirs.cleanup()
  })

  it('addCustom auto-appends -2 on slug collision', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    await store.addCustom({ name: 'foo', label: 'Foo', description: 'a', body: 'a' })
    const second = await store.addCustom({ name: 'foo', label: 'Foo', description: 'b', body: 'b' })
    expect(second.name).toBe('foo-2')
    dirs.cleanup()
  })

  it('update metaPatch whitelist drops unknown fields', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    const updated = await store.update('demo', 'new body', { description: 'new desc', evil: 'x' } as never)
    expect(updated.description).toBe('new desc')
    expect(Reflect.get(updated, 'evil')).toBeUndefined()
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
    await store.addCustom({ name: 'foo', label: 'Foo', description: 'x', body: 'x' })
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

  it('loadFile parses label, short, triggers, tools from frontmatter', async () => {
    writeFileSync(
      path.join(dirs.builtinSrc, 'rich.md'),
      `---\nname: rich\nlabel: 富文本技能\nshort: RT\ndescription: Rich skill.\ntriggers: ["/rich", "章末自动"]\ntools: ["Read", "Grep"]\nenabled: true\n---\nrich body\n`,
      'utf-8',
    )
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    const rich = await store.get('rich')
    expect(rich).toMatchObject({
      name: 'rich',
      label: '富文本技能',
      short: 'RT',
      description: 'Rich skill.',
      triggers: ['/rich', '章末自动'],
      tools: ['Read', 'Grep'],
    })
    dirs.cleanup()
  })

  it('loadFile defaults label, short, triggers, tools when missing', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    const demo = await store.get('demo')
    expect(demo).toMatchObject({
      label: 'demo',
      short: 'DEM',
      triggers: [],
      tools: [],
    })
    dirs.cleanup()
  })

  it('addCustom auto-derives short when not provided', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    const created = await store.addCustom({ name: 'xy', label: '中文显示', description: 'x', body: 'x' })
    expect(created.short).toBe('XY')
    dirs.cleanup()
  })

  it('addCustom accepts triggers and tools arrays', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    const created = await store.addCustom({
      name: 'chips',
      label: 'Chips',
      short: 'CH',
      description: 'x',
      body: 'x',
      triggers: ['/chips'],
      tools: ['Read'],
    })
    expect(created).toMatchObject({ triggers: ['/chips'], tools: ['Read'], short: 'CH' })
    dirs.cleanup()
  })

  it('update metaPatch whitelist drops triggers containing non-string', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    const metaPatch: Parameters<typeof store.update>[2] = { triggers: ['before'] }
    Reflect.set(metaPatch?.triggers ?? [], 1, 42)
    const updated = await store.update('demo', 'body', metaPatch)
    expect(updated.triggers).toEqual([])
    dirs.cleanup()
  })

  it('JSON array parse failure returns [] gracefully', async () => {
    writeFileSync(
      path.join(dirs.builtinSrc, 'broken-arrays.md'),
      `---\nname: broken-arrays\nlabel: Broken\nshort: BR\ndescription: Broken arrays.\ntriggers: ["/broken",\ntools: ["Read"\nenabled: true\n---\nbody\n`,
      'utf-8',
    )
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    const broken = await store.get('broken-arrays')
    expect(broken?.triggers).toEqual([])
    expect(broken?.tools).toEqual([])
    dirs.cleanup()
  })

  it('roundtrip: addCustom then list then get returns all fields intact', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    await store.addCustom({
      name: 'roundtrip',
      label: 'Round Trip',
      short: 'RT',
      description: 'roundtrip desc',
      body: 'roundtrip body',
      triggers: ['/rt', '章末自动'],
      tools: ['Read', 'Grep'],
    })
    const items = await store.list()
    expect(items.find((item) => item.name === 'roundtrip')).toMatchObject({
      label: 'Round Trip',
      short: 'RT',
      description: 'roundtrip desc',
      triggers: ['/rt', '章末自动'],
      tools: ['Read', 'Grep'],
    })
    const full = await store.get('roundtrip')
    expect(full).toMatchObject({
      label: 'Round Trip',
      short: 'RT',
      description: 'roundtrip desc',
      triggers: ['/rt', '章末自动'],
      tools: ['Read', 'Grep'],
      body: 'roundtrip body',
    })
    dirs.cleanup()
  })

  // ─── BC1 regression: BL1 path traversal + BL2 cross-dir rename collision ───

  it('get rejects path-traversal name (returns null, no file leak)', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    // Plant a sentinel file OUTSIDE skills root that an unvalidated get could leak
    const outside = path.join(dirs.userData, 'secret.md')
    writeFileSync(outside, '---\nname: secret\ndescription: leak\nenabled: true\n---\nSECRET BODY\n', 'utf-8')
    expect(await store.get('../secret')).toBeNull()
    expect(await store.get('..\\secret')).toBeNull()
    expect(await store.get('../../etc/passwd')).toBeNull()
    expect(await store.get('Foo Bar')).toBeNull()
    dirs.cleanup()
  })

  it('deleteCustom no-ops on path-traversal name (no arbitrary file delete)', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    const outside = path.join(dirs.userData, 'victim.md')
    writeFileSync(outside, '---\nname: victim\ndescription: must survive\nenabled: true\n---\nBODY\n', 'utf-8')
    await store.deleteCustom('../victim')                                       // get() returns null → early return
    expect(existsSync(outside)).toBe(true)
    dirs.cleanup()
  })

  it('setEnabled rejects path-traversal name', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    await expect(store.setEnabled('../foo', false)).rejects.toThrow(/not found/)
    dirs.cleanup()
  })

  it('update rejects path-traversal first-arg name', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    await expect(store.update('../foo', 'body')).rejects.toThrow(/not found/)
    dirs.cleanup()
  })

  it('update rename rejects cross-dir slug collision', async () => {
    const store = createSkillStore({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    await store.init()
    await store.addCustom({ name: 'mine', label: 'Mine', description: 'a', body: 'a' })
    // 'demo' exists in builtin/; trying to rename custom/mine → demo must throw
    await expect(store.update('mine', 'body', { name: 'demo' })).rejects.toThrow(/collides/)
    // Original custom/mine.md should still exist
    expect(existsSync(path.join(dirs.userData, 'skills', 'custom', 'mine.md'))).toBe(true)
    dirs.cleanup()
  })
})
