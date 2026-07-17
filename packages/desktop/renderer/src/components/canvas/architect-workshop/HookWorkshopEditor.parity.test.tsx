// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { act, cleanup, fireEvent, render } from '@testing-library/react'
import {
  serializeHookDocument,
  stableContentHash,
  type HookDocumentField,
} from '@muses/writing-formats'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type {
  MarkerIssue,
  SectionRevisionChange,
} from '../../../../../shared/ipc-contract'
import { CommentOverlayProvider } from './CommentOverlayContext'
import { HookWorkshopEditor } from './HookWorkshopEditor'
import type { SectionRewriteTarget } from './useSectionRewrite'

const RAW = serializeHookDocument([
  {
    id: 'H002',
    description: '门上的红点',
    type: 'mystery',
    status: 'planted',
    startChapter: 0,
    lastAdvancedChapter: 0,
    expectedPayoff: '查清红点来源',
    payoffTiming: 'mid-arc',
    coreHook: true,
    notes: '',
  },
  {
    id: 'H010',
    description: '师兄的真实身份',
    type: 'identity',
    status: 'progressing',
    startChapter: 1,
    lastAdvancedChapter: 3,
    expectedPayoff: '揭示父辈关系',
    payoffTiming: 'slow-burn',
    coreHook: false,
    notes: '观察中',
  },
])

function makeIssue(
  id: string,
  evidence: string,
  recordId: string,
  field: HookDocumentField,
  severity: MarkerIssue['severity'] = 'warn',
): MarkerIssue {
  const from = RAW.indexOf(evidence)
  expect(from).toBeGreaterThanOrEqual(0)
  return {
    id,
    dimension: '伏笔闭环',
    severity,
    section: 'pendingHooks',
    evidence,
    description: '需要调整',
    suggestion: '重写该字段',
    anchor: {
      matchQuality: 'exact',
      charStart: from,
      charEnd: from + evidence.length,
    },
    semanticTargetAvailable: true,
    semanticTarget: {
      section: 'pending_hooks',
      recordId,
      field,
    },
    semanticSourceHash: stableContentHash(RAW),
  } as MarkerIssue
}

function changeFor(evidence: string, newText: string): SectionRevisionChange {
  const from = RAW.indexOf(evidence)
  expect(from).toBeGreaterThanOrEqual(0)
  return {
    id: 'change-1',
    from,
    to: from + evidence.length,
    oldText: evidence,
    newText,
  }
}

function makeRewriteTarget(
  issueId: string,
  changes: readonly SectionRevisionChange[],
  view: 'old' | 'new' = 'new',
): SectionRewriteTarget {
  return {
    slot: {
      issueId,
      sessionId: `session-${issueId}`,
      streamId: `session-${issueId}`,
      section: 'pendingHooks',
      phase: 'done',
      terminalStatus: 'complete',
      changes,
      view,
      charCount: changes.reduce(
        (sum, change) => sum + Math.max(change.oldText.length, change.newText.length),
        0,
      ),
      candidate: changes.map((change) => change.newText).join(''),
      originalText: changes.map((change) => change.oldText).join(''),
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 1 },
      anchorResolved: true,
    },
    onToggleView: vi.fn(),
    onAccept: vi.fn(),
    onRestore: vi.fn(),
    onStop: vi.fn(),
    onRetry: vi.fn(),
  }
}

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  })
  if (!('ResizeObserver' in globalThis)) {
    ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
})

