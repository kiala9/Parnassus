import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { mkdirSync, writeFileSync, rmSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { BookWatcher } from './book-watcher'

let root: string
let watcher: BookWatcher

beforeEach(() => {
  root = join(tmpdir(), `book-watcher-test-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  mkdirSync(join(root, '.swarm/chapters/0001'), { recursive: true })
  watcher = new BookWatcher({ debounceMs: 50 })  // shorter debounce for tests
})

afterEach(async () => {
  await watcher.detach()
  rmSync(root, { recursive: true, force: true })
})

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

describe('BookWatcher', () => {
  it('emits event:book-files-changed with the bookId after a file is created', async () => {
    const send = vi.fn()
    watcher.attach('book-1', root, send)
    await sleep(120)  // let chokidar initialize past ignoreInitial
    writeFileSync(join(root, '.swarm/chapters/0001/text.md'), 'hello', 'utf-8')
    await sleep(350)  // wait > debounce
    expect(send).toHaveBeenCalledWith(
      'event:book-files-changed',
      expect.objectContaining({ bookId: 'book-1' }),
    )
  })

  it('ignores writes inside bookbible-drafts/', async () => {
    const send = vi.fn()
    watcher.attach('book-1', root, send)
    await sleep(120)
    mkdirSync(join(root, '.swarm/bookbible-drafts'), { recursive: true })
    writeFileSync(join(root, '.swarm/bookbible-drafts/draft-1.json'), '{}', 'utf-8')
    await sleep(350)
    expect(send).not.toHaveBeenCalled()
  })

  it('ignores .tmp and .bak files', async () => {
    const send = vi.fn()
    watcher.attach('book-1', root, send)
    await sleep(120)
    writeFileSync(join(root, '.swarm/scratch.tmp'), 'x', 'utf-8')
    writeFileSync(join(root, '.swarm/backup.bak'), 'x', 'utf-8')
    await sleep(350)
    expect(send).not.toHaveBeenCalled()
  })

  it('ignores writes inside sessions/ and ui-state.json', async () => {
    const send = vi.fn()
    watcher.attach('book-1', root, send)
    await sleep(120)
    mkdirSync(join(root, '.swarm/sessions'), { recursive: true })
    writeFileSync(join(root, '.swarm/sessions/session-1.json'), '{}', 'utf-8')
    writeFileSync(join(root, '.swarm/ui-state.json'), '{}', 'utf-8')
    await sleep(350)
    expect(send).not.toHaveBeenCalled()
  })

  it('coalesces multiple changes inside the debounce window into one emit', async () => {
    const send = vi.fn()
    watcher.attach('book-1', root, send)
    await sleep(120)
    writeFileSync(join(root, '.swarm/chapters/0001/text.md'), 'one', 'utf-8')
    writeFileSync(join(root, '.swarm/chapters/0001/truth.json'), '{}', 'utf-8')
    appendFileSync(join(root, '.swarm/chapters/0001/text.md'), ' more', 'utf-8')
    await sleep(350)
    expect(send).toHaveBeenCalledTimes(1)
    const [, payload] = send.mock.calls[0]!
    expect(payload.paths.length).toBeGreaterThanOrEqual(2)
  })

  it('detach() stops further emits', async () => {
    const send = vi.fn()
    watcher.attach('book-1', root, send)
    await sleep(120)
    await watcher.detach()
    writeFileSync(join(root, '.swarm/chapters/0001/text.md'), 'hi', 'utf-8')
    await sleep(350)
    expect(send).not.toHaveBeenCalled()
  })

  it('attach() called twice detaches the first watcher before starting the new one', async () => {
    const send1 = vi.fn()
    const send2 = vi.fn()
    watcher.attach('book-1', root, send1)
    await sleep(120)
    watcher.attach('book-2', root, send2)
    await sleep(120)
    writeFileSync(join(root, '.swarm/chapters/0001/text.md'), 'hi', 'utf-8')
    await sleep(350)
    expect(send1).not.toHaveBeenCalled()
    expect(send2).toHaveBeenCalledTimes(1)
    expect(send2.mock.calls[0]![1].bookId).toBe('book-2')
  })

  it('detach() resolves even if no watcher was attached', async () => {
    await expect(watcher.detach()).resolves.toBeUndefined()
  })
})
