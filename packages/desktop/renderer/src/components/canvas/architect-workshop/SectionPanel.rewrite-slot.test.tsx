// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  MarkerIssue,
  MarkerIssueStates,
  MarkerResult,
} from '../../../../../shared/ipc-contract'
import {
  MarkerRevisionProvider,
  useMarkerRevision,
} from './MarkerRevisionContext'
import { SectionPanel } from './SectionPanel'
import { useWorkshopRewriteTrace } from './SectionAnnotationEditor'
import type { SectionRewriteTarget } from './useSectionRewrite'
import type { EditableField } from './marker-revision-reducer'

// ── DOM polyfills needed by CM6 in jsdom ────────────────────────────────

const originalScrollIntoView = HTMLElement.prototype.scrollIntoView

beforeEach(() => {
  if (!('ResizeObserver' in globalThis)) {
    ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  }
  HTMLElement.prototype.scrollIntoView = vi.fn()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.stubGlobal('muses', {
    pipeline: {
      startBookBibleRevisionStream: vi.fn(async () => ({ streamId: 'stream-1' })),
      acceptBookBibleRevision: vi.fn(async () => undefined),
      stopBookBibleRevisionStream: vi.fn(async () => undefined),
      readWorkingSidecar: vi.fn(async () => null),
    },
  })
})

