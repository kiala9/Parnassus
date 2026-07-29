import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  StaleSynopsisProposalError,
  SynopsisStore,
  SynopsisVersionConflictError,
} from './synopsis-store.js'

describe('SynopsisStore', () => {
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'muses-synopsis-store-'))
    mkdirSync(join(root, '.swarm'), { recursive: true })
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  function writeBook(synopsis = ''): void {
    writeFileSync(
      join(root, '.swarm', 'book.json'),
      `${JSON.stringify({
        id: 'book-1',
        title: '灰烬王冠',
        synopsis,
        createdAt: '2026-07-01T00:00:00.000Z',
      }, null, 2)}\n`,
      'utf8',
    )
  }

  function readBook(): Record<string, unknown> {
    return JSON.parse(
      readFileSync(join(root, '.swarm', 'book.json'), 'utf8'),
    ) as Record<string, unknown>
  }

  it('normalizes a legacy synopsis into a readable version without rewriting the file', () => {
    writeBook('王冠只在王城烧成灰后显形。')

    const snapshot = new SynopsisStore(root).read('pre-bible')

    expect(snapshot.state.activeVersion).toBe(1)
    expect(snapshot.state.versions[0]).toMatchObject({
      version: 1,
      text: '王冠只在王城烧成灰后显形。',
      source: 'legacy',
    })
    expect(readBook().synopsisState).toBeUndefined()
  })

  it('appends author versions with OCC and keeps the compatibility field in sync', () => {
    writeBook()
    const store = new SynopsisStore(root)

    const first = store.appendVersion({
      text: '第一版作者种子',
      expectedVersion: 0,
      source: 'author',
      phase: 'pre-bible',
      createdAt: '2026-07-02T00:00:00.000Z',
    })

    expect(first.state.activeVersion).toBe(1)
    expect(readBook().synopsis).toBe('第一版作者种子')
    expect(() => store.appendVersion({
      text: '从旧页面发来的覆盖',
      expectedVersion: 0,
      source: 'author',
      phase: 'pre-bible',
    })).toThrowError(SynopsisVersionConflictError)

    const afterConflict = store.read()
    expect(afterConflict.text).toBe('第一版作者种子')
    expect(afterConflict.state.activeVersion).toBe(1)
  })

  it('publishes the selected Bible synopsis with provenance and rejects an empty final synopsis', () => {
    writeBook('作者种子')
    const store = new SynopsisStore(root)

    expect(() => store.planPublish({
      text: '   ',
      expectedVersion: 1,
      source: 'architect',
      draftIndex: 2,
      draftRevision: 4,
      createdAt: '2026-07-03T00:00:00.000Z',
    })).toThrow(/non-empty synopsis/i)

    const plan = store.planPublish({
      text: '作者修订后的定稿简介',
      expectedVersion: 1,
      source: 'author',
      draftIndex: 2,
      draftRevision: 4,
      createdAt: '2026-07-03T00:00:00.000Z',
    })
    writeFileSync(join(root, plan.path), plan.content, 'utf8')

    const published = store.read('pre-chapter-one')
    expect(published.state.phase).toBe('pre-chapter-one')
    expect(published.state.versions.at(-1)).toMatchObject({
      text: '作者修订后的定稿简介',
      source: 'author',
      baseVersion: 1,
      draftIndex: 2,
      draftRevision: 4,
    })
    expect(readBook().synopsis).toBe('作者修订后的定稿简介')
  })

  it('keeps canonical Agent output pending and prevents a stale proposal from overwriting an author edit', () => {
    writeBook('已定稿简介')
    const store = new SynopsisStore(root)
    store.advanceToCanonical({
      expectedVersion: 1,
      createdAt: '2026-07-04T00:00:00.000Z',
    })
    const proposal = store.createProposal({
      id: 'proposal-1',
      text: 'Agent 提案',
      baseVersion: 1,
      draftIndex: 3,
      draftRevision: 2,
      createdAt: '2026-07-05T00:00:00.000Z',
    })
    store.appendVersion({
      text: '作者在提案生成后写的新版本',
      expectedVersion: 1,
      source: 'author',
      phase: 'canonical',
      createdAt: '2026-07-06T00:00:00.000Z',
    })

    expect(() => store.acceptProposal({
      proposalId: proposal.id,
      expectedVersion: 2,
    })).toThrowError(StaleSynopsisProposalError)
    expect(store.read('canonical').text).toBe('作者在提案生成后写的新版本')

    const accepted = store.acceptProposal({
      proposalId: proposal.id,
      expectedVersion: 2,
      allowRebase: true,
      createdAt: '2026-07-07T00:00:00.000Z',
    })
    expect(accepted.text).toBe('Agent 提案')
    expect(accepted.state.activeVersion).toBe(3)
    expect(accepted.state.versions.at(-1)).toMatchObject({
      source: 'architect',
      baseVersion: 2,
      draftIndex: 3,
      draftRevision: 2,
    })
    expect(accepted.state.pendingProposals).toEqual([])
  })

  it('restores history by appending a new canonical version', () => {
    writeBook('第一版')
    const store = new SynopsisStore(root)
    store.advanceToCanonical({ expectedVersion: 1 })
    store.appendVersion({
      text: '第二版',
      expectedVersion: 1,
      source: 'author',
      phase: 'canonical',
    })

    const restored = store.restoreVersion({
      version: 1,
      expectedVersion: 2,
      createdAt: '2026-07-08T00:00:00.000Z',
    })

    expect(restored.state.activeVersion).toBe(3)
    expect(restored.state.versions).toHaveLength(3)
    expect(restored.state.versions.at(-1)).toMatchObject({
      text: '第一版',
      source: 'restore',
      baseVersion: 2,
      restoredFromVersion: 1,
    })
  })

  it('allows clearing only before finalization', () => {
    writeBook('作者种子')
    const store = new SynopsisStore(root)
    store.appendVersion({
      text: '',
      expectedVersion: 1,
      source: 'author',
      phase: 'pre-bible',
    })
    expect(store.read().text).toBe('')

    expect(() => store.appendVersion({
      text: '',
      expectedVersion: 2,
      source: 'author',
      phase: 'pre-chapter-one',
    })).toThrow(/non-empty synopsis/i)
  })
})