describe('HookWorkshopEditor semantic parity', () => {
  it('keeps one stable coreHook anchor per record, including false values', () => {
    const { container } = render(
      <HookWorkshopEditor raw={RAW} onContentChange={vi.fn()} disabled />,
    )

    const first = container.querySelector('[data-hook-id="H002"]')!
    const second = container.querySelector('[data-hook-id="H010"]')!
    expect(first.querySelectorAll('[data-semantic-field="coreHook"]')).toHaveLength(1)
    expect(second.querySelectorAll('[data-semantic-field="coreHook"]')).toHaveLength(1)
    expect(first.querySelector('[data-semantic-field="coreHook"]')).toHaveTextContent('CORE')
    expect(second.querySelector('[data-semantic-field="coreHook"]')).toHaveTextContent('NON-CORE')
    expect(first.querySelector('.aw-hook-chips')).not.toHaveAttribute('data-semantic-field')
  })

  it('projects a header candidate into the exact field without nesting an interactive cover', () => {
    const issue = makeIssue('hook-description', '门上的红点', 'H002', 'description')
    const candidate = '门上反复出现的红点'
    const { container } = render(
      <HookWorkshopEditor
        raw={RAW}
        onContentChange={vi.fn()}
        disabled
        markerIssues={[issue]}
        rewriteTarget={makeRewriteTarget(issue.id, [changeFor(issue.evidence, candidate)])}
      />,
    )

    const field = container.querySelector(
      '[data-hook-id="H002"] [data-semantic-field="description"]',
    )!
    expect(field.querySelector('.rx-host')).not.toBeNull()
    expect(field).toHaveTextContent(candidate)
    expect(field).not.toHaveTextContent(issue.evidence)
    expect(field.querySelector('[role="button"]')).toBeNull()
  })

  it('keeps the body rewrite cover interactive at the exact semantic host', () => {
    const issue = makeIssue('hook-payoff', '查清红点来源', 'H002', 'expectedPayoff')
    const candidate = '追到红点背后的旧案'
    const { container } = render(
      <HookWorkshopEditor
        raw={RAW}
        onContentChange={vi.fn()}
        disabled
        markerIssues={[issue]}
        rewriteTarget={makeRewriteTarget(issue.id, [changeFor(issue.evidence, candidate)])}
      />,
    )

    const field = container.querySelector(
      '[data-hook-id="H002"] [data-semantic-field="expectedPayoff"]',
    )!
    expect(field.querySelector('.rx-host')).not.toBeNull()
    expect(field).toHaveTextContent(candidate)
    expect(field.querySelector('[role="button"]')).not.toBeNull()
  })

  it.each([
    {
      name: 'number',
      field: 'startChapter' as const,
      oldChunk: '| planted | 0 | 0 |',
      newChunk: '| planted | 4 | 0 |',
      expected: '4',
    },
    {
      name: 'boolean',
      field: 'coreHook' as const,
      oldChunk: '| mid-arc | true |',
      newChunk: '| mid-arc | false |',
      expected: 'NON-CORE',
    },
    {
      name: 'enum',
      field: 'status' as const,
      oldChunk: 'planted',
      newChunk: 'near_payoff',
      expected: 'near_payoff',
    },
  ])('projects a $name candidate through the typed field value', ({
    field,
    oldChunk,
    newChunk,
    expected,
  }) => {
    const issue = makeIssue(`hook-${field}`, '门上的红点', 'H002', field)
    const { container } = render(
      <HookWorkshopEditor
        raw={RAW}
        onContentChange={vi.fn()}
        disabled
        markerIssues={[issue]}
        rewriteTarget={makeRewriteTarget(issue.id, [changeFor(oldChunk, newChunk)])}
      />,
    )

    const target = container.querySelector(
      `[data-hook-id="H002"] [data-semantic-field="${field}"]`,
    )!
    expect(target.querySelector('.rx-host')).not.toBeNull()
    expect(target).toHaveTextContent(expected)
  })

  it('view=old keeps the baseline field in a showing-old cover', () => {
    const issue = makeIssue('hook-old-view', '门上的红点', 'H002', 'description')
    const candidate = '门上反复出现的红点'
    const { container } = render(
      <HookWorkshopEditor
        raw={RAW}
        onContentChange={vi.fn()}
        disabled
        markerIssues={[issue]}
        rewriteTarget={makeRewriteTarget(
          issue.id,
          [changeFor(issue.evidence, candidate)],
          'old',
        )}
      />,
    )

    const field = container.querySelector(
      '[data-hook-id="H002"] [data-semantic-field="description"]',
    )!
    expect(field.querySelector('.rx-host .showing-old')).not.toBeNull()
    expect(field).toHaveTextContent(issue.evidence)
    expect(field).not.toHaveTextContent(candidate)
  })

  it.each([
    {
      name: 'a mismatched source hunk',
      changes: [{
        id: 'bad-range',
        from: 0,
        to: 1,
        oldText: '错',
        newText: '门上反复出现的红点',
      }] satisfies SectionRevisionChange[],
    },
    {
      name: 'a non-canonical revised document',
      changes: [{
        id: 'noncanonical',
        from: RAW.length,
        to: RAW.length,
        oldText: '',
        newText: '\n',
      }] satisfies SectionRevisionChange[],
    },
  ])('fail-closes to baseline with no cover for $name', ({ changes }) => {
    const issue = makeIssue('hook-fail-closed', '门上的红点', 'H002', 'description')
    const { container } = render(
      <HookWorkshopEditor
        raw={RAW}
        onContentChange={vi.fn()}
        disabled
        markerIssues={[issue]}
        rewriteTarget={makeRewriteTarget(issue.id, changes)}
      />,
    )

    const field = container.querySelector(
      '[data-hook-id="H002"] [data-semantic-field="description"]',
    )!
    expect(field.querySelector('.rx-host')).toBeNull()
    expect(field).toHaveTextContent('门上的红点')
  })

  it('applies highest floating severity and clears controlled selection', () => {
    const deckRef = { current: null as HTMLDivElement | null }
    const warn = makeIssue('hook-warn', '门上的红点', 'H002', 'description', 'warn')
    const block = makeIssue('hook-block', '门上的红点', 'H002', 'description', 'block')
    const renderTree = (selectedIssueId: string | null) => (
      <div
        ref={(node) => {
          deckRef.current = node
        }}
        className="aw-deck"
      >
        <CommentOverlayProvider
          activeSection="pendingHooks"
          scopeKey="hook-floating"
          deckRef={deckRef}
        >
          <div className="aw-deck-viewport">
            <div className="aw-section-canvas">
              <HookWorkshopEditor
                raw={RAW}
                onContentChange={vi.fn()}
                disabled
                markerIssues={[warn, block]}
                commentPresentation="floating"
                floatingSection="pendingHooks"
                renderIssueCard={(issue) => <div>{issue.id}</div>}
                selectedIssueId={selectedIssueId}
              />
            </div>
          </div>
        </CommentOverlayProvider>
      </div>
    )

    const { container, rerender } = render(renderTree(block.id))
    const target = container.querySelector(
      '[data-hook-id="H002"] [data-semantic-field="description"]',
    )!
    expect(target).toHaveClass('aw-hook-mark', 'aw-hook-mark-block', 'is-issue-selected')
    expect(target).toHaveAttribute('data-comment-issue-ids', 'hook-warn hook-block')

    rerender(renderTree(null))
    const cleared = container.querySelector(
      '[data-hook-id="H002"] [data-semantic-field="description"]',
    )!
    expect(cleared).toHaveClass('aw-hook-mark-block')
    expect(cleared).not.toHaveClass('is-issue-selected')
    expect(cleared).not.toHaveClass('is-semantic-target')
  })

  it('activates the owning record and centers only the local section canvas', () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'requestAnimationFrame',
      (callback: FrameRequestCallback) => window.setTimeout(() => callback(Date.now()), 16),
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id))
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    const issue = makeIssue(
      'hook-locate',
      '揭示父辈关系',
      'H010',
      'expectedPayoff',
    )

    const { container } = render(
      <div className="aw-section-canvas">
        <HookWorkshopEditor
          raw={RAW}
          onContentChange={vi.fn()}
          disabled
          markerIssues={[issue]}
          scrollRequest={{ issueId: issue.id, nonce: 1 }}
        />
      </div>,
    )
    const owner = container.querySelector<HTMLElement>('.aw-section-canvas')!
    const target = container.querySelector<HTMLElement>(
      '[data-hook-id="H010"] [data-semantic-field="expectedPayoff"]',
    )!
    Object.defineProperties(owner, {
      scrollHeight: { configurable: true, value: 1000 },
      clientHeight: { configurable: true, value: 200 },
      scrollTop: { configurable: true, value: 0, writable: true },
      getBoundingClientRect: {
        configurable: true,
        value: () => new DOMRect(0, 0, 500, 200),
      },
    })
    Object.defineProperties(target, {
      getClientRects: {
        configurable: true,
        value: () => [new DOMRect(20, 400, 240, 20)],
      },
      getBoundingClientRect: {
        configurable: true,
        value: () => new DOMRect(20, 400, 240, 20),
      },
    })

    act(() => {
      vi.advanceTimersByTime(32)
    })

    expect(container.querySelector('#aw-hook-detail-H010')).not.toHaveAttribute('hidden')
    expect(target).toHaveClass('is-semantic-target')
    expect(owner.scrollTop).toBeGreaterThan(0)
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('retries a continuing delegated hover after placement space becomes available', () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'requestAnimationFrame',
      (callback: FrameRequestCallback) => window.setTimeout(() => callback(Date.now()), 16),
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id))
    let hasVerticalSpace = false
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function getTestRect(this: HTMLElement) {
        if (this.classList.contains('aw-deck')) return new DOMRect(0, 0, 800, 600)
        if (this.classList.contains('aw-deck-viewport')) return new DOMRect(0, 0, 800, 600)
        if (this.classList.contains('aw-section-canvas')) {
          return new DOMRect(20, 80, 620, hasVerticalSpace ? 480 : 100)
        }
        if (this.classList.contains('aw-floating-comment-panel')) {
          return new DOMRect(0, 0, Number.parseFloat(this.style.width) || 365, 180)
        }
        if (this.getAttribute('data-semantic-field') === 'description') {
          return new DOMRect(50, 140, 200, 24)
        }
        return new DOMRect(0, 0, 0, 0)
      },
    )
    const deckRef = { current: null as HTMLDivElement | null }
    const issue = makeIssue('hook-hover-recover', '门上的红点', 'H002', 'description', 'info')

    const { container } = render(
      <div
        ref={(node) => {
          deckRef.current = node
        }}
        className="aw-deck"
      >
        <CommentOverlayProvider
          activeSection="pendingHooks"
          scopeKey="hook-hover-recover"
          deckRef={deckRef}
        >
          <div className="aw-deck-viewport">
            <div className="aw-section-canvas">
              <HookWorkshopEditor
                raw={RAW}
                onContentChange={vi.fn()}
                disabled
                markerIssues={[issue]}
                commentPresentation="floating"
                floatingSection="pendingHooks"
                renderIssueCard={() => <div>recovered-hook-card</div>}
                selectedIssueId={null}
              />
            </div>
          </div>
        </CommentOverlayProvider>
      </div>,
    )

    const target = container.querySelector<HTMLElement>(
      '[data-hook-id="H002"] [data-semantic-field="description"]',
    )!
    Object.defineProperty(target, 'getClientRects', {
      configurable: true,
      value: () => [new DOMRect(50, 140, 200, 24)],
    })

    fireEvent.pointerMove(target, { clientX: 60, clientY: 150 })
    act(() => {
      vi.advanceTimersByTime(32)
    })
    expect(document.querySelector('.aw-floating-comment-panel')).toBeNull()

    hasVerticalSpace = true
    fireEvent.pointerMove(target, { clientX: 61, clientY: 151 })
    act(() => {
      vi.advanceTimersByTime(32)
    })
    expect(document.querySelector('.aw-floating-comment-panel')).toHaveTextContent(
      'recovered-hook-card',
    )

    const root = container.querySelector<HTMLElement>('.aw-hooks-form')!
    fireEvent.pointerMove(root, { clientX: 10, clientY: 10 })
    act(() => {
      vi.advanceTimersByTime(32)
      vi.advanceTimersByTime(3000 + 160)
    })
    expect(document.querySelector('.aw-floating-comment-panel')).toBeNull()

    fireEvent.pointerMove(target, { clientX: 62, clientY: 152 })
    act(() => {
      vi.advanceTimersByTime(32)
    })
    expect(document.querySelector('.aw-floating-comment-panel')).toHaveTextContent(
      'recovered-hook-card',
    )
  })
})
