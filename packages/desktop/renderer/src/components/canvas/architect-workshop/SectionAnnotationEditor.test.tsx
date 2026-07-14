// @vitest-environment jsdom

import { EditorView } from '@codemirror/view'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MarkerIssue, SectionRevisionChange } from '../../../../../shared/ipc-contract'
import {
  SectionAnnotationEditor,
  WorkshopRewriteSurface,
} from './SectionAnnotationEditor'
import type { SectionRewriteTarget } from './useSectionRewrite'

vi.mock('../../right-sidebar/RedactionToolbar', () => ({
  RedactionToolbar: vi.fn(() => <div data-testid="shared-redaction-toolbar" />),
}))

const originalScrollIntoView = HTMLElement.prototype.scrollIntoView
const originalRangeGetClientRects = Range.prototype.getClientRects

beforeEach(() => {
  if (!('ResizeObserver' in globalThis)) {
    ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  }
  HTMLElement.prototype.scrollIntoView = vi.fn()
  if (typeof Range.prototype.getClientRects !== 'function') {
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value: () => [],
    })
  }
})

afterEach(() => {
  cleanup()
  HTMLElement.prototype.scrollIntoView = originalScrollIntoView
  if (originalRangeGetClientRects) {
    Range.prototype.getClientRects = originalRangeGetClientRects
  } else {
    delete (Range.prototype as { getClientRects?: unknown }).getClientRects
  }
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const BASE =
  'Alpha rule stays. Beta clause goes. Insert marker here. Omega remains.'

describe('SectionAnnotationEditor scroll containment', () => {
  it('locates an inline issue inside its section canvas without scrolling ancestors', async () => {
    const needle = 'Omega remains.'
    const from = BASE.indexOf(needle)
    const issue: MarkerIssue = {
      id: 'issue-inline-local-scroll',
      dimension: '核心冲突',
      severity: 'warn',
      section: 'storyFrame',
      evidence: needle,
      description: '定位到正文下方',
      suggestion: '保持局部滚动',
      anchor: {
        charStart: from,
        charEnd: from + needle.length,
        matchQuality: 'exact',
      },
    }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains('aw-cm-issue-card-slot')) {
        return {
          x: 0, y: 220, top: 220, left: 0, right: 300, bottom: 260,
          width: 300, height: 40, toJSON: () => ({}),
        }
      }
      return {
        x: 0, y: 0, top: 0, left: 0, right: 300, bottom: 20,
        width: 300, height: 20, toJSON: () => ({}),
      }
    })

    const { canvas } = renderInCanvas(
      <SectionAnnotationEditor
        value={BASE}
        editable={false}
        issues={[issue]}
        scrollRequest={{ issueId: issue.id, nonce: 1 }}
        renderIssueCard={() => <div>定位卡片</div>}
      />,
    )

    await waitFor(() => {
      expect(canvas.querySelector('.aw-cm-issue-card-slot')).not.toBeNull()
    })
    expect(HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled()
    expect(canvas.scrollTop).toBeGreaterThan(0)
  })
})

function change(
  id: string,
  from: number,
  to: number,
  oldText: string,
  newText: string,
): SectionRevisionChange {
  return { id, from, to, oldText, newText }
}

function makeTarget(
  changes: readonly SectionRevisionChange[],
  phase: SectionRewriteTarget['slot']['phase'] = 'done',
  sessionId = 'sess-d2r-1',
): SectionRewriteTarget {
  return {
    slot: {
      issueId: 'issue-1',
      sessionId,
      streamId: sessionId,
      section: 'storyFrame',
      phase,
      terminalStatus: phase === 'done' ? 'complete' : null,
      changes,
      view: 'new',
      charCount: changes.reduce(
        (sum, item) => sum + Math.max(item.oldText.length, item.newText.length),
        0,
      ),
      candidate: changes.map((item) => item.newText).join(''),
      originalText: changes.map((item) => item.oldText).join(''),
      anchor: {
        matchQuality: 'exact',
        line: 1,
        charStart: changes[0]?.from ?? 0,
        charEnd: changes[0]?.to ?? 0,
      },
      anchorResolved: true,
    },
    onToggleView: vi.fn(),
    onAccept: vi.fn(),
    onRestore: vi.fn(),
    onStop: vi.fn(),
    onRetry: vi.fn(),
  }
}