afterEach(() => {
  cleanup()
  HTMLElement.prototype.scrollIntoView = originalScrollIntoView
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// ── Fixtures ────────────────────────────────────────────────────────────

const STORY_TEXT = 'Hello world of legends and maps.'
const STORY_FROM = STORY_TEXT.indexOf('world')
const STORY_TO = STORY_FROM + 'world'.length

const storyIssue: MarkerIssue = {
  id: 'story-1',
  dimension: '世界一致性',
  severity: 'warn',
  section: 'storyFrame',
  evidence: 'world',
  description: 'needs a firmer rule',
  suggestion: 'rewrite world rule',
  anchor: { matchQuality: 'exact', charStart: STORY_FROM, charEnd: STORY_TO },
}

const ROLES_RAW = '---ROLE---\nname: 米可\n---CONTENT---\n观察癖与神秘感'
const ROLE_EVIDENCE = '观察癖'
const ROLES_FROM = ROLES_RAW.indexOf(ROLE_EVIDENCE)
const ROLES_TO = ROLES_FROM + ROLE_EVIDENCE.length

const rolesIssue: MarkerIssue = {
  id: 'role-1',
  dimension: '角色区分度',
  severity: 'warn',
  section: 'roles',
  evidence: ROLE_EVIDENCE,
  description: 'needs stronger contrast',
  suggestion: 'rewrite role tags',
  anchor: { matchQuality: 'exact', charStart: ROLES_FROM, charEnd: ROLES_TO },
}

const BOOK_RULES_RAW = 'tone: dark\n\n- 规则正文里的关键句必须更硬。'
const RULES_EVIDENCE = '关键句必须更硬'
const RULES_FROM = BOOK_RULES_RAW.indexOf(RULES_EVIDENCE)
const RULES_TO = RULES_FROM + RULES_EVIDENCE.length

const rulesIssue: MarkerIssue = {
  id: 'rule-1',
  dimension: '规则一致性',
  severity: 'info',
  section: 'bookRules',
  evidence: RULES_EVIDENCE,
  description: 'tighten the rule',
  suggestion: 'harden the rule sentence',
  anchor: { matchQuality: 'exact', charStart: RULES_FROM, charEnd: RULES_TO },
}

const VOLUME_RAW = '## 第一卷 出发\n### Objective\n离开港口。'
const VOLUME_EVIDENCE = '离开港口'
const VOLUME_FROM = VOLUME_RAW.indexOf(VOLUME_EVIDENCE)
const VOLUME_TO = VOLUME_FROM + VOLUME_EVIDENCE.length

const volumeIssue: MarkerIssue = {
  id: 'vol-1',
  dimension: '长线承载力',
  severity: 'warn',
  section: 'volumeMap',
  evidence: VOLUME_EVIDENCE,
  description: 'volume objective needs punch',
  suggestion: 'rewrite objective',
  anchor: { matchQuality: 'exact', charStart: VOLUME_FROM, charEnd: VOLUME_TO },
}

const TABLE_RAW = [
  '| 伏笔 | 埋设章 |',
  '| --- | --- |',
  '| 钥匙 | 1 |',
].join('\n')
const TABLE_EVIDENCE = '钥匙'
const TABLE_FROM = TABLE_RAW.indexOf(TABLE_EVIDENCE)
const TABLE_TO = TABLE_FROM + TABLE_EVIDENCE.length

const tableIssue: MarkerIssue = {
  id: 'hook-1',
  dimension: '伏笔回收',
  severity: 'info',
  section: 'pendingHooks',
  evidence: TABLE_EVIDENCE,
  description: 'hook needs recovery note',
  suggestion: 'clarify recovery',
  anchor: {
    matchQuality: 'exact',
    charStart: TABLE_FROM,
    charEnd: TABLE_TO,
    line: 3,
  },
}

function markerResultFor(issues: readonly MarkerIssue[]): MarkerResult {
  return {
    issues: [...issues],
    runId: 'run-rewrite-1',
    generatedAt: '2026-06-15T00:00:00.000Z',
    model: 'gpt-5.5',
    provider: 'opencode-go',
    promptRef: 'prompt',
    markerStatus: 'complete',
  }
}

// ── Harness (comment-rail MarkersLoader + MarkerRevisionProvider) ───────

function MarkersLoader({
  children,
  issues,
  startStream = false,
  streamId = 'stream-1',
}: {
  children: ReactNode
  issues: readonly MarkerIssue[]
  startStream?: boolean
  streamId?: string
}) {
  const { dispatch } = useMarkerRevision()
  const loadedRef = useRef(false)
  useEffect(() => {
    if (loadedRef.current) return
    loadedRef.current = true
    const issueStates: MarkerIssueStates = {}
    for (const issue of issues) issueStates[issue.id] = 'open'
    dispatch({
      type: 'MARKERS_LOADED',
      draftIndex: 0,
      revision: 1,
      markerResult: markerResultFor(issues),
      issueStates,
    })
    if (startStream) {
      const first = issues[0]
      if (first) {
        dispatch({
          type: 'START_AI_REVISE',
          issueId: first.id,
          section: first.section,
          streamId,
        })
      }
    }
  }, [dispatch, issues, startStream, streamId])
  return <>{children}</>
}

function StreamDriver({
  children,
}: {
  children: (api: {
    start: (issue: MarkerIssue, streamId?: string) => void
    delta: (text: string, streamId?: string) => void
    done: (
      status: 'complete' | 'error' | 'aborted',
      streamId?: string,
      error?: string,
    ) => void
  }) => ReactNode
}) {
  const { dispatch } = useMarkerRevision()
  const api = {
    start: (issue: MarkerIssue, streamId = 'stream-1') => {
      dispatch({
        type: 'START_AI_REVISE',
        issueId: issue.id,
        section: issue.section,
        streamId,
      })
    },
    delta: (text: string, streamId = 'stream-1') => {
      dispatch({ type: 'AI_REVISE_DELTA', streamId, delta: text })
    },
    done: (
      status: 'complete' | 'error' | 'aborted',
      streamId = 'stream-1',
      error?: string,
    ) => {
      dispatch({
        type: 'AI_REVISE_DONE',
        streamId,
        status,
        ...(error !== undefined ? { error } : {}),
      })
    },
  }
  return <>{children(api)}</>
}

function harness(opts: {
  field: EditableField
  value: string
  issues: readonly MarkerIssue[]
  startStream?: boolean
  isEditing?: boolean
  onAcceptRevision?: (field: EditableField, merged: string) => void
  annotationOff?: boolean
}) {
  const issues = opts.issues
  const onAcceptRevision = opts.onAcceptRevision

  function PanelShell() {
    const [editing, setEditing] = useState(opts.isEditing ?? false)
    const [editValue, setEditValue] = useState<string | null>(
      opts.isEditing ? opts.value : null,
    )
    return (
      <SectionPanel
        field={opts.field}
        value={opts.value}
        isActive
        isEditing={editing}
        editValue={editValue}
        onEditChange={(_field, next) => setEditValue(next)}
        onToggleEdit={() => {
          setEditing((prev) => {
            const next = !prev
            setEditValue(next ? opts.value : null)
            return next
          })
        }}
        collapsible={false}
        disabled={false}
        markerIssues={issues}
        markerIssueStates={Object.fromEntries(
          issues.map((issue) => [issue.id, 'open' as const]),
        )}
        bookId="book-1"
        {...(onAcceptRevision ? { onAcceptRevision } : {})}
      />
    )
  }

  function MaybeCloseAnnotation({ children }: { children: ReactNode }) {
    const { state } = useMarkerRevision()
    useEffect(() => {
      if (!opts.annotationOff) return
      // Wait until markers have loaded so annotation auto-opens, then close it.
      if (state.mode !== 'loaded') return
      const btn = document.querySelector<HTMLButtonElement>('.aw-section-annot-btn.is-on')
      btn?.click()
    }, [state.mode])
    return <>{children}</>
  }

  return (
    <MarkerRevisionProvider>
      <MarkersLoader issues={issues} startStream={opts.startStream ?? false}>
        <MaybeCloseAnnotation>
          <PanelShell />
        </MaybeCloseAnnotation>
      </MarkersLoader>
    </MarkerRevisionProvider>
  )
}

function harnessWithDriver(opts: {
  field: EditableField
  value: string
  issues: readonly MarkerIssue[]
  onAcceptRevision?: (field: EditableField, merged: string) => void
  annotationOff?: boolean
}) {
  let driver: {
    start: (issue: MarkerIssue, streamId?: string) => void
    delta: (text: string, streamId?: string) => void
    done: (
      status: 'complete' | 'error' | 'aborted',
      streamId?: string,
      error?: string,
    ) => void
  } | null = null

  function PanelShell() {
    const [editing, setEditing] = useState(false)
    const [editValue, setEditValue] = useState<string | null>(null)
    return (
      <SectionPanel
        field={opts.field}
        value={opts.value}
        isActive
        isEditing={editing}
        editValue={editValue}
        onEditChange={(_field, next) => setEditValue(next)}
        onToggleEdit={() => {
          setEditing((prev) => {
            const next = !prev
            setEditValue(next ? opts.value : null)
            return next
          })
        }}
        collapsible={false}
        disabled={false}
        markerIssues={opts.issues}
        markerIssueStates={Object.fromEntries(
          opts.issues.map((issue) => [issue.id, 'open' as const]),
        )}
        bookId="book-1"
        {...(opts.onAcceptRevision
          ? { onAcceptRevision: opts.onAcceptRevision }
          : {})}
      />
    )
  }

  const ui = (
    <MarkerRevisionProvider>
      <MarkersLoader issues={opts.issues} startStream={false}>
        <StreamDriver>
          {(api) => {
            driver = api
            return <PanelShell />
          }}
        </StreamDriver>
      </MarkersLoader>
    </MarkerRevisionProvider>
  )

  return {
    ui,
    getDriver: () => {
      if (!driver) throw new Error('stream driver not ready')
      return driver
    },
  }
}

async function waitForRewriteHost(root: ParentNode = document): Promise<HTMLElement> {
  await waitFor(() => {
    expect(root.querySelector('.rx-host')).not.toBeNull()
  })
  return root.querySelector('.rx-host') as HTMLElement
}

async function waitForToolbar(root: ParentNode = document): Promise<HTMLElement> {
  await waitFor(() => {
    expect(root.querySelector('.rx-toolbar')).not.toBeNull()
  })
  return root.querySelector('.rx-toolbar') as HTMLElement
}

function makeRewriteTarget(opts: {
  streamId: string
  phase: 'streaming' | 'done' | 'error'
  candidate: string
  originalText: string
  terminalStatus?: 'complete' | 'error' | 'aborted' | null
  error?: string
}): SectionRewriteTarget {
  return {
    slot: {
      issueId: 'story-1',
      streamId: opts.streamId,
      section: 'storyFrame',
      phase: opts.phase,
      terminalStatus: opts.terminalStatus ?? null,
      candidate: opts.candidate,
      view: 'new',
      anchor: {
        matchQuality: 'exact',
        charStart: STORY_FROM,
        charEnd: STORY_TO,
      },
      originalText: opts.originalText,
      anchorResolved: true,
      ...(opts.error !== undefined ? { error: opts.error } : {}),
    },
    onToggleView: vi.fn(),
    onAccept: vi.fn(),
    onRestore: vi.fn(),
    onStop: vi.fn(),
    onRetry: vi.fn(),
  }
}

// ── Cases ───────────────────────────────────────────────────────────────

describe('useWorkshopRewriteTrace lifecycle', () => {
  it('11a. empty streaming candidate stays ready past 45ms; first delta reveals (not instant settle)', () => {
    vi.useFakeTimers()
    const streamId = 'stream-empty'
    const base = makeRewriteTarget({
      streamId,
      phase: 'streaming',
      candidate: '',
      originalText: 'world',
    })

    try {
      const { result, rerender } = renderHook(
        ({ target }) => useWorkshopRewriteTrace(target),
        { initialProps: { target: base } },
      )

      expect(result.current).toMatchObject({
        phase: 'covering',
        revealedChars: 0,
        targetChars: 0,
      })

      act(() => {
        vi.advanceTimersByTime(90)
      })
      expect(result.current).toMatchObject({
        phase: 'covering',
        revealedChars: 0,
        targetChars: 0,
      })

      rerender({
        target: makeRewriteTarget({
          streamId,
          phase: 'streaming',
          candidate: 'cosmos',
          originalText: 'world',
        }),
      })

      act(() => {
        vi.advanceTimersByTime(45)
      })

      expect(result.current?.phase).toBe('revealing')
      expect(result.current?.revealedChars).toBeGreaterThan(0)
      expect(result.current?.revealedChars).toBeLessThan('cosmos'.length)
      expect(result.current?.targetChars).toBe('cosmos'.length)
    } finally {
      vi.useRealTimers()
    }
  })

  it('11b. after catch-up settle, later delta re-arms reveal monotonically', () => {
    vi.useFakeTimers()
    const streamId = 'stream-grow'

    try {
      const { result, rerender } = renderHook(
        ({ target }) => useWorkshopRewriteTrace(target),
        {
          initialProps: {
            target: makeRewriteTarget({
              streamId,
              phase: 'streaming',
              candidate: 'ab',
              originalText: 'world',
            }),
          },
        },
      )

      act(() => {
        vi.advanceTimersByTime(45 * 20)
      })
      expect(result.current).toMatchObject({
        phase: 'settled',
        revealedChars: 2,
        targetChars: 2,
      })

      rerender({
        target: makeRewriteTarget({
          streamId,
          phase: 'streaming',
          candidate: 'abcdef',
          originalText: 'world',
        }),
      })

      act(() => {
        vi.advanceTimersByTime(45)
      })

      expect(result.current?.phase).toBe('revealing')
      expect(result.current?.revealedChars).toBeGreaterThanOrEqual(2)
      expect(result.current?.revealedChars).toBeLessThan(6)
      expect(result.current?.targetChars).toBe(6)
    } finally {
      vi.useRealTimers()
    }
  })

  it('11c. done/error/unmount clear the 45ms interval; reduced motion never starts it', () => {
    vi.useFakeTimers()

    try {
      const streamId = 'stream-clear'
      const { rerender, unmount } = renderHook(
        ({ target }) => useWorkshopRewriteTrace(target),
        {
          initialProps: {
            target: makeRewriteTarget({
              streamId,
              phase: 'streaming',
              candidate: 'cosmos',
              originalText: 'world',
            }),
          },
        },
      )
      expect(vi.getTimerCount()).toBeGreaterThan(0)

      rerender({
        target: makeRewriteTarget({
          streamId,
          phase: 'done',
          candidate: 'cosmos',
          originalText: 'world',
          terminalStatus: 'complete',
        }),
      })
      expect(vi.getTimerCount()).toBe(0)

      rerender({
        target: makeRewriteTarget({
          streamId: 'stream-err',
          phase: 'streaming',
          candidate: 'x',
          originalText: 'world',
        }),
      })
      expect(vi.getTimerCount()).toBeGreaterThan(0)

      rerender({
        target: makeRewriteTarget({
          streamId: 'stream-err',
          phase: 'error',
          candidate: 'x',
          originalText: 'world',
          terminalStatus: 'error',
          error: 'boom',
        }),
      })
      expect(vi.getTimerCount()).toBe(0)

      rerender({
        target: makeRewriteTarget({
          streamId: 'stream-unmount',
          phase: 'streaming',
          candidate: 'y',
          originalText: 'world',
        }),
      })
      expect(vi.getTimerCount()).toBeGreaterThan(0)
      unmount()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }

    const matchMedia = vi.fn((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    vi.stubGlobal('matchMedia', matchMedia)
    vi.useFakeTimers()
    try {
      const before = vi.getTimerCount()
      const { result } = renderHook(() =>
        useWorkshopRewriteTrace(
          makeRewriteTarget({
            streamId: 'stream-reduced',
            phase: 'streaming',
            candidate: 'cosmos',
            originalText: 'world',
          }),
        ),
      )
      expect(vi.getTimerCount()).toBe(before)
      expect(result.current).toMatchObject({
        phase: 'settled',
        revealedChars: 'cosmos'.length,
        targetChars: 'cosmos'.length,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('11d. candidate growth on the same stream does not restart the reveal interval', () => {
    vi.useFakeTimers()
    const setIntervalSpy = vi.spyOn(window, 'setInterval')
    const clearIntervalSpy = vi.spyOn(window, 'clearInterval')
    const streamId = 'stream-stable-timer'

    try {
      const { rerender } = renderHook(
        ({ target }) => useWorkshopRewriteTrace(target),
        {
          initialProps: {
            target: makeRewriteTarget({
              streamId,
              phase: 'streaming',
              candidate: '',
              originalText: 'world',
            }),
          },
        },
      )

      expect(setIntervalSpy.mock.calls.filter(([, ms]) => ms === 45)).toHaveLength(1)

      rerender({
        target: makeRewriteTarget({
          streamId,
          phase: 'streaming',
          candidate: 'co',
          originalText: 'world',
        }),
      })
      rerender({
        target: makeRewriteTarget({
          streamId,
          phase: 'streaming',
          candidate: 'cosmos',
          originalText: 'world',
        }),
      })

      expect(setIntervalSpy.mock.calls.filter(([, ms]) => ms === 45)).toHaveLength(1)
      expect(clearIntervalSpy).not.toHaveBeenCalled()
    } finally {
      setIntervalSpy.mockRestore()
      clearIntervalSpy.mockRestore()
      vi.useRealTimers()
    }
  })

})

describe('SectionPanel rewrite slot renderer', () => {
  it('1. markdown streaming slot renders one rx-host cover/reveal; streamRegion highlight is gone', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
    })

    const host = await waitFor(() => {
      const el = container.querySelector('.aw-cm-host')
      expect(el).not.toBeNull()
      return el as HTMLElement
    })
    const rx = await waitForRewriteHost(host)
    expect(host.querySelectorAll('.rx-host')).toHaveLength(1)
    expect(rx.querySelector('.rx-bar, .rx-ghost, .rx-trace')).not.toBeNull()
    expect(container.querySelector('.aw-cm-stream-region')).toBeNull()

    const toolbar = await waitForToolbar(container)
    expect(toolbar).toHaveAttribute('aria-label', 'AI 润色')
    expect(within(toolbar).getByText(/显影中/)).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '停止生成' })).toBeInTheDocument()
  })

  it('2. done phase settles candidate text and exposes 接受/还原/重试/看原文', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
      getDriver().done('complete')
    })

    const toolbar = await waitForToolbar(container)
    expect(within(toolbar).getByRole('button', { name: '接受修改' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '放弃并还原' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '重试生成' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '看原文' })).toBeInTheDocument()

    await waitFor(() => {
      const host = container.querySelector('.rx-host')
      expect(host?.textContent).toContain('cosmos')
    })
  })

  it('3. 看原文 shows original; 看改文 restores candidate; verdict controls stay', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
      getDriver().done('complete')
    })

    const toolbar = await waitForToolbar(container)
    fireEvent.click(within(toolbar).getByRole('button', { name: '看原文' }))

    await waitFor(() => {
      expect(container.querySelector('.rx-host')?.textContent).toContain('world')
      expect(container.querySelector('.rx-host')?.textContent).not.toContain('cosmos')
    })
    expect(within(toolbar).getByRole('button', { name: '接受修改' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '放弃并还原' })).toBeInTheDocument()

    fireEvent.click(within(toolbar).getByRole('button', { name: '看改文' }))
    await waitFor(() => {
      expect(container.querySelector('.rx-host')?.textContent).toContain('cosmos')
    })
  })

  it('4. roles structured target sits in nested content editor, never between meta inputs', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'roles',
      value: ROLES_RAW,
      issues: [rolesIssue],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(rolesIssue)
      getDriver().delta('洞察力')
    })

    await waitFor(() => {
      expect(container.querySelector('.aw-roles-form')).not.toBeNull()
      expect(container.querySelector('.aw-role-form-content .aw-cm-host .rx-host')).not.toBeNull()
    })

    const content = container.querySelector('.aw-role-form-content') as HTMLElement
    expect(content.querySelector('.rx-host')).not.toBeNull()
    expect(content.querySelector('.rx-toolbar')).not.toBeNull()

    // Never between role name/tier or meta list controls.
    expect(container.querySelector('.aw-role-form-head .rx-host')).toBeNull()
    expect(container.querySelector('.aw-role-form-head .rx-toolbar')).toBeNull()
    expect(container.querySelector('.aw-role-meta-list .rx-host')).toBeNull()
    expect(container.querySelector('.aw-rewrite-fallback')).toBeNull()
  })

  it('4-bookRules. bookRules slot sits beside Markdown body content, not KV controls', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'bookRules',
      value: BOOK_RULES_RAW,
      issues: [rulesIssue],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(rulesIssue)
      getDriver().delta('关键句必须绝对硬。')
    })

    await waitFor(() => {
      expect(container.querySelector('.aw-bookrules-form-body .aw-cm-host .rx-host')).not.toBeNull()
    })
    expect(container.querySelector('.aw-bookrules-form-kv .rx-host')).toBeNull()
    expect(container.querySelector('.aw-bookrules-form-kv .rx-toolbar')).toBeNull()
    expect(container.querySelector('.aw-rewrite-fallback')).toBeNull()
  })

  it('4b. parsed volumeMap places one slot after .aw-volume-block; no ReactMarkdown inject; null → fallback', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'volumeMap',
      value: VOLUME_RAW,
      issues: [volumeIssue],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(volumeIssue)
      getDriver().delta('驶离港口。')
    })

    await waitFor(() => {
      expect(container.querySelector('.aw-volume-map')).not.toBeNull()
      expect(container.querySelectorAll('.aw-rewrite-slot')).toHaveLength(1)
    })

    const slot = container.querySelector('.aw-rewrite-slot') as HTMLElement
    const group = slot.closest('.aw-volume-block-group')
    expect(group).not.toBeNull()
    expect(group?.querySelector('.aw-volume-block')).not.toBeNull()
    // Slot is a sibling after the block, not nested under ReactMarkdown.
    const block = group!.querySelector('.aw-volume-block') as HTMLElement
    expect(block.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(block.querySelector('.aw-rewrite-slot')).toBeNull()
    expect(block.querySelector('.rx-host')).toBeNull()
    expect(slot.querySelector('.rx-host')).not.toBeNull()
    expect(slot.querySelector('.rx-toolbar')).not.toBeNull()

    // Null location (unresolved range) forces header fallback.
    cleanup()
    const unresolved: MarkerIssue = {
      ...volumeIssue,
      id: 'vol-null',
      evidence: '不存在的证据片段',
      anchor: { matchQuality: 'none' },
    }
    const { ui: ui2, getDriver: getDriver2 } = harnessWithDriver({
      field: 'volumeMap',
      value: VOLUME_RAW,
      issues: [unresolved],
    })
    const { container: c2 } = render(ui2)
    act(() => {
      getDriver2().start(unresolved)
      getDriver2().delta('fallback candidate')
    })
    await waitFor(() => {
      expect(c2.querySelector('.aw-rewrite-fallback')).not.toBeNull()
    })
    expect(c2.querySelector('.aw-rewrite-slot')).toBeNull()
    expect(c2.querySelector('.aw-rewrite-fallback')?.textContent).toContain('无法定位到原文段')
  })

  it('5. unresolved anchor uses header fallback only — no guessed surface', async () => {
    const unresolved: MarkerIssue = {
      ...storyIssue,
      anchor: { matchQuality: 'none' },
    }
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [unresolved],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(unresolved)
      getDriver().delta('mystery')
    })

    await waitFor(() => {
      expect(container.querySelector('.aw-rewrite-fallback')).not.toBeNull()
    })
    const fallback = container.querySelector('.aw-rewrite-fallback') as HTMLElement
    expect(fallback.textContent).toContain('无法定位到原文段')
    expect(fallback.querySelector('.rx-toolbar')).not.toBeNull()
    expect(fallback.textContent).toContain('mystery')

    // Fallback sits directly under the section header.
    const header = container.querySelector('.aw-section-header')
    expect(header).not.toBeNull()
    expect(
      header!.compareDocumentPosition(fallback) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    // No CM6 guessed surface.
    expect(container.querySelector('.aw-cm-host .rx-host')).toBeNull()
    expect(container.querySelectorAll('.aw-rewrite-fallback')).toHaveLength(1)
  })

  it('6. accept lands onContentAccepted(merged) and unmounts; 还原 restores and unmounts', async () => {
    const onAcceptRevision = vi.fn()
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
      onAcceptRevision,
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
      getDriver().done('complete')
    })

    const toolbar = await waitForToolbar(container)
    await act(async () => {
      fireEvent.click(within(toolbar).getByRole('button', { name: '接受修改' }))
    })

    await waitFor(() => {
      expect(onAcceptRevision).toHaveBeenCalledTimes(1)
    })
    const merged = onAcceptRevision.mock.calls[0]![1] as string
    expect(merged).toBe(
      STORY_TEXT.slice(0, STORY_FROM) + 'cosmos' + STORY_TEXT.slice(STORY_TO),
    )
    await waitFor(() => {
      expect(container.querySelector('.rx-host')).toBeNull()
      expect(container.querySelector('.rx-toolbar')).toBeNull()
    })

    // Restore path on a fresh stream.
    cleanup()
    const { ui: ui2, getDriver: getDriver2 } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container: c2 } = render(ui2)
    act(() => {
      getDriver2().start(storyIssue, 'stream-2')
      getDriver2().delta('cosmos', 'stream-2')
      getDriver2().done('complete', 'stream-2')
    })
    const toolbar2 = await waitForToolbar(c2)
    await act(async () => {
      fireEvent.click(within(toolbar2).getByRole('button', { name: '放弃并还原' }))
    })
    await waitFor(() => {
      expect(c2.querySelector('.rx-host')).toBeNull()
      expect(c2.querySelector('.rx-toolbar')).toBeNull()
    })
  })

  it('7. read-mode markdown + AI start force-enables annotation then hosts CM6 surface', async () => {
    render(
      harness({
        field: 'storyFrame',
        value: STORY_TEXT,
        issues: [storyIssue],
        annotationOff: true,
      }),
    )

    await waitFor(() => {
      expect(document.querySelector('.aw-section-content')).not.toBeNull()
    })
    expect(document.querySelector('.aw-cm-host')).toBeNull()

    // Rail card AI 改 calls landed ensure-inline + starts the stream.
    const aiBtn = await screen.findByRole('button', { name: 'AI 改' })
    await userEvent.click(aiBtn)

    await waitFor(() => {
      expect(document.querySelector('.aw-cm-host')).not.toBeNull()
    })
    await waitForRewriteHost(document.querySelector('.aw-cm-host') as HTMLElement)
    expect(document.querySelector('.aw-cm-host .rx-toolbar')).not.toBeNull()
  })

  it('8. GFM-table anchor mounts one block surface before first row; no inline pipe widgets', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'pendingHooks',
      value: TABLE_RAW,
      issues: [tableIssue],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(tableIssue)
      getDriver().delta('银钥')
    })

    const host = await waitFor(() => {
      const el = container.querySelector('.aw-cm-host')
      expect(el).not.toBeNull()
      return el as HTMLElement
    })
    await waitForRewriteHost(host)
    expect(host.querySelectorAll('.rx-host')).toHaveLength(1)
    expect(host.querySelector('.rx-toolbar')).not.toBeNull()

    // No rewrite cover injected inside pipe-delimited rows.
    const pipeRows = Array.from(host.querySelectorAll('.cm-line')).filter((line) =>
      (line.textContent ?? '').trimStart().startsWith('|'),
    )
    for (const row of pipeRows) {
      expect(row.querySelector('.rx-host')).toBeNull()
      expect(row.querySelector('.aw-cm-rewrite-cover')).toBeNull()
    }
  })

  it('9. aria-live announces phase transitions only; reduced motion settles without ticking reveal', async () => {
    const matchMedia = vi.fn((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
    vi.stubGlobal('matchMedia', matchMedia)

    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
    })

    await waitFor(() => {
      // Prefer the rewrite-owned live region — CM6 also mounts an empty
      // aria-live="polite" announcer that would otherwise win querySelector.
      const live = container.querySelector('.aw-sr-only[aria-live="polite"]')
      expect(live).not.toBeNull()
      expect(live?.textContent).toMatch(/改写/)
      // Candidate deltas must never become live-region text.
      expect(live?.textContent).not.toContain('cosmos')
    })

    // Reduced motion → settled cover (no covering/revealing tick required).
    await waitFor(() => {
      const host = container.querySelector('.rx-host')
      expect(host).not.toBeNull()
      // Settled shows candidate directly (trace view), not a covering bar ghost.
      expect(host?.textContent).toContain('cosmos')
    })

    act(() => {
      getDriver().done('complete')
    })

    await waitFor(() => {
      const live = container.querySelector('.aw-sr-only[aria-live="polite"]')
      expect(live?.textContent).toMatch(/完成|确认/)
      expect(live?.textContent).not.toContain('cosmos')
    })
  })

  it('10. accept projection throw is consumed at toolbar boundary; slot stays open', async () => {
    const sentinel = new Error('projection-sentinel')
    const onAcceptRevision = vi.fn(() => {
      throw sentinel
    })
    const unhandled: unknown[] = []
    const onUnhandled = (event: PromiseRejectionEvent) => {
      unhandled.push(event.reason)
      event.preventDefault()
    }
    window.addEventListener('unhandledrejection', onUnhandled)

    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [storyIssue],
      onAcceptRevision,
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(storyIssue)
      getDriver().delta('cosmos')
      getDriver().done('complete')
    })

    const toolbar = await waitForToolbar(container)
    const acceptBtn = within(toolbar).getByRole('button', { name: '接受修改' })

    await act(async () => {
      fireEvent.click(acceptBtn)
    })

    await waitFor(() => {
      expect(onAcceptRevision).toHaveBeenCalledTimes(1)
      expect(vi.mocked(console.warn)).toHaveBeenCalledWith(
        expect.stringMatching(/rewrite|accept|lifecycle|toolbar/i),
        expect.anything(),
      )
    })
    expect(unhandled).toEqual([])
    // Completed slot remains — no AI_REVISE_ACCEPT landed.
    expect(within(toolbar).getByRole('button', { name: '接受修改' })).toBeInTheDocument()
    expect(container.querySelector('.rx-host')).not.toBeNull()
    expect(container.querySelector('.rx-toolbar')).not.toBeNull()

    window.removeEventListener('unhandledrejection', onUnhandled)
  })

  it('12a. unresolved fallback error/aborted renders controls only — no rx-host duplicate', async () => {
    const unresolved: MarkerIssue = {
      ...storyIssue,
      anchor: { matchQuality: 'none' },
    }
    const { ui, getDriver } = harnessWithDriver({
      field: 'storyFrame',
      value: STORY_TEXT,
      issues: [unresolved],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(unresolved)
      getDriver().delta('mystery')
      getDriver().done('error', 'stream-1', 'boom')
    })

    await waitFor(() => {
      expect(container.querySelector('.aw-rewrite-fallback')).not.toBeNull()
    })
    const fallback = container.querySelector('.aw-rewrite-fallback') as HTMLElement
    const toolbars = fallback.querySelectorAll('.rx-toolbar')
    expect(toolbars).toHaveLength(1)
    expect(within(fallback).getByRole('button', { name: '重试生成' })).toBeInTheDocument()
    expect(within(fallback).getByRole('button', { name: '关闭' })).toBeInTheDocument()
    expect(fallback.querySelector('.rx-host')).toBeNull()
    expect(within(fallback).queryByRole('button', { name: '接受修改' })).toBeNull()
    expect(fallback.textContent).not.toContain('mystery')
    // Authoritative section content remains outside the rewrite surface.
    expect(container.textContent ?? '').toContain('Hello world of legends')
    expect(fallback.querySelector('.aw-rewrite-fallback-candidate')).toBeNull()
  })

  it('12b. parsed volume error/aborted renders controls only; original stays outside slot', async () => {
    const { ui, getDriver } = harnessWithDriver({
      field: 'volumeMap',
      value: VOLUME_RAW,
      issues: [volumeIssue],
    })
    const { container } = render(ui)

    act(() => {
      getDriver().start(volumeIssue)
      getDriver().delta('驶离港口。')
      getDriver().done('aborted')
    })

    await waitFor(() => {
      expect(container.querySelector('.aw-rewrite-slot')).not.toBeNull()
    })
    const slot = container.querySelector('.aw-rewrite-slot') as HTMLElement
    expect(slot.querySelectorAll('.rx-toolbar')).toHaveLength(1)
    expect(within(slot).getByRole('button', { name: '重试生成' })).toBeInTheDocument()
    expect(within(slot).getByRole('button', { name: '关闭' })).toBeInTheDocument()
    expect(slot.querySelector('.rx-host')).toBeNull()
    expect(within(slot).queryByRole('button', { name: '接受修改' })).toBeNull()
    expect(slot.textContent).not.toContain('驶离港口')
    // Authoritative original remains in the volume block outside the rewrite surface.
    const block = container.querySelector('.aw-volume-block') as HTMLElement
    expect(block?.textContent).toContain('离开港口')
    expect(block.querySelector('.rx-host')).toBeNull()
  })
})
