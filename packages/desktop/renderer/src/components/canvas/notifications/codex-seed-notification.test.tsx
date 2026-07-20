// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import {
  __resetSeedLaterForTests,
  hideSeedForOpen,
  isSeedHiddenForOpen,
} from './seed-later-epoch.js'
import {
  CodexSeedNotificationProvider,
  useCodexSeedNotification,
} from './codex-seed-notification-context.js'
import { CodexProposalNotificationProvider } from './codex-proposal-notification-context.js'
import {
  codexSeedImportHandler,
  NOTIFICATION_TYPE_HANDLERS,
  sortNotificationItemsByPriority,
  type NotificationItem,
} from './notification-types.js'
import { useNotificationFeed } from './use-notification-feed.js'
import { RunGateStoreProvider } from '../../../contexts/run-gate-store.js'
import { NotificationCenterHub } from './NotificationCenterHub.js'

vi.mock('../../../hooks/use-continuity-notifications.js', () => ({
  useContinuityNotifications: () => ({
    pendingIntervalSuggestions: [],
    resolveIntervalSuggestion: vi.fn(),
  }),
}))
vi.mock('../outline-workshop/OutlinerRunContext.js', () => ({
  useOutlinerRunCtx: () => ({
    pendingProposals: [],
    requestOpenProposal: vi.fn(),
  }),
}))
vi.mock('../../../hooks/use-runs.js', () => ({
  useRuns: () => ({ runs: [] }),
}))
vi.mock('../../../hooks/use-live-runs.js', () => ({
  useLiveRuns: () => ({ runs: [] }),
}))

function eligibleStatus(over?: { create?: number; patchMissing?: number }) {
  return {
    status: 'eligible' as const,
    counts: {
      candidates: 3,
      create: over?.create ?? 2,
      patchMissing: over?.patchMissing ?? 1,
      alreadyCovered: 0,
      preservedManual: 0,
      blockers: 0,
    },
    blockers: [],
  }
}

function SeedHarness({
  bookId,
  lastOpenedAt,
  children,
}: {
  bookId: string | null
  lastOpenedAt: string | null
  children?: ReactNode
}) {
  return (
    <RunGateStoreProvider>
      <CodexSeedNotificationProvider bookId={bookId} lastOpenedAt={lastOpenedAt}>
        <CodexProposalNotificationProvider bookId={bookId}>
          {children ?? <SeedProbe />}
        </CodexProposalNotificationProvider>
      </CodexSeedNotificationProvider>
    </RunGateStoreProvider>
  )
}

function SeedProbe() {
  const seed = useCodexSeedNotification()
  const feed = useNotificationFeed()
  return (
    <div>
      <span data-testid="visible">{String(seed.visible)}</span>
      <span data-testid="unread">{feed.unreadCount}</span>
      <span data-testid="status">{seed.status?.status ?? 'null'}</span>
      <button type="button" onClick={() => seed.dismissSeedLater()}>
        later
      </button>
      <button
        type="button"
        onClick={() => {
          void seed.requestSeedImport().catch(() => undefined)
        }}
      >
        accept
      </button>
    </div>
  )
}

describe('seed open-identity Later', () => {
  beforeEach(() => {
    __resetSeedLaterForTests()
  })

  it('hide is keyed by bookId+lastOpenedAt; new open resurfaces', () => {
    hideSeedForOpen('book-a', 't1')
    expect(isSeedHiddenForOpen('book-a', 't1')).toBe(true)
    expect(isSeedHiddenForOpen('book-a', 't2')).toBe(false)
  })
})

