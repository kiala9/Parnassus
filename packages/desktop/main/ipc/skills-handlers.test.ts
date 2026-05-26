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
    expect(Reflect.get(result as object, 'evil')).toBeUndefined()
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
    await add({}, { name: 'mine', label: 'Mine', description: 'x', body: 'x' })
    let items = await list({}, undefined) as Array<unknown>
    expect(items).toHaveLength(2)
    await del({}, { name: 'mine' })
    items = await list({}, undefined) as Array<unknown>
    expect(items).toHaveLength(1)
    dirs.cleanup()
  })

  it('skills:add-custom accepts label, short, triggers, tools', async () => {
    const dirs = setupTempBuiltin()
    await wireSkillsHandlers({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    const add = handlers.get('skills:add-custom')!
    const get = handlers.get('skills:get')!
    const created = await add({}, {
      name: 'full',
      label: '完整技能',
      short: 'FU',
      description: 'full desc',
      body: 'full body',
      triggers: ['/full', '章末自动'],
      tools: ['Read', 'Grep'],
    })
    expect(created).toMatchObject({
      name: 'full',
      label: '完整技能',
      short: 'FU',
      description: 'full desc',
      triggers: ['/full', '章末自动'],
      tools: ['Read', 'Grep'],
    })
    const fetched = await get({}, { name: 'full' })
    expect(fetched).toMatchObject({ label: '完整技能', short: 'FU', triggers: ['/full', '章末自动'], tools: ['Read', 'Grep'] })
    dirs.cleanup()
  })

  it('skills:update metaPatch array fields require all string items', async () => {
    const dirs = setupTempBuiltin()
    writeFileSync(
      path.join(dirs.builtinSrc, 'array-demo.md'),
      `---\nname: array-demo\nlabel: Array Demo\nshort: AD\ndescription: Test.\ntriggers: ["/old"]\ntools: ["Read"]\nenabled: true\n---\nbody`,
      'utf-8',
    )
    await wireSkillsHandlers({ userDataDir: dirs.userData, builtinDir: dirs.builtinSrc })
    const update = handlers.get('skills:update')!
    const result = await update({}, {
      name: 'array-demo',
      body: 'x',
      metaPatch: { triggers: ['/new', 42], tools: [] },
    })
    expect(result).toMatchObject({ triggers: ['/old'], tools: [] })
    dirs.cleanup()
  })
})
