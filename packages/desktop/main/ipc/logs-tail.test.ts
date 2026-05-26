import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
// Note: recordToLine is private; we test via behavior. Two options:
// (a) export recordToLine for testing
// (b) test only via integration (jsonl → chokidar → broadcast)
// Pick (a) — minimal export expansion for test isolation.

const testState = vi.hoisted(() => ({
  watch: vi.fn(),
  watchers: [] as Array<{
    path: string
    options: unknown
    close: ReturnType<typeof vi.fn>
    on: ReturnType<typeof vi.fn>
    handlers: Map<string, () => void | Promise<void>>
  }>,
}))

vi.mock('chokidar', () => ({
  default: {
    watch: testState.watch,
  },
}))

vi.mock('electron', () => ({
  BrowserWindow: {
    getAllWindows: vi.fn(() => []),
  },
}))

async function loadLogsTail() {
  return import('./logs-tail')
}

function installWatchMock(): void {
  testState.watch.mockImplementation((watchedPath: string, options: unknown) => {
    const watcher = {
      path: watchedPath,
      options,
      close: vi.fn(async () => undefined),
      handlers: new Map<string, () => void | Promise<void>>(),
      on: vi.fn((event: string, cb: () => void | Promise<void>) => {
        watcher.handlers.set(event, cb)
        return watcher
      }),
    }
    testState.watchers.push(watcher)
    return watcher
  })
}

describe('logs-tail setLogsTailRoot (P4-2 BC1)', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    testState.watchers.length = 0
    installWatchMock()
  })

  it('starts a watcher at the open book decisions log path', async () => {
    const { setLogsTailRoot } = await loadLogsTail()
    const rootDir = path.resolve('tmp/book-a')

    setLogsTailRoot(rootDir)

    expect(testState.watch).toHaveBeenCalledTimes(1)
    expect(testState.watch).toHaveBeenCalledWith(
      path.join(rootDir, '.swarm', 'decisions.jsonl'),
      { persistent: true, ignoreInitial: true },
    )
    expect(testState.watchers[0]?.on).toHaveBeenCalledWith(
      'add',
      expect.any(Function),
    )
    expect(testState.watchers[0]?.on).toHaveBeenCalledWith(
      'change',
      expect.any(Function),
    )
  })

  it('swaps the watcher when the open book root changes', async () => {
    const { setLogsTailRoot } = await loadLogsTail()
    const firstRoot = path.resolve('tmp/book-a')
    const secondRoot = path.resolve('tmp/book-b')

    setLogsTailRoot(firstRoot)
    setLogsTailRoot(secondRoot)

    expect(testState.watch).toHaveBeenCalledTimes(2)
    expect(testState.watchers[0]?.close).toHaveBeenCalledTimes(1)
    expect(testState.watchers[1]?.path).toBe(
      path.join(secondRoot, '.swarm', 'decisions.jsonl'),
    )
  })

  it('detaches the watcher when root is null', async () => {
    const { setLogsTailRoot } = await loadLogsTail()
    const rootDir = path.resolve('tmp/book-a')

    setLogsTailRoot(rootDir)
    setLogsTailRoot(null)

    expect(testState.watch).toHaveBeenCalledTimes(1)
    expect(testState.watchers[0]?.close).toHaveBeenCalledTimes(1)
  })

  it('is idempotent when re-targeting the same root twice', async () => {
    const { setLogsTailRoot } = await loadLogsTail()
    const rootDir = path.resolve('tmp/book-a')

    setLogsTailRoot(rootDir)
    setLogsTailRoot(rootDir)

    expect(testState.watch).toHaveBeenCalledTimes(1)
    expect(testState.watchers[0]?.close).not.toHaveBeenCalled()
  })
})

describe('logs-tail recordToLine (P4-2 T1)', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    testState.watchers.length = 0
    installWatchMock()
  })

  it('populates src from rec.agent and strips agent prefix from text', async () => {
    const { recordToLine } = await loadLogsTail()
    const out = recordToLine({
      ts: '2026-05-26T14:32:08.123Z',
      level: 'info',
      msg: 'drafted plan',
      agent: 'architect',
    })
    expect(out.src).toBe('architect')
    expect(out.text).toBe('drafted plan')
    expect(out.text).not.toMatch(/architect/)
  })

  it('defaults src to "system" when agent missing', async () => {
    const { recordToLine } = await loadLogsTail()
    const out = recordToLine({
      ts: '2026-05-26T14:31:55.000Z',
      level: 'info',
      msg: 'opened book',
    })
    expect(out.src).toBe('system')
  })

  it('preserves time/level/text fallbacks from existing logic', async () => {
    const { recordToLine } = await loadLogsTail()
    const out = recordToLine({
      ts: '2026-05-26T14:29:11.000Z',
      level: 'warn',
      type: 'reindex',
    })
    expect(out.time).toBe('14:29:11')
    expect(out.level).toBe('warn')
    expect(out.text).toBe('reindex')
    expect(out.src).toBe('system')
  })

  it('coerces unknown level to info', async () => {
    const { recordToLine } = await loadLogsTail()
    const out = recordToLine({
      ts: '2026-05-26T14:00:00.000Z',
      level: 'critical',
      msg: 'panic',
    })
    expect(out.level).toBe('info')
  })
})