describe('shared Console ↔ Pipeline Later behavior', () => {
  beforeEach(() => {
    __resetSeedLaterForTests()
    cleanup()
    ;(window as { muses?: unknown }).muses = {
      codex: {
        seedStatus: vi.fn(async () => eligibleStatus()),
        seed: vi.fn(async () => ({
          ok: true,
          seeded: 2,
          patched: 1,
          markedSeeded: true,
        })),
        onChange: vi.fn(() => () => {}),
      },
      codexProposal: {
        list: vi.fn(async () => []),
        onChange: vi.fn(() => () => {}),
      },
    }
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('Console Later immediately suppresses Pipeline unreadCount (same provider)', async () => {
    render(<SeedHarness bookId="book-a" lastOpenedAt="2026-07-19T01:00:00.000Z" />)
    await waitFor(() => expect(screen.getByTestId('visible').textContent).toBe('true'))
    await waitFor(() => expect(screen.getByTestId('unread').textContent).toBe('1'))

    await userEvent.click(screen.getByRole('button', { name: 'later' }))
    expect(screen.getByTestId('visible').textContent).toBe('false')
    expect(screen.getByTestId('unread').textContent).toBe('0')
  })

  it('same open stays hidden; reopen same bookId with new lastOpenedAt resurfaces', async () => {
    const { rerender } = render(
      <SeedHarness bookId="book-a" lastOpenedAt="2026-07-19T01:00:00.000Z" />,
    )
    await waitFor(() => expect(screen.getByTestId('visible').textContent).toBe('true'))

    await userEvent.click(screen.getByRole('button', { name: 'later' }))
    expect(screen.getByTestId('visible').textContent).toBe('false')

    // same open identity — still hidden
    rerender(<SeedHarness bookId="book-a" lastOpenedAt="2026-07-19T01:00:00.000Z" />)
    expect(screen.getByTestId('visible').textContent).toBe('false')

    // close
    rerender(<SeedHarness bookId={null} lastOpenedAt={null} />)
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('null'))

    // reopen same bookId, new lastOpenedAt
    rerender(<SeedHarness bookId="book-a" lastOpenedAt="2026-07-19T02:00:00.000Z" />)
    await waitFor(() => expect(screen.getByTestId('visible').textContent).toBe('true'))
  })

  it('accept ok:false keeps pending card', async () => {
    ;(window as unknown as { muses: { codex: { seed: ReturnType<typeof vi.fn> } } }).muses.codex.seed = vi.fn(
      async () => ({
        ok: false,
        seeded: 0,
        patched: 0,
        markedSeeded: false,
        error: 'blocked',
        code: 'seed_blocked',
      }),
    )
    render(<SeedHarness bookId="book-a" lastOpenedAt="2026-07-19T01:00:00.000Z" />)
    await waitFor(() => expect(screen.getByTestId('visible').textContent).toBe('true'))
    await userEvent.click(screen.getByRole('button', { name: 'accept' }))
    await waitFor(() => expect(screen.getByTestId('visible').textContent).toBe('true'))
  })

  it('stale seedStatus from book A cannot land under book B', async () => {
    let resolveA!: (v: unknown) => void
    const aPromise = new Promise((resolve) => {
      resolveA = resolve
    })
    const seedStatus = vi.fn(async (id: string) => {
      if (id === 'book-a') return aPromise
      return {
        status: 'not-needed' as const,
        counts: {
          candidates: 0,
          create: 0,
          patchMissing: 0,
          alreadyCovered: 0,
          preservedManual: 0,
          blockers: 0,
        },
        blockers: [],
      }
    })
    ;(window as unknown as { muses: { codex: { seedStatus: typeof seedStatus } } }).muses.codex.seedStatus =
      seedStatus

    const { rerender } = render(
      <SeedHarness bookId="book-a" lastOpenedAt="t-a" />,
    )
    rerender(<SeedHarness bookId="book-b" lastOpenedAt="t-b" />)
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('not-needed'))

    await act(async () => {
      resolveA(eligibleStatus({ create: 99 }))
      await Promise.resolve()
    })
    expect(screen.getByTestId('status').textContent).toBe('not-needed')
    expect(screen.getByTestId('visible').textContent).toBe('false')
  })

  it('A eligible → switch to delayed B not-needed: no seed card/count before B resolves', async () => {
    let resolveB!: (v: unknown) => void
    const bPromise = new Promise((resolve) => {
      resolveB = resolve
    })
    const seedStatus = vi.fn(async (id: string) => {
      if (id === 'book-a') return eligibleStatus({ create: 5 })
      return bPromise
    })
    ;(window as unknown as { muses: { codex: { seedStatus: typeof seedStatus } } }).muses.codex.seedStatus =
      seedStatus

    const { rerender } = render(
      <SeedHarness bookId="book-a" lastOpenedAt="t-a" />,
    )
    await waitFor(() => expect(screen.getByTestId('visible').textContent).toBe('true'))

    rerender(<SeedHarness bookId="book-b" lastOpenedAt="t-b" />)
    expect(screen.getByTestId('visible').textContent).toBe('false')
    expect(screen.getByTestId('unread').textContent).toBe('0')
    expect(screen.getByTestId('status').textContent).toBe('null')

    await act(async () => {
      resolveB({
        status: 'not-needed',
        counts: {
          candidates: 0,
          create: 0,
          patchMissing: 0,
          alreadyCovered: 0,
          preservedManual: 0,
          blockers: 0,
        },
        blockers: [],
      })
      await Promise.resolve()
    })
    await waitFor(() => expect(screen.getByTestId('status').textContent).toBe('not-needed'))
    expect(screen.getByTestId('visible').textContent).toBe('false')
    expect(screen.getByTestId('unread').textContent).toBe('0')
  })

  it('feed emits typed create+patchMissing (handler copy matches)', async () => {
    ;(window as { muses?: unknown }).muses = {
      codex: {
        seedStatus: vi.fn(async () => eligibleStatus({ create: 2, patchMissing: 3 })),
        seed: vi.fn(),
        onChange: vi.fn(() => () => {}),
      },
    }
    function FeedProbe() {
      const feed = useNotificationFeed()
      const seed = feed.items.find((i) => i.kind === 'codex-seed-import')
      return (
        <div>
          <span data-testid="has-seed">{String(Boolean(seed))}</span>
          <span data-testid="copy">
            {seed
              ? codexSeedImportHandler.describe(
                  seed.data as { bookId: string; create: number; patchMissing: number },
                ).description
              : ''}
          </span>
        </div>
      )
    }
    render(
      <SeedHarness bookId="book-a" lastOpenedAt="2026-07-19T01:00:00.000Z">
        <FeedProbe />
      </SeedHarness>,
    )
    await waitFor(() => expect(screen.getByTestId('has-seed').textContent).toBe('true'))
    expect(screen.getByTestId('copy').textContent).toBe(
      '可按当前进度导入约 5 条设定（新建 2 · 补缺 3）',
    )
  })
})

