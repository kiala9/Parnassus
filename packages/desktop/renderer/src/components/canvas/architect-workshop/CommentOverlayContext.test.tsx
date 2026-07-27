// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect, useRef, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import {
  CommentOverlayProvider,
  useOptionalCommentOverlay,
  type CommentOverlayAnchor,
} from './CommentOverlayContext'
import { MarkerIssueCard } from './MarkerIssueCard'

function domRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect
}

function anchor(
  issueId: string,
  fragments: readonly DOMRect[],
  scrollLocallyIntoView = vi.fn(),
  onAction = vi.fn(),
): CommentOverlayAnchor {
  return {
    issueId,
    section: 'storyFrame',
    validityToken: `${issueId}:1`,
    renderCard: () => (
      <button
        type="button"
        tabIndex={-1}
        data-testid={`card-${issueId}`}
        onClick={onAction}
      >
        {issueId}
      </button>
    ),
    getFragments: () => fragments,
    getScrollOwner: () =>
      document.querySelector<HTMLElement>('[data-testid="scroll-owner"]'),
    scrollLocallyIntoView,
  }
}

function TriggerSurface({ anchors }: { anchors: readonly CommentOverlayAnchor[] }) {
  const overlay = useOptionalCommentOverlay()
  useEffect(() => {
    if (!overlay) return
    const cleanups = anchors.map((item) => overlay.registerAnchor(item))
    return () => {
      for (const dispose of cleanups) dispose()
    }
  }, [anchors, overlay])

  return (
    <>
      {anchors.map((item) => (
        <span key={item.issueId}>
          <button
            type="button"
            data-testid={`origin-${item.issueId}`}
            onPointerEnter={(event) =>
              overlay?.enterAnchor(item.issueId, event.clientY)
            }
            onPointerLeave={() => overlay?.leaveAnchor(item.issueId)}
          >
            origin {item.issueId}
          </button>
          <button
            type="button"
            data-testid={`rail-${item.issueId}`}
            onClick={() => overlay?.openFromRail(item.issueId)}
          >
            rail {item.issueId}
          </button>
        </span>
      ))}
    </>
  )
}

function Harness({
  anchors,
  railOpen = false,
  rewriteToolbarSide = null,
  scopeKey = '4:3',
}: {
  anchors: readonly CommentOverlayAnchor[]
  railOpen?: boolean
  rewriteToolbarSide?: 'above' | 'below' | null
  scopeKey?: string
}) {
  const deckRef = useRef<HTMLDivElement | null>(null)
  return (
    <div ref={deckRef} className="aw-deck">
      <CommentOverlayProvider
        activeSection="storyFrame"
        scopeKey={scopeKey}
        deckRef={deckRef}
      >
        <div className="aw-deck-viewport">
          <div className="aw-slide-grid">
            <div className="aw-section-canvas" data-testid="scroll-owner">
              <TriggerSurface anchors={anchors} />
              {rewriteToolbarSide ? (
                <div
                  className="aw-rx-toolbar-host aw-rx-toolbar-anchored"
                  data-anchored="true"
                  data-anchor-side={rewriteToolbarSide}
                />
              ) : null}
            </div>
            <aside
              className="aw-comment-rail"
              data-open={railOpen ? 'true' : 'false'}
            />
          </div>
        </div>
      </CommentOverlayProvider>
    </div>
  )
}

function panel(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.aw-floating-comment-panel')
}

function advance(milliseconds: number): void {
  act(() => {
    vi.advanceTimersByTime(milliseconds)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'requestAnimationFrame',
    (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(Date.now()), 16),
  )
  vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id))
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    media: '',
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function getTestRect(this: HTMLElement) {
      if (this.classList.contains('aw-deck')) return domRect(0, 0, 800, 600)
      if (this.classList.contains('aw-deck-viewport')) return domRect(0, 0, 800, 600)
      if (this.classList.contains('aw-section-canvas')) return domRect(20, 80, 620, 480)
      if (this.classList.contains('aw-comment-rail')) return domRect(480, 80, 160, 480)
      if (this.classList.contains('aw-floating-comment-panel')) {
        return domRect(0, 0, Number.parseFloat(this.style.width) || 365, 180)
      }
      return domRect(0, 0, 0, 0)
    },
  )
})