/** Canvas host with metrics ready before the editor mounts. */
function renderInCanvas(
  ui: ReactNode,
  options: { emitScrollOnWrite?: boolean } = {},
): {
  canvas: HTMLElement
  rerender: (next: ReactNode) => void
  setScrollTopSilently: (value: number) => void
} {
  const canvas = document.createElement('div')
  canvas.className = 'aw-section-canvas'
  canvas.dataset.testid = 'section-canvas'
  let scrollTopValue = 0
  Object.defineProperty(canvas, 'scrollTop', {
    configurable: true,
    get: () => scrollTopValue,
    set: (v: number) => {
      scrollTopValue = Number(v)
      if (options.emitScrollOnWrite) {
        canvas.dispatchEvent(new Event('scroll'))
      }
    },
  })
  Object.defineProperty(canvas, 'clientHeight', {
    configurable: true,
    get: () => 80,
  })
  Object.defineProperty(canvas, 'scrollHeight', {
    configurable: true,
    get: () => 4000,
  })
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    bottom: 80,
    right: 400,
    width: 400,
    height: 80,
    toJSON: () => ({}),
  })
  document.body.appendChild(canvas)
  const utils = render(ui, { container: canvas })
  return {
    canvas,
    rerender: (next: ReactNode) => {
      utils.rerender(next)
    },
    setScrollTopSilently: (value: number) => {
      scrollTopValue = value
    },
  }
}

describe('SectionAnnotationEditor D2R projection', () => {
  it('projects ordered insert/delete/replace covers with exactly one toolbar', async () => {
    const betaFrom = BASE.indexOf('Beta clause goes.')
    const betaTo = betaFrom + 'Beta clause goes.'.length
    const insertAt = BASE.indexOf('Insert marker here.')
    const omegaFrom = BASE.indexOf('Omega')
    const omegaTo = omegaFrom + 'Omega'.length

    // Baseline-localised display model (evolving scratch re-diffed once),
    // ordered by document position: replace, insert, delete.
    const target = makeTarget([
      change('change-1', betaFrom, betaTo, 'Beta clause goes.', 'Beta clause stays.'),
      change('change-2', insertAt, insertAt, '', 'NEW '),
      change('change-3', omegaFrom, omegaTo, 'Omega', ''),
    ])

    const { container } = render(
      <SectionAnnotationEditor
        value={BASE}
        editable={false}
        issues={[]}
        rewriteTarget={target}
        renderIssueCard={() => null}
      />,
    )

    await waitFor(() => {
      expect(container.querySelectorAll('.aw-cm-rewrite-cover')).toHaveLength(3)
    })
    expect(container.querySelectorAll('.aw-cm-rewrite-toolbar-slot')).toHaveLength(1)
    expect(container.querySelector('.aw-rewrite-fallback')).toBeNull()
    expect(container.querySelector('.aw-rewrite-fallback-candidate')).toBeNull()

    const coverIds = Array.from(
      container.querySelectorAll<HTMLElement>('.aw-cm-rewrite-cover'),
    ).map((el) => el.dataset.changeId)
    expect(coverIds.sort()).toEqual(['change-1', 'change-2', 'change-3'])
  })

  it('mounts no rewrite widgets when the session has no effective edits', async () => {
    const target = makeTarget([])
    const { container } = render(
      <SectionAnnotationEditor
        value={BASE}
        editable={false}
        issues={[]}
        rewriteTarget={target}
        renderIssueCard={() => null}
      />,
    )

    await waitFor(() => {
      expect(container.querySelector('.aw-cm-rewrite-cover')).toBeNull()
      expect(container.querySelector('.aw-cm-rewrite-toolbar-slot')).toBeNull()
    })
  })

  it('fails the whole projection closed when any source span no longer matches the baseline', async () => {
    const betaFrom = BASE.indexOf('Beta clause goes.')
    const target = makeTarget([
      change('insert-valid', betaFrom, betaFrom, '', 'NEW '),
      change(
        'replace-stale',
        betaFrom,
        betaFrom + 'Beta clause goes.'.length,
        'Different baseline text',
        'Beta clause stays.',
      ),
    ])

    const { container } = render(
      <SectionAnnotationEditor
        value={BASE}
        editable={false}
        issues={[]}
        rewriteTarget={target}
        renderIssueCard={() => null}
      />,
    )

    await waitFor(() => {
      expect(container.querySelector('.aw-cm-rewrite-cover')).toBeNull()
      expect(container.querySelector('.aw-cm-rewrite-toolbar-slot')).toBeNull()
    })
  })

  it('WorkshopRewriteSurface is toolbar-only — no fallback candidate / aggregate cover', () => {
    const target = makeTarget([
      change('change-1', 0, 5, 'Alpha', 'ALPHA'),
    ])
    const { container } = render(
      <WorkshopRewriteSurface target={target} />,
    )

    expect(container.querySelector('.aw-rewrite-fallback')).toBeNull()
    expect(container.querySelector('.aw-rewrite-fallback-candidate')).toBeNull()
    expect(container.querySelector('.rx-host')).toBeNull()
    expect(container.querySelector('[data-testid="shared-redaction-toolbar"]')).not.toBeNull()
  })

  it('lets a settled delete toggle from revised to original and back', async () => {
    const omegaFrom = BASE.indexOf('Omega')
    const target = makeTarget([
      change('delete-omega', omegaFrom, omegaFrom + 'Omega'.length, 'Omega', ''),
    ])
    const { container, rerender } = render(
      <SectionAnnotationEditor
        value={BASE}
        editable={false}
        issues={[]}
        rewriteTarget={target}
        renderIssueCard={() => null}
      />,
    )

    const strike = await waitFor(() => {
      const element = container.querySelector<HTMLElement>('.rx-strike')
      expect(element).not.toBeNull()
      return element!
    })
    expect(strike.getAttribute('role')).toBe('button')
    expect(strike.getAttribute('tabindex')).toBe('0')
    expect(strike.getAttribute('aria-label')).toBe('已删除内容，切换查看原文')
    strike.focus()
    expect(document.activeElement).toBe(strike)
    fireEvent.keyDown(strike, { key: 'Enter' })
    expect(target.onToggleView).toHaveBeenCalledTimes(1)

    const originalTarget: SectionRewriteTarget = {
      ...target,
      slot: { ...target.slot, view: 'old' },
    }
    rerender(
      <SectionAnnotationEditor
        value={BASE}
        editable={false}
        issues={[]}
        rewriteTarget={originalTarget}
        renderIssueCard={() => null}
      />,
    )

    const original = await waitFor(() => {
      const element = container.querySelector<HTMLElement>('.rx-trace.showing-old')
      expect(element).not.toBeNull()
      return element!
    })
    expect(original.getAttribute('role')).toBe('button')
    expect(original.getAttribute('tabindex')).toBe('0')
    expect(original.getAttribute('aria-label')).toBe('原文（点击切回改文）')
    fireEvent.keyDown(original, { key: 'Enter' })
    expect(target.onToggleView).toHaveBeenCalledTimes(2)
  })

  it('lets an insertion veil switch from original back to revised view', async () => {
    const insertAt = BASE.indexOf('Insert marker here.')
    const target = makeTarget([
      change('insert-new', insertAt, insertAt, '', 'NEW '),
    ])
    const originalTarget: SectionRewriteTarget = {
      ...target,
      slot: { ...target.slot, view: 'old' },
    }
    const { container } = render(
      <SectionAnnotationEditor
        value={BASE}
        editable={false}
        issues={[]}
        rewriteTarget={originalTarget}
        renderIssueCard={() => null}
      />,
    )

    const veil = await waitFor(() => {
      const element = container.querySelector<HTMLElement>('.rx-ins-veil')
      expect(element).not.toBeNull()
      return element!
    })
    expect(veil.getAttribute('role')).toBe('button')
    expect(veil.getAttribute('tabindex')).toBe('0')
    expect(veil.getAttribute('aria-label')).toBe('原文无此内容（点击切回改文）')
    fireEvent.keyDown(veil, { key: 'Enter' })
    expect(target.onToggleView).toHaveBeenCalledTimes(1)
  })
})

