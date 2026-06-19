import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

let tmpRoot: string
let sidecarPath: string

beforeEach(() => {
  tmpRoot = mkdtempSync(path.join(tmpdir(), 'prompt-template-store-'))
  sidecarPath = path.join(tmpRoot, 'prompts', '.template-meta.json')
})

afterEach(() => {
  rmSync(tmpRoot, { recursive: true, force: true })
})

async function createStore() {
  const { createPromptTemplateStore } = await import('./prompt-template-store')
  return createPromptTemplateStore({ sidecarPath })
}

describe('PromptTemplateStore sidecar', () => {
  it('reads a default empty sidecar when the file does not exist', async () => {
    const store = await createStore()

    expect(store.readSidecar()).toEqual({
      schemaVersion: 1,
      meta: {},
      revisions: {},
    })
  })

  it('returns fallback meta for a prompt with no sidecar entry', async () => {
    const store = await createStore()

    expect(store.getMeta('p1')).toEqual({
      revision: 1,
      variables: [],
      updatedAt: '',
    })
  })

  it('snapshots baseline then appends revision 2 on first existing prompt save', async () => {
    const store = await createStore()

    expect(store.bumpRevision('p1', 'body v1', {
      trigger: 'auto',
      baselineBody: 'baseline',
    })).toBe(2)

    const sidecar = store.readSidecar()
    expect(sidecar.meta.p1?.revision).toBe(2)
    expect(sidecar.revisions.p1).toHaveLength(2)
    expect(sidecar.revisions.p1?.[0]).toMatchObject({
      revision: 1,
      body: 'baseline',
      trigger: 'auto',
    })
    expect(sidecar.revisions.p1?.[1]).toMatchObject({
      revision: 2,
      body: 'body v1',
      trigger: 'auto',
    })
    expect(Date.parse(sidecar.meta.p1?.updatedAt ?? '')).not.toBeNaN()
    expect(existsSync(`${sidecarPath}.tmp`)).toBe(false)
  })

  it('bumps an existing prompt without re-snapshotting baseline', async () => {
    const store = await createStore()

    store.bumpRevision('p1', 'body v1', {
      trigger: 'auto',
      baselineBody: 'baseline',
    })
    expect(store.bumpRevision('p1', 'body v2', {
      trigger: 'manual',
      label: 'v3',
      baselineBody: 'ignored',
    })).toBe(3)

    const sidecar = store.readSidecar()
    expect(sidecar.meta.p1?.revision).toBe(3)
    expect(sidecar.revisions.p1).toHaveLength(3)
    expect(sidecar.revisions.p1?.[2]).toMatchObject({
      revision: 3,
      body: 'body v2',
      trigger: 'manual',
      label: 'v3',
    })
    expect(sidecar.revisions.p1?.map((r) => r.revision)).toEqual([1, 2, 3])
  })

  it('creates a new custom prompt at revision 1 when no baseline is supplied', async () => {
    const store = await createStore()

    expect(store.bumpRevision('newCustom', 'birth body', { trigger: 'auto' })).toBe(1)

    const sidecar = store.readSidecar()
    expect(sidecar.meta.newCustom?.revision).toBe(1)
    expect(sidecar.revisions.newCustom).toEqual([
      expect.objectContaining({
        revision: 1,
        body: 'birth body',
        trigger: 'auto',
      }),
    ])
  })

  it('tracks revisions independently per prompt', async () => {
    const store = await createStore()

    store.bumpRevision('p1', 'body v1', {
      trigger: 'auto',
      baselineBody: 'baseline',
    })
    store.bumpRevision('p2', 'p2 birth', { trigger: 'auto' })

    const sidecar = store.readSidecar()
    expect(sidecar.meta.p1?.revision).toBe(2)
    expect(sidecar.meta.p2?.revision).toBe(1)
    expect(sidecar.revisions.p1?.map((r) => r.revision)).toEqual([1, 2])
    expect(sidecar.revisions.p2?.map((r) => r.revision)).toEqual([1])
  })

  it('sets variables without bumping revision', async () => {
    const store = await createStore()
    store.bumpRevision('p1', 'body v1', {
      trigger: 'auto',
      baselineBody: 'baseline',
    })

    store.setVariables('p1', [{ name: '选区', required: true }])

    const meta = store.getMeta('p1')
    expect(meta.revision).toBe(2)
    expect(meta.variables).toEqual([{ name: '选区', required: true }])
  })

  it('creates meta at revision 1 when setting variables for a prompt without history', async () => {
    const store = await createStore()

    store.setVariables('p1', [{ name: '前文', required: false }])

    expect(store.getMeta('p1')).toMatchObject({
      revision: 1,
      variables: [{ name: '前文', required: false }],
    })
    expect(store.readRevisions('p1')).toEqual([])
  })

  it('clears one prompt without affecting others', async () => {
    const store = await createStore()
    store.bumpRevision('p1', 'body v1', {
      trigger: 'auto',
      baselineBody: 'baseline',
    })
    store.bumpRevision('p2', 'p2 birth', { trigger: 'auto' })

    store.clear('p1')

    const sidecar = store.readSidecar()
    expect(sidecar.meta.p1).toBeUndefined()
    expect(sidecar.revisions.p1).toBeUndefined()
    expect(sidecar.meta.p2?.revision).toBe(1)
    expect(sidecar.revisions.p2).toHaveLength(1)
  })

  it('reads revisions in ascending order and returns bodies by revision', async () => {
    const store = await createStore()
    store.bumpRevision('p1', 'body v1', {
      trigger: 'auto',
      baselineBody: 'baseline',
    })
    store.bumpRevision('p1', 'body v2', {
      trigger: 'manual',
      label: 'v3',
    })

    const persisted = JSON.parse(readFileSync(sidecarPath, 'utf-8')) as {
      revisions: Record<string, unknown[]>
    }
    persisted.revisions.p1?.reverse()
    writeFileSync(sidecarPath, `${JSON.stringify(persisted, null, 2)}\n`, 'utf-8')

    expect(store.readRevisions('p1').map((r) => r.revision)).toEqual([1, 2, 3])
    expect(store.readRevisions('missing')).toEqual([])
    expect(store.getRevisionBody('p1', 1)).toBe('baseline')
    expect(store.getRevisionBody('p1', 2)).toBe('body v1')
    expect(store.getRevisionBody('p1', 999)).toBeNull()
  })

  it('falls back to default sidecar on bad JSON', async () => {
    mkdirSync(path.dirname(sidecarPath), { recursive: true })
    writeFileSync(sidecarPath, '{bad json', 'utf-8')
    const store = await createStore()

    expect(store.readSidecar()).toEqual({
      schemaVersion: 1,
      meta: {},
      revisions: {},
    })
  })
})