describe('cross-kind priority', () => {
  it('sort puts revise > outline > seed > continuity (Console primary = Hub)', () => {
    const items: NotificationItem[] = [
      { id: '1', kind: 'continuity-interval-suggestion', createdAt: 'a', data: {} },
      {
        id: '2',
        kind: 'codex-seed-import',
        createdAt: 'b',
        data: { bookId: 'b', create: 1, patchMissing: 0 },
      },
      { id: '3', kind: 'revise-gate', createdAt: 'c', data: {} },
      {
        id: '4',
        kind: 'outline-proposal',
        createdAt: 'd',
        data: { id: 'p', items: [], mode: 'cold-start' },
      },
    ]
    expect(sortNotificationItemsByPriority(items).map((i) => i.kind)).toEqual([
      'revise-gate',
      'outline-proposal',
      'codex-seed-import',
      'continuity-interval-suggestion',
    ])
    expect(NOTIFICATION_TYPE_HANDLERS['codex-seed-import']).toBe(codexSeedImportHandler)
  })

  it('describe uses create+patchMissing exact copy', () => {
    const d = codexSeedImportHandler.describe({
      bookId: 'b',
      create: 2,
      patchMissing: 3,
    })
    expect(d.description).toBe('可按当前进度导入约 5 条设定（新建 2 · 补缺 3）')
    expect(d.title).toBe('从设定稿导入秘典')
  })
})

describe('Hub is-primary from display order', () => {
  it('unsorted input still marks highest-priority displayed card is-primary', () => {
    const items: NotificationItem[] = [
      {
        id: 'low',
        kind: 'continuity-interval-suggestion',
        createdAt: '2026-01-01T00:00:00Z',
        data: {
          id: 'c1',
          triggerPasses: 3,
          currentIntervalChapters: 10,
          suggestedIntervalChapters: 20,
          status: 'pending',
          createdAt: '',
        },
      },
      {
        id: 'high',
        kind: 'revise-gate',
        createdAt: '2026-01-01T00:00:01Z',
        data: { runId: 'r1', chapter: 1, blockCount: 1 },
      },
    ]
    render(
      <NotificationCenterHub
        items={items}
        handlers={NOTIFICATION_TYPE_HANDLERS}
        actionContext={{}}
      />,
    )
    const high = document.querySelector('[data-kind="revise-gate"]')
    const low = document.querySelector('[data-kind="continuity-interval-suggestion"]')
    expect(high).toHaveClass('is-primary')
    expect(low).not.toHaveClass('is-primary')
  })
})