describe('SectionAnnotationEditor §4.5.10 one-shot camera focus', () => {
  const omegaFrom = BASE.indexOf('Omega')
  const omegaTo = omegaFrom + 'Omega'.length
  const omegaChange = () =>
    change('c-omega', omegaFrom, omegaTo, 'Omega', 'OMEGA')
  const insertAt = BASE.indexOf('Insert marker here.')
  const insertChange = () =>
    change('c-insert', insertAt, insertAt, '', 'NEW ')

  beforeEach(() => {
    // jsdom coords are flat; map doc pos → vertical offset so local scroll moves.
    vi.spyOn(EditorView.prototype, 'coordsAtPos').mockImplementation(function (
      this: EditorView,
      pos: number,
    ) {
      const y = pos * 4
      return { left: 0, right: 40, top: y, bottom: y + 14 }
    })
  })

  function editor(target: SectionRewriteTarget | undefined) {
    return (
      <SectionAnnotationEditor
        value={BASE}
        editable={false}
        issues={[]}
        {...(target ? { rewriteTarget: target } : {})}
        renderIssueCard={() => null}
      />
    )
  }

  it('centers the first baseline-valid change locally once per sessionId', async () => {
    const { canvas, rerender } = renderInCanvas(
      editor(makeTarget([omegaChange()], 'streaming', 'sess-a')),
    )

    await waitFor(() => {
      expect(canvas.querySelector('.aw-cm-rewrite-cover')).not.toBeNull()
    })
    expect(canvas.scrollTop).toBeGreaterThan(0)
    expect(HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled()
    const afterFirst = canvas.scrollTop

    // Document order: insert precedes omega. Extra ops same session must not refocus.
    rerender(
      editor(
        makeTarget(
          [insertChange(), omegaChange()],
          'streaming',
          'sess-a',
        ),
      ),
    )
    await waitFor(() => {
      expect(canvas.querySelectorAll('.aw-cm-rewrite-cover').length).toBe(2)
    })
    expect(canvas.scrollTop).toBe(afterFirst)
  })

  it('retry / new sessionId earns a fresh one-shot focus', async () => {
    const { canvas, rerender } = renderInCanvas(
      editor(makeTarget([omegaChange()], 'done', 'sess-old')),
    )
    await waitFor(() => expect(canvas.scrollTop).toBeGreaterThan(0))
    canvas.scrollTop = 0

    rerender(editor(makeTarget([omegaChange()], 'streaming', 'sess-retry')))
    await waitFor(() => expect(canvas.scrollTop).toBeGreaterThan(0))
  })

  it('consumes the focus opportunity while user-controlled and never delayed-replays', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { canvas, rerender } = renderInCanvas(
      editor(makeTarget([], 'streaming', 'sess-take')),
    )
    await waitFor(() => {
      expect(canvas.querySelector('.cm-content')).not.toBeNull()
    })

    fireEvent.wheel(canvas.querySelector('.cm-content')!)
    expect(canvas.scrollTop).toBe(0)

    rerender(editor(makeTarget([omegaChange()], 'streaming', 'sess-take')))
    await waitFor(() => {
      expect(canvas.querySelector('.aw-cm-rewrite-cover')).not.toBeNull()
    })
    expect(canvas.scrollTop).toBe(0)

    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(canvas.scrollTop).toBe(0)

    rerender(editor(makeTarget([omegaChange()], 'streaming', 'sess-later')))
    await waitFor(() => expect(canvas.scrollTop).toBeGreaterThan(0))
  })

  it('ignores modifier-only keydown for takeover', async () => {
    const { canvas, rerender } = renderInCanvas(
      editor(makeTarget([], 'streaming', 'sess-mod')),
    )
    await waitFor(() => {
      expect(canvas.querySelector('.cm-content')).not.toBeNull()
    })
    fireEvent.keyDown(canvas.querySelector('.cm-content')!, { key: 'Shift' })

    rerender(editor(makeTarget([omegaChange()], 'streaming', 'sess-mod')))
    await waitFor(() => expect(canvas.scrollTop).toBeGreaterThan(0))
  })

  it('treats pointerdown inside the canvas as user takeover', async () => {
    const { canvas, rerender } = renderInCanvas(
      editor(makeTarget([], 'streaming', 'sess-pointer')),
    )
    await waitFor(() => {
      expect(canvas.querySelector('.cm-content')).not.toBeNull()
    })
    fireEvent.pointerDown(canvas.querySelector('.cm-content')!)

    rerender(editor(makeTarget([omegaChange()], 'streaming', 'sess-pointer')))
    await waitFor(() => {
      expect(canvas.querySelector('.aw-cm-rewrite-cover')).not.toBeNull()
    })
    expect(canvas.scrollTop).toBe(0)
  })

  it('treats non-modifier keydown inside the canvas as user takeover', async () => {
    const { canvas, rerender } = renderInCanvas(
      editor(makeTarget([], 'streaming', 'sess-key')),
    )
    await waitFor(() => {
      expect(canvas.querySelector('.cm-content')).not.toBeNull()
    })
    fireEvent.keyDown(canvas.querySelector('.cm-content')!, { key: 'a' })

    rerender(editor(makeTarget([omegaChange()], 'streaming', 'sess-key')))
    await waitFor(() => {
      expect(canvas.querySelector('.aw-cm-rewrite-cover')).not.toBeNull()
    })
    expect(canvas.scrollTop).toBe(0)
  })

  it('does not treat programmatic focus scroll as user takeover', async () => {
    const { canvas, rerender, setScrollTopSilently } = renderInCanvas(
      editor(makeTarget([], 'streaming', 'sess-before-prog')),
      { emitScrollOnWrite: true },
    )
    await waitFor(() => {
      expect(canvas.querySelector('.cm-content')).not.toBeNull()
    })

    rerender(editor(makeTarget([omegaChange()], 'streaming', 'sess-prog')))
    await waitFor(() => expect(canvas.scrollTop).toBeGreaterThan(0))
    setScrollTopSilently(0)

    rerender(editor(makeTarget([omegaChange()], 'streaming', 'sess-prog-2')))
    await waitFor(() => expect(canvas.scrollTop).toBeGreaterThan(0))
  })
})