afterEach(() => {
  cleanup()
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('CommentOverlayProvider lifetime and replacement', () => {
  it('routes a one-click floating AI action through the portal hit target', () => {
    const onAIRevise = vi.fn()
    const issue: MarkerIssue = {
      id: 'A',
      dimension: '世界一致性',
      severity: 'warn',
      section: 'storyFrame',
      evidence: '旧规则',
      description: '规则边界不够清晰',
      suggestion: '补全规则边界',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 3 },
    }
    const target = anchor('A', [domRect(100, 120, 120, 20)])
    target.renderCard = () => (
      <MarkerIssueCard
        issue={issue}
        status="open"
        variant="floating"
        onAIRevise={onAIRevise}
      />
    )
    render(<Harness anchors={[target]} />)

    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })
    fireEvent.pointerEnter(panel()!)
    fireEvent.click(screen.getByRole('button', { name: 'AI 改' }))

    // Floating one-click AI fires with no prompt arg (prompt UI is not mounted).
    expect(onAIRevise).toHaveBeenCalledTimes(1)
    expect(onAIRevise).toHaveBeenCalledWith()
    expect(screen.queryByRole('button', { name: '开始改写' })).toBeNull()
  })

  it('keeps the panel while origin is hovered and arms lifetime only after leave', () => {
    const anchors = [anchor('A', [domRect(100, 120, 120, 20)])]
    render(<Harness anchors={anchors} />)

    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })
    expect(screen.getByTestId('card-A')).toBeInTheDocument()
    advance(3000 + 160)
    // Still hovered: must not auto-expire / suppress.
    expect(panel()).not.toBeNull()
    expect(panel()).toHaveAttribute('data-closing', 'false')

    fireEvent.pointerLeave(screen.getByTestId('origin-A'))
    advance(2999)
    expect(panel()).toHaveAttribute('data-closing', 'false')
    advance(1)
    expect(panel()).toHaveAttribute('data-closing', 'true')
    advance(160)
    expect(panel()).toBeNull()

    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })
    expect(screen.getByTestId('card-A')).toBeInTheDocument()
  })

  it('pauses only while the pointer is inside the panel and restarts a full lifetime on leave', () => {
    const anchors = [anchor('A', [domRect(100, 120, 120, 20)])]
    render(<Harness anchors={anchors} />)
    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })

    const visiblePanel = panel()
    expect(visiblePanel).not.toBeNull()
    fireEvent.pointerEnter(visiblePanel!)
    advance(5000)
    expect(panel()).not.toBeNull()
    fireEvent.pointerLeave(visiblePanel!)
    advance(2999)
    expect(panel()).toHaveAttribute('data-closing', 'false')
    advance(1)
    expect(panel()).toHaveAttribute('data-closing', 'true')
  })

  it('uses pure last-trigger-wins and stale exit work cannot close the replacement', () => {
    const anchors = [
      anchor('A', [domRect(100, 120, 120, 20)]),
      anchor('B', [domRect(260, 160, 120, 20)]),
    ]
    render(<Harness anchors={anchors} />)

    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })
    const generationA = panel()?.dataset.generation
    fireEvent.pointerLeave(screen.getByTestId('origin-A'))
    advance(3000)
    expect(panel()).toHaveAttribute('data-closing', 'true')

    fireEvent.pointerEnter(screen.getByTestId('origin-B'), { clientY: 170 })
    const generationB = panel()?.dataset.generation
    expect(generationB).not.toBe(generationA)
    expect(screen.queryByTestId('card-A')).not.toBeInTheDocument()
    expect(screen.getByTestId('card-B')).toBeInTheDocument()
    advance(160)
    expect(screen.getByTestId('card-B')).toBeInTheDocument()
    expect(document.querySelectorAll('.aw-floating-comment-panel')).toHaveLength(1)
  })

  it('lets an explicit Rail locate bypass hover suppression and anchors to the last visible fragment', () => {
    const locate = vi.fn()
    const anchors = [
      anchor(
        'A',
        [domRect(100, 120, 120, 20), domRect(180, 400, 120, 20)],
        locate,
      ),
    ]
    render(<Harness anchors={anchors} />)
    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })
    expect(panel()).not.toBeNull()
    fireEvent.pointerDown(document.body)
    expect(panel()).toBeNull()

    fireEvent.click(screen.getByTestId('rail-A'))
    advance(32)
    expect(locate).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('card-A')).toBeInTheDocument()
    expect(panel()).toHaveAttribute('data-placement', 'above')
    expect(panel()).toHaveStyle({ top: '212px' })
  })

  it('auto-closes a rail-opened panel after 3000 ms without origin hover', () => {
    const anchors = [anchor('A', [domRect(100, 120, 120, 20)])]
    render(<Harness anchors={anchors} />)

    fireEvent.click(screen.getByTestId('rail-A'))
    // Lifetime arms at beginTrigger; double-rAF mount consumes ~32ms of it.
    advance(32)
    expect(screen.getByTestId('card-A')).toBeInTheDocument()
    expect(panel()).toHaveAttribute('data-closing', 'false')
    advance(3000 + 160)
    expect(panel()).toBeNull()
  })

  it('adopts a rail panel on origin enter so leave can re-arm and expire', () => {
    const anchors = [anchor('A', [domRect(100, 120, 120, 20)])]
    render(<Harness anchors={anchors} />)

    fireEvent.click(screen.getByTestId('rail-A'))
    advance(32)
    expect(screen.getByTestId('card-A')).toBeInTheDocument()

    // Origin hover clears the rail timer and converts source to anchor.
    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })
    advance(3000 + 160)
    expect(panel()).not.toBeNull()
    expect(panel()).toHaveAttribute('data-closing', 'false')

    fireEvent.pointerLeave(screen.getByTestId('origin-A'))
    advance(3000 + 160)
    expect(panel()).toBeNull()
  })

  it('keeps the panel outside an open Rail and forwards wheel input to the section owner', () => {
    const anchors = [anchor('A', [domRect(430, 120, 40, 20)])]
    render(<Harness anchors={anchors} railOpen />)
    const owner = screen.getByTestId('scroll-owner')
    owner.scrollTop = 12

    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })
    const visiblePanel = panel()
    expect(visiblePanel).not.toBeNull()
    const left = Number.parseFloat(visiblePanel!.style.left)
    const width = Number.parseFloat(visiblePanel!.style.width)
    expect(left + width).toBeLessThanOrEqual(468)

    fireEvent.wheel(visiblePanel!, { deltaY: 48 })
    expect(owner.scrollTop).toBe(60)
    expect(visiblePanel!.scrollTop).toBe(0)
  })

  it('keeps the floating panel open when neither vertical side of the anchor can fit it', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function getConstrainedRect(this: HTMLElement) {
        if (this.classList.contains('aw-deck')) return domRect(0, 0, 800, 600)
        if (this.classList.contains('aw-deck-viewport')) return domRect(0, 0, 800, 600)
        if (this.classList.contains('aw-section-canvas')) return domRect(20, 250, 620, 100)
        if (this.classList.contains('aw-comment-rail')) return domRect(640, 0, 160, 600)
        if (this.classList.contains('aw-floating-comment-panel')) {
          return domRect(0, 0, Number.parseFloat(this.style.width) || 365, 400)
        }
        return domRect(0, 0, 0, 0)
      },
    )
    const anchors = [anchor('A', [domRect(100, 280, 120, 20)])]
    render(<Harness anchors={anchors} />)

    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 290 })

    expect(panel()).not.toBeNull()
    expect(panel()).toHaveAttribute('data-placement', 'floating')
    expect(panel()).toHaveStyle({ top: '188px' })
  })

  it.each([
    { toolbarSide: 'below' as const, panelSide: 'above', top: '92px' },
    { toolbarSide: 'above' as const, panelSide: 'below', top: '308px' },
  ])(
    'keeps the hover card on the side opposite an anchored $toolbarSide rewrite toolbar',
    ({ toolbarSide, panelSide, top }) => {
      const anchors = [anchor('A', [domRect(100, 280, 120, 20)])]
      render(
        <Harness
          anchors={anchors}
          rewriteToolbarSide={toolbarSide}
        />,
      )

      fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 290 })

      expect(panel()).toHaveAttribute('data-placement', panelSide)
      expect(panel()).toHaveStyle({ top })
    },
  )

  it('suppresses the hover card instead of clipping it into the remaining opposite-side space', () => {
    const anchors = [anchor('A', [domRect(100, 120, 120, 20)])]
    render(<Harness anchors={anchors} rewriteToolbarSide="below" />)

    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })

    expect(panel()).toBeNull()
  })

  it('reflows an open hover card when an anchored rewrite toolbar mounts', async () => {
    const anchors = [anchor('A', [domRect(100, 280, 120, 20)])]
    render(<Harness anchors={anchors} />)
    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 290 })
    expect(panel()).toHaveAttribute('data-placement', 'below')

    const toolbar = document.createElement('div')
    toolbar.className = 'aw-rx-toolbar-host aw-rx-toolbar-anchored'
    toolbar.dataset.anchored = 'true'
    toolbar.dataset.anchorSide = 'below'
    screen.getByTestId('scroll-owner').append(toolbar)
    await act(async () => {
      await Promise.resolve()
    })
    advance(16)

    expect(panel()).toHaveAttribute('data-placement', 'above')
    expect(panel()).toHaveStyle({ top: '92px' })
  })

  it('invalidates the transient panel when the draft revision scope changes', () => {
    const anchors = [anchor('A', [domRect(100, 120, 120, 20)])]
    const { rerender } = render(<Harness anchors={anchors} scopeKey="4:3" />)
    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })
    expect(panel()).not.toBeNull()

    rerender(<Harness anchors={anchors} scopeKey="4:4" />)
    expect(panel()).toBeNull()
  })

  it('keeps pointer actions clickable through the pointer-transparent portal layer', () => {
    const onAction = vi.fn()
    const anchors = [
      anchor('A', [domRect(100, 120, 120, 20)], vi.fn(), onAction),
    ]
    render(<Harness anchors={anchors} />)
    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })

    fireEvent.click(screen.getByTestId('card-A'))
    expect(onAction).toHaveBeenCalledTimes(1)
  })
})

