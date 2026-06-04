import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { scanBook } from './book-scanner'

let root: string

beforeEach(() => {
  root = join(tmpdir(), `book-scanner-test-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  mkdirSync(root, { recursive: true })
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('scanBook', () => {
  it('returns empty groups for an empty book root', () => {
    mkdirSync(join(root, '.swarm'), { recursive: true })
    const snap = scanBook(root, 'book-1')
    expect(snap.bookId).toBe('book-1')
    expect(snap.chapters).toEqual([])
    expect(snap.truthFiles).toEqual([])
    expect(snap.settings).toEqual([])
    expect(snap.scannedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  it('lists chapters with text.md and per-chapter truth.json', () => {
    mkdirSync(join(root, '.swarm/chapters/0001'), { recursive: true })
    writeFileSync(join(root, '.swarm/chapters/0001/text.md'), 'chapter one prose', 'utf-8')
    writeFileSync(join(root, '.swarm/chapters/0001/truth.json'), '{}', 'utf-8')
    mkdirSync(join(root, '.swarm/chapters/0002'), { recursive: true })
    writeFileSync(join(root, '.swarm/chapters/0002/text.md'), 'chapter two prose', 'utf-8')
    writeFileSync(join(root, '.swarm/chapters/0002/truth.json'), '{"x":1}', 'utf-8')

    const snap = scanBook(root, 'book-1')

    expect(snap.chapters).toEqual([
      { chapter: 1, textPath: '.swarm/chapters/0001/text.md', hasText: true, byteCount: 17 },
      { chapter: 2, textPath: '.swarm/chapters/0002/text.md', hasText: true, byteCount: 17 },
    ])
    expect(snap.truthFiles).toEqual([
      { chapter: 1, filePath: '.swarm/chapters/0001/truth.json', byteCount: 2 },
      { chapter: 2, filePath: '.swarm/chapters/0002/truth.json', byteCount: 7 },
    ])
  })

  it('uses the dirent name for truth path and handles non-padded dirs consistently', () => {
    mkdirSync(join(root, '.swarm/chapters/2'), { recursive: true })
    writeFileSync(join(root, '.swarm/chapters/2/text.md'), 'two', 'utf-8')
    writeFileSync(join(root, '.swarm/chapters/2/truth.json'), '{}', 'utf-8')

    const snap = scanBook(root, 'book-1')

    expect(snap.chapters).toEqual([
      { chapter: 2, textPath: '.swarm/chapters/2/text.md', hasText: true, byteCount: 3 },
    ])
    expect(snap.truthFiles).toEqual([
      { chapter: 2, filePath: '.swarm/chapters/2/truth.json', byteCount: 2 },
    ])
  })

  it('marks chapter as hasText:false when text.md is missing but the dir exists', () => {
    mkdirSync(join(root, '.swarm/chapters/0001'), { recursive: true })
    writeFileSync(join(root, '.swarm/chapters/0001/truth.json'), '{}', 'utf-8')
    const snap = scanBook(root, 'book-1')
    expect(snap.chapters).toEqual([
      { chapter: 1, textPath: '.swarm/chapters/0001/text.md', hasText: false, byteCount: 0 },
    ])
    expect(snap.truthFiles).toHaveLength(1)
  })

  it('uses meta.json title for chapters whose text.md has no h1 title', () => {
    mkdirSync(join(root, '.swarm/chapters/0001'), { recursive: true })
    writeFileSync(join(root, '.swarm/chapters/0001/text.md'), 'chapter one prose', 'utf-8')
    writeFileSync(
      join(root, '.swarm/chapters/0001/meta.json'),
      JSON.stringify({ chapter: 1, title: '腰牌与晨雾', committedAt: '2026-06-04T00:00:00.000Z', promptVersions: {} }),
      'utf-8',
    )

    const snap = scanBook(root, 'book-1')

    expect(snap.chapters).toEqual([
      { chapter: 1, textPath: '.swarm/chapters/0001/text.md', hasText: true, byteCount: 17, title: '腰牌与晨雾' },
    ])
  })

  it('falls back to the leading text.md h1 when meta.json has no title', () => {
    mkdirSync(join(root, '.swarm/chapters/0001'), { recursive: true })
    writeFileSync(join(root, '.swarm/chapters/0001/text.md'), '# 旧标题\n\nchapter one prose', 'utf-8')
    writeFileSync(
      join(root, '.swarm/chapters/0001/meta.json'),
      JSON.stringify({ chapter: 1, committedAt: '2026-06-04T00:00:00.000Z', promptVersions: {} }),
      'utf-8',
    )

    const snap = scanBook(root, 'book-1')

    expect(snap.chapters).toEqual([
      { chapter: 1, textPath: '.swarm/chapters/0001/text.md', hasText: true, byteCount: 30, title: '旧标题' },
    ])
  })

  it('falls back to a completed writer run checkpoint title for legacy chapters', () => {
    mkdirSync(join(root, '.swarm/chapters/0001'), { recursive: true })
    writeFileSync(join(root, '.swarm/chapters/0001/text.md'), 'chapter one prose', 'utf-8')
    writeFileSync(
      join(root, '.swarm/chapters/0001/meta.json'),
      JSON.stringify({ chapter: 1, committedAt: '2026-06-04T00:00:00.000Z', promptVersions: {} }),
      'utf-8',
    )

    mkdirSync(join(root, '.swarm/runs/run-draft/checkpoints'), { recursive: true })
    writeFileSync(
      join(root, '.swarm/runs/run-draft/meta.json'),
      JSON.stringify({ runId: 'run-draft', chapter: 1, status: 'running', startedAt: 1 }),
      'utf-8',
    )
    writeFileSync(
      join(root, '.swarm/runs/run-draft/checkpoints/writing-attempt-1.json'),
      JSON.stringify({ checkpoint: { stage: 'writing', status: 'completed', attempt: 1 }, product: { chapterTitle: '弃稿标题' } }),
      'utf-8',
    )

    mkdirSync(join(root, '.swarm/runs/run-final/checkpoints'), { recursive: true })
    writeFileSync(
      join(root, '.swarm/runs/run-final/meta.json'),
      JSON.stringify({ runId: 'run-final', chapter: 1, status: 'completed', startedAt: 2 }),
      'utf-8',
    )
    writeFileSync(
      join(root, '.swarm/runs/run-final/checkpoints/writing-attempt-1.json'),
      JSON.stringify({ checkpoint: { stage: 'writing', status: 'completed', attempt: 1 }, product: { chapterTitle: '月下旧牌' } }),
      'utf-8',
    )

    const snap = scanBook(root, 'book-1')

    expect(snap.chapters).toEqual([
      { chapter: 1, textPath: '.swarm/chapters/0001/text.md', hasText: true, byteCount: 17, title: '月下旧牌' },
    ])
  })

  it('does not use truth summary title as a chapter title fallback', () => {
    mkdirSync(join(root, '.swarm/chapters/0001'), { recursive: true })
    writeFileSync(join(root, '.swarm/chapters/0001/text.md'), 'chapter one prose', 'utf-8')
    writeFileSync(
      join(root, '.swarm/chapters/0001/truth.json'),
      JSON.stringify({ summaries: [{ chapter: 1, title: '剧情摘要标题' }] }),
      'utf-8',
    )

    const snap = scanBook(root, 'book-1')

    expect(snap.chapters).toEqual([
      { chapter: 1, textPath: '.swarm/chapters/0001/text.md', hasText: true, byteCount: 17 },
    ])
  })

  it('emits five virtual setting rows when bookbible-drafts has a finalIndex', () => {
    mkdirSync(join(root, '.swarm/bookbible-drafts'), { recursive: true })
    const draft = {
      index: 2,
      architectOutput: {
        storyFrame: 'frame body',
        volumeMap: 'volume body',
        roles: 'roles body',
        bookRules: 'rules body',
        pendingHooks: 'hooks body',
      },
      auditReport: null,
      status: 'final',
      createdAt: '2026-05-25T00:00:00.000Z',
    }
    writeFileSync(
      join(root, '.swarm/bookbible-drafts/draft-2.json'),
      JSON.stringify(draft),
      'utf-8',
    )
    writeFileSync(
      join(root, '.swarm/bookbible-drafts/index.json'),
      JSON.stringify({ drafts: [], finalIndex: 2, nextIndex: 3 }),
      'utf-8',
    )

    const snap = scanBook(root, 'book-1')
    expect(snap.settings).toHaveLength(5)
    expect(snap.settings[0]).toEqual({
      kind: 'bookbible-section',
      section: 'storyFrame',
      draftIndex: 2,
      sourcePath: '.swarm/bookbible-drafts/draft-2.json',
      byteCount: 'frame body'.length,
    })
    // Order: storyFrame, volumeMap, roles, bookRules, pendingHooks
    expect(snap.settings.map((s) => (s.kind === 'bookbible-section' ? s.section : null))).toEqual([
      'storyFrame', 'volumeMap', 'roles', 'bookRules', 'pendingHooks',
    ])
  })

  it('skips bookbible virtual rows when finalIndex is null', () => {
    mkdirSync(join(root, '.swarm/bookbible-drafts'), { recursive: true })
    writeFileSync(
      join(root, '.swarm/bookbible-drafts/index.json'),
      JSON.stringify({ drafts: [], finalIndex: null, nextIndex: 1 }),
      'utf-8',
    )
    const snap = scanBook(root, 'book-1')
    expect(snap.settings).toEqual([])
  })

  it('lists top-level .swarm/*.md as legacy top-md entries (alphabetical)', () => {
    mkdirSync(join(root, '.swarm'), { recursive: true })
    writeFileSync(join(root, '.swarm/zeta.md'), 'z body', 'utf-8')
    writeFileSync(join(root, '.swarm/alpha.md'), 'a body', 'utf-8')

    const snap = scanBook(root, 'book-1')
    expect(snap.settings).toEqual([
      { kind: 'top-md', filename: 'alpha.md', filePath: '.swarm/alpha.md', byteCount: 6 },
      { kind: 'top-md', filename: 'zeta.md', filePath: '.swarm/zeta.md', byteCount: 6 },
    ])
  })

  it('ignores bookbible-drafts/ subdir, dot-files, *.tmp, *.bak in top-level scan', () => {
    mkdirSync(join(root, '.swarm/bookbible-drafts'), { recursive: true })
    writeFileSync(join(root, '.swarm/bookbible-drafts/draft-1.json'), '{}', 'utf-8')
    writeFileSync(join(root, '.swarm/.DS_Store'), 'x', 'utf-8')
    writeFileSync(join(root, '.swarm/scratch.tmp'), 'x', 'utf-8')
    writeFileSync(join(root, '.swarm/backup.bak'), 'x', 'utf-8')
    writeFileSync(join(root, '.swarm/good.md'), 'g', 'utf-8')

    const snap = scanBook(root, 'book-1')
    expect(snap.settings.map((s) => (s.kind === 'top-md' ? s.filename : null))).toEqual(['good.md'])
  })
})
