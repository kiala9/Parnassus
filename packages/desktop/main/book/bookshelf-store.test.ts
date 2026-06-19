import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

let tmpRoot: string

beforeEach(() => {
  tmpRoot = mkdtempSync(path.join(tmpdir(), 'bookshelf-store-'))
})

afterEach(() => {
  rmSync(tmpRoot, { recursive: true, force: true })
})

function mkdirp(...parts: string[]): string {
  const dir = path.join(tmpRoot, ...parts)
  mkdirSync(dir, { recursive: true })
  return dir
}

describe('scanBookshelfStats', () => {
  it('returns null when .swarm does not exist', async () => {
    const { scanBookshelfStats } = await import('./bookshelf-store')

    expect(scanBookshelfStats(tmpRoot)).toBeNull()
  })

  it('counts padded chapter directories and currentChapter without text files', async () => {
    const { scanBookshelfStats } = await import('./bookshelf-store')
    mkdirp('.swarm', 'chapters', '0001')
    mkdirp('.swarm', 'chapters', '0003')

    const stats = scanBookshelfStats(tmpRoot)

    expect(stats).toMatchObject({
      totalChapters: 2,
      totalWords: 0,
      currentChapter: 3,
    })
  })

  it('sums text.md character counts', async () => {
    const { scanBookshelfStats } = await import('./bookshelf-store')
    const ch1 = mkdirp('.swarm', 'chapters', '0001')
    const ch2 = mkdirp('.swarm', 'chapters', '0002')
    writeFileSync(path.join(ch1, 'text.md'), 'abc', 'utf-8')
    writeFileSync(path.join(ch2, 'text.md'), 'de', 'utf-8')

    expect(scanBookshelfStats(tmpRoot)?.totalWords).toBe(5)
  })

  it('detects non-empty bookbible drafts and ignores empty or missing dirs', async () => {
    const { scanBookshelfStats } = await import('./bookshelf-store')
    mkdirp('.swarm')

    expect(scanBookshelfStats(tmpRoot)?.hasBookBible).toBe(false)

    mkdirp('.swarm', 'bookbible-drafts')
    expect(scanBookshelfStats(tmpRoot)?.hasBookBible).toBe(false)

    writeFileSync(
      path.join(tmpRoot, '.swarm', 'bookbible-drafts', 'draft.json'),
      '{}',
      'utf-8',
    )
    expect(scanBookshelfStats(tmpRoot)?.hasBookBible).toBe(true)
  })

  it('detects codex JSON files only', async () => {
    const { scanBookshelfStats } = await import('./bookshelf-store')
    mkdirp('.swarm')

    expect(scanBookshelfStats(tmpRoot)?.hasCodex).toBe(false)

    const codexDir = mkdirp('.swarm', 'codex')
    writeFileSync(path.join(codexDir, 'note.txt'), 'x', 'utf-8')
    expect(scanBookshelfStats(tmpRoot)?.hasCodex).toBe(false)

    writeFileSync(path.join(codexDir, 'entry.json'), '{}', 'utf-8')
    expect(scanBookshelfStats(tmpRoot)?.hasCodex).toBe(true)
  })

  it('uses null currentChapter when no valid chapter directories exist', async () => {
    const { scanBookshelfStats } = await import('./bookshelf-store')
    mkdirp('.swarm', 'chapters')

    expect(scanBookshelfStats(tmpRoot)?.currentChapter).toBeNull()
  })

  it('ignores non-padded chapter directory names', async () => {
    const { scanBookshelfStats } = await import('./bookshelf-store')
    mkdirp('.swarm', 'chapters', 'foo')
    mkdirp('.swarm', 'chapters', '12')
    mkdirp('.swarm', 'chapters', '0004')

    const stats = scanBookshelfStats(tmpRoot)

    expect(stats?.totalChapters).toBe(1)
    expect(stats?.currentChapter).toBe(4)
  })

  it('treats malformed codex and bookbible paths as absent', async () => {
    const { scanBookshelfStats } = await import('./bookshelf-store')
    mkdirp('.swarm')
    writeFileSync(path.join(tmpRoot, '.swarm', 'codex'), 'not a dir', 'utf-8')
    writeFileSync(
      path.join(tmpRoot, '.swarm', 'bookbible-drafts'),
      'not a dir',
      'utf-8',
    )

    const stats = scanBookshelfStats(tmpRoot)

    expect(stats?.hasCodex).toBe(false)
    expect(stats?.hasBookBible).toBe(false)
  })

  it('does not include currentPhase', async () => {
    const { scanBookshelfStats } = await import('./bookshelf-store')
    mkdirp('.swarm')

    const stats = scanBookshelfStats(tmpRoot)

    expect(stats).not.toBeNull()
    expect('currentPhase' in stats!).toBe(false)
  })
})