describe('CommentOverlayProvider outside dismissal (§18)', () => {
  it('removes the portal on capture-phase document pointerdown outside the panel', () => {
    const anchors = [anchor('A', [domRect(100, 120, 120, 20)])]
    render(<Harness anchors={anchors} />)

    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })
    expect(panel()).not.toBeNull()

    fireEvent.pointerDown(document.body)
    expect(panel()).toBeNull()
  })

  it('does not dismiss when pointerdown lands inside the floating panel', () => {
    const anchors = [anchor('A', [domRect(100, 120, 120, 20)])]
    render(<Harness anchors={anchors} />)

    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })
    const visiblePanel = panel()
    expect(visiblePanel).not.toBeNull()

    fireEvent.pointerDown(visiblePanel!)
    expect(panel()).not.toBeNull()
    expect(screen.getByTestId('card-A')).toBeInTheDocument()
  })

  it('lets AI 改 / 手动改 / 忽略 run after pointerdown inside the panel', () => {
    const onAIRevise = vi.fn()
    const onManualEdit = vi.fn()
    const onDismiss = vi.fn()
    const issue: MarkerIssue = {
      id: 'A',
      dimension: '世界一致性',
      severity: 'warn',
      section: 'storyFrame',
      evidence: '旧规则',
      description: '规则边界不够清晰',
      suggestion: '补全规则边界',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 3 },
    }
    const target = anchor('A', [domRect(100, 120, 120, 20)])
    target.renderCard = () => (
      <MarkerIssueCard
        issue={issue}
        status="open"
        variant="floating"
        onAIRevise={onAIRevise}
        onManualEdit={onManualEdit}
        onDismiss={onDismiss}
      />
    )
    render(<Harness anchors={[target]} />)

    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })
    const visiblePanel = panel()
    expect(visiblePanel).not.toBeNull()

    fireEvent.pointerDown(visiblePanel!)
    fireEvent.click(screen.getByRole('button', { name: 'AI 改' }))
    fireEvent.click(screen.getByRole('button', { name: '手动改' }))
    fireEvent.click(screen.getByRole('button', { name: '忽略' }))

    expect(onAIRevise).toHaveBeenCalledTimes(1)
    expect(onManualEdit).toHaveBeenCalledTimes(1)
    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(panel()).not.toBeNull()
  })

  it('suppresses same-origin reopen after outside dismiss until leave/re-enter', () => {
    const anchors = [anchor('A', [domRect(100, 120, 120, 20)])]
    render(<Harness anchors={anchors} />)

    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })
    expect(panel()).not.toBeNull()

    fireEvent.pointerDown(document.body)
    expect(panel()).toBeNull()

    // Same physical hover (no leave) must not reopen.
    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })
    expect(panel()).toBeNull()

    fireEvent.pointerLeave(screen.getByTestId('origin-A'))
    fireEvent.pointerEnter(screen.getByTestId('origin-A'), { clientY: 130 })
    expect(screen.getByTestId('card-A')).toBeInTheDocument()
  })
})
