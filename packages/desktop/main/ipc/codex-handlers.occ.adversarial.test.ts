import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptyRuntimeState } from '@muses/writing-contracts'
import { CodexStore } from '@muses/writing-core'
import { CodexHandlers, type CodexHandlersDeps } from './codex-handlers.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function harness() {
  const root = mkdtempSync(join(tmpdir(), 'codex-handler-occ-'))
  roots.push(root)
  const store = CodexStore.load(root)
  const deps: CodexHandlersDeps = {
    getCodexStore: () => store,
    getRuntimeState: () => emptyRuntimeState(),
    markCodexSeeded: vi.fn(),
  }
  const event = { sender: { send: vi.fn() } } as unknown as Electron.IpcMainInvokeEvent
  return { store, handler: new CodexHandlers(deps), event }
}

describe('CodexHandlers OCC full-entry update adversarial cases', () => {
  it('updates every editable envelope/data field from the caller version', () => {
    const { handler, event } = harness()
    const created = handler.upsert(event, 'book', {
      id: 'codex:character:a',
      kind: 'character',
      name: 'A',
      aliases: ['old-alias'],
      tags: ['old-tag'],
      description: 'old description',
      notes: 'old notes',
      links: [{ targetId: 'codex:character:b', role: 'old' }],
      legacyKeys: ['characters/old'],
      data: {
        role: 'minor',
        currentLocation: 'old place',
        knownInfo: ['old fact'],
      },
    }, null)

    const updated = handler.upsert(event, 'book', {
      id: created.id,
      kind: 'character',
      name: 'A2',
      aliases: ['new-alias'],
      tags: ['new-tag'],
      status: 'draft',
      revealChapter: 7,
      visibilityRange: [2, 8],
      description: 'new description',
      notes: 'new notes',
      links: [{ targetId: 'codex:character:c', role: 'ally' }],
      legacyKeys: ['characters/new'],
      data: {
        role: 'ally',
        currentLocation: 'new place',
        knownInfo: ['new fact'],
        behavioralConstraints: ['never lies'],
      },
    }, created.version)

    expect(updated.version).toBe(2)
    expect(updated).toMatchObject({
      name: 'A2',
      aliases: ['new-alias'],
      tags: ['new-tag'],
      status: 'draft',
      revealChapter: 7,
      visibilityRange: [2, 8],
      description: 'new description',
      notes: 'new notes',
      links: [{ targetId: 'codex:character:c', role: 'ally' }],
      legacyKeys: ['characters/new'],
      data: {
        role: 'ally',
        currentLocation: 'new place',
        knownInfo: ['new fact'],
        behavioralConstraints: ['never lies'],
      },
    })
  })

  it('unsets omitted optional fields, rejects kind mismatch, and leaves truth unchanged', () => {
    const { handler, store, event } = harness()
    const created = handler.upsert(event, 'book', {
      id: 'codex:glossary:g',
      kind: 'glossary',
      name: 'G',
      description: 'remove me',
      notes: 'remove me too',
      revealChapter: 4,
      visibilityRange: [1, 5],
      data: { fields: { a: 'b' } },
    }, null)

    const cleaned = handler.upsert(event, 'book', {
      id: created.id,
      kind: 'glossary',
      name: 'G',
      aliases: [],
      tags: [],
      links: [],
      legacyKeys: [],
      data: { fields: { a: 'b' } },
    }, created.version)
    expect(cleaned.version).toBe(2)
    expect(cleaned.description).toBeUndefined()
    expect(cleaned.notes).toBeUndefined()
    expect(cleaned.revealChapter).toBeUndefined()
    expect(cleaned.visibilityRange).toBeUndefined()

    expect(() => handler.upsert(event, 'book', {
      id: created.id,
      kind: 'character',
      name: 'wrong kind',
      data: { role: 'minor' },
    }, cleaned.version)).toThrow(/kind_mismatch|kind mismatch/i)
    expect(store.get(created.id)?.kind).toBe('glossary')
    expect(store.get(created.id)?.version).toBe(2)
  })
})
