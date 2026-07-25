// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { stableContentHash } from '@muses/writing-formats'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import type { SectionRevisionChange } from '../../../../../shared/ipc-contract'
import { CommentOverlayProvider } from './CommentOverlayContext'
import type { SectionRewriteTarget } from './useSectionRewrite'
import { VolumeWorkshopEditor } from './VolumeWorkshopEditor'

const RAW = `---VOLUME---
id: V001
title: 潮起
---THEME---
名与遗忘。
---EMOTIONAL_ARC---
窒息 → 反抗。
---OBJECTIVE---
取得离港资格。
---KEY_RESULTS---
1. 获得剑名
2. 查清测潮碑异常
---BRIDGE_PROMISE---
下一卷进入远海。
---IRREVERSIBLE_EVENT---
主角之名被海眼记录。
---END_VOLUME---

---PACING_PRINCIPLES---
1. 前三章一个小高潮。
2. 卷中点改变谜团理解。
---END_VOLUME_MAP---`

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

describe('VolumeWorkshopEditor v4 reel parity', () => {
  it('uses the reel spine as read-mode identity and keeps narrative metadata in the body', () => {
    const { container } = render(
      <VolumeWorkshopEditor raw={RAW} onContentChange={vi.fn()} disabled />,
    )

    expect(screen.getByText('卷轨 ·')).toBeInTheDocument()
    expect(screen.getByText('ACTIVE')).toBeInTheDocument()
    const volumeCard = container.querySelector<HTMLElement>('[data-volume-id="V001"]')!
    expect(volumeCard).toHaveAttribute('data-volume-kind', 'volume')
    expect(volumeCard.querySelector('.aw-volume-selector-index')).toHaveTextContent('01')
    expect(volumeCard.querySelector('.aw-volume-selector-rule')).not.toBeNull()
    expect(volumeCard.querySelector('.aw-volume-selector-title')).toHaveTextContent('潮起')
    expect(volumeCard.querySelector('.aw-volume-selector-meta')).toHaveTextContent('V001')
    expect(volumeCard.querySelector('.aw-volume-selector-meter')).not.toBeNull()
    expect(volumeCard.querySelector('.aw-volume-panel-body')).not.toBeNull()
    expect(volumeCard.querySelector('.aw-volume-panel-head')).toBeNull()
    expect(volumeCard.querySelector('.aw-volume-subtitle')).toBeNull()
    expect(volumeCard.querySelector('.aw-volume-selector-title[data-semantic-field="title"]'))
      .toHaveTextContent('潮起')
    expect(volumeCard.querySelectorAll('[data-semantic-field="title"]')).toHaveLength(1)
    expect(volumeCard.querySelector('.aw-volume-panel-body [data-semantic-field="theme"]'))
      .toHaveTextContent('名与遗忘。')
    expect(volumeCard.querySelector('.aw-volume-panel-body [data-semantic-field="emotionalArc"]'))
      .toHaveTextContent('窒息 → 反抗。')
    expect(volumeCard.querySelectorAll('[data-semantic-field="emotionalArc"]')).toHaveLength(1)
    expect(
      Array.from(volumeCard.querySelectorAll('.aw-volume-block-group')).slice(0, 3)
        .map((block) => block.getAttribute('data-kind')),
    ).toEqual(['theme', 'emotionalArc', 'objective'])
    expect(volumeCard.querySelector('[data-semantic-field="objective"]')).toHaveTextContent('取得离港资格')
    expect(volumeCard.querySelectorAll('[data-semantic-list="keyResults"]')).toHaveLength(2)
    expect(volumeCard.querySelector('input, textarea')).toBeNull()
  })

  it('keeps the final principles card in the same roving reel without a fake volume id', () => {
    const { container } = render(
      <VolumeWorkshopEditor raw={RAW} onContentChange={vi.fn()} disabled />,
    )

    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(2)
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' })

    const principles = container.querySelector<HTMLElement>('[data-volume-kind="principles"]')!
    expect(principles).not.toHaveAttribute('data-volume-id')
    expect(principles).toHaveClass('is-active')
    expect(screen.getByRole('tabpanel', { name: /节奏原则/u })).toBeInTheDocument()
    expect(principles.querySelectorAll('.aw-volume-principle-list > li')).toHaveLength(2)
    expect(principles.querySelectorAll('[data-semantic-list="pacingPrinciples"]')).toHaveLength(2)
    expect(tabs[1]).toHaveAttribute('tabindex', '0')
  })

  it('shares the same inline panel hierarchy for edit mode with CRUD controls', () => {
    const { container } = render(
      <VolumeWorkshopEditor raw={RAW} onContentChange={vi.fn()} disabled={false} />,
    )

    const volumeCard = container.querySelector<HTMLElement>('[data-volume-id="V001"]')!
    expect(volumeCard.querySelector('.aw-volume-panel-head')).toBeNull()
    expect(volumeCard.querySelector('.aw-volume-subtitle')).toBeNull()
    expect(volumeCard.querySelector('.aw-volume-selector-title[data-semantic-field="title"]'))
      .toHaveTextContent('潮起')
    expect(volumeCard.querySelectorAll('[data-semantic-field="title"]')).toHaveLength(1)
    expect(volumeCard.querySelectorAll('[data-semantic-field="emotionalArc"]')).toHaveLength(1)
    expect(screen.queryByLabelText('V001 标题')).not.toBeInTheDocument()
    expect(screen.getByLabelText('V001 主题')).toHaveValue('名与遗忘。')
    expect(screen.getByLabelText('V001 情绪弧')).toHaveValue('窒息 → 反抗。')
    expect(screen.getByRole('button', { name: '上移 V001' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '删除 V001' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: /节奏原则/u }))
    expect(screen.getByLabelText('节奏原则 1')).toHaveValue('前三章一个小高潮。')
    const principlesPanel = container.querySelector('[data-volume-kind="principles"]')!
    expect(principlesPanel.querySelector('.aw-volume-principle-list')).not.toBeNull()
    expect(principlesPanel.querySelector('.aw-volume-principle-edit-list')).toBeNull()
    expect(principlesPanel.querySelector('.aw-volume-list-head')).toBeNull()
    expect(principlesPanel.querySelector('.aw-volume-principle-toolbar')).not.toBeNull()
    expect(principlesPanel.querySelectorAll('.aw-volume-principle-text')).toHaveLength(2)
    expect(principlesPanel.querySelectorAll('[data-semantic-list="pacingPrinciples"]')).toHaveLength(2)
    const addButton = screen.getByRole('button', { name: '添加卷' })
    expect(addButton).toBeEnabled()
    expect(container.querySelector('.aw-volume-reel-head .aw-volume-add')).toBe(addButton)
    expect(container.querySelector('.aw-volume-reel-controls')).toContainElement(addButton)
    expect(container.querySelector('.aw-volume-workshop > .aw-volume-add')).toBeNull()
  })

  it('uses content-sized multiline controls and preserves their text across view modes', () => {
    const onContentChange = vi.fn()
    const { container, rerender } = render(
      <VolumeWorkshopEditor raw={RAW} onContentChange={onContentChange} disabled={false} />,
    )

    const narrativeFields = [
      screen.getByLabelText('V001 主题'),
      screen.getByLabelText('V001 情绪弧'),
      screen.getByLabelText('V001 目标'),
      screen.getByLabelText('V001 关键结果 1'),
      screen.getByLabelText('V001 桥接承诺'),
      screen.getByLabelText('V001 不可逆事件'),
    ]
    for (const field of narrativeFields) {
      expect(field).toBeInstanceOf(HTMLTextAreaElement)
      expect(field).toHaveClass('aw-volume-autosize')
    }

    const keyResult = screen.getByLabelText('V001 关键结果 1')
    fireEvent.change(keyResult, { target: { value: '第一行\r\n第二行' } })
    expect(keyResult).toHaveValue('第一行 第二行')
    expect(onContentChange).toHaveBeenLastCalledWith(expect.stringContaining('1. 第一行 第二行'))

    const addKeyResult = container.querySelector<HTMLButtonElement>(
      '[data-volume-id="V001"] .aw-volume-list-add',
    )!
    fireEvent.click(addKeyResult)
    const newKeyResult = screen.getByLabelText('V001 新关键结果')
    fireEvent.change(newKeyResult, { target: { value: '新增第一行\n新增第二行' } })
    expect(newKeyResult).toHaveValue('新增第一行 新增第二行')
    fireEvent.click(screen.getByRole('button', { name: '确认添加' }))
    expect(onContentChange).toHaveBeenLastCalledWith(
      expect.stringContaining('3. 新增第一行 新增第二行'),
    )

    const emotionalArc = screen.getByLabelText('V001 情绪弧')
    const expandedArc = '这段内容跨越多行，并由文字自动撑起输入区域。\n切换模式后也保持完整。'
    fireEvent.change(emotionalArc, {
      target: { value: expandedArc },
    })

    expect(keyResult).toHaveAttribute('rows', '1')
    expect(onContentChange).toHaveBeenLastCalledWith(expect.stringContaining(expandedArc))
    const updatedRaw = onContentChange.mock.lastCall?.[0] as string

    rerender(<VolumeWorkshopEditor raw={updatedRaw} onContentChange={onContentChange} disabled />)
    const readOnlyArc = container.querySelector('[data-semantic-field="emotionalArc"]')
    expect(readOnlyArc).toHaveTextContent('这段内容跨越多行，并由文字自动撑起输入区域。')
    expect(readOnlyArc).toHaveTextContent('切换模式后也保持完整。')

    rerender(
      <VolumeWorkshopEditor raw={updatedRaw} onContentChange={onContentChange} disabled={false} />,
    )
    expect(screen.getByLabelText('V001 情绪弧')).toHaveValue(expandedArc)
  })

  it('recenters against the expanded card geometry instead of the collapsed spine', () => {
    let nextFrameId = 0
    const frames = new Map<number, FrameRequestCallback>()
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      const id = ++nextFrameId
      frames.set(id, callback)
      return id
    }))
    vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => {
      frames.delete(id)
    }))

    let observed: Element | null = null
    let resizeCallback: ResizeObserverCallback | null = null
    let observerInstance: ResizeObserver | null = null
    class TestResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback
        observerInstance = this as unknown as ResizeObserver
      }
      observe(target: Element) { observed = target }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', TestResizeObserver)

    const rect = (left: number, width: number): DOMRect => ({
      x: left,
      y: 0,
      left,
      right: left + width,
      top: 0,
      bottom: 100,
      width,
      height: 100,
      toJSON: () => ({}),
    })
    const flushFrames = () => {
      const pending = [...frames.values()]
      frames.clear()
      pending.forEach((callback) => callback(0))
    }

    const { container } = render(
      <VolumeWorkshopEditor raw={RAW} onContentChange={vi.fn()} disabled />,
    )
    const sequence = container.querySelector<HTMLElement>('.aw-volume-sequence')!
    const principles = container.querySelector<HTMLElement>('[data-volume-kind="principles"]')!
    Object.defineProperties(sequence, {
      scrollWidth: { configurable: true, value: 1000 },
      clientWidth: { configurable: true, value: 300 },
      scrollLeft: { configurable: true, value: 0, writable: true },
      getBoundingClientRect: { configurable: true, value: () => rect(0, 300) },
    })
    let activeRect = rect(400, 58)
    Object.defineProperty(principles, 'getBoundingClientRect', {
      configurable: true,
      value: () => activeRect,
    })

    fireEvent.click(screen.getByRole('tab', { name: /节奏原则/u }))
    expect(sequence.scrollLeft).toBe(0)
    expect(observed).toBe(principles)

    act(flushFrames)
    expect(sequence.scrollLeft).toBe(279)

    activeRect = rect(150, 344)
    act(() => {
      resizeCallback?.([], observerInstance!)
      flushFrames()
    })
    expect(sequence.scrollLeft).toBe(451)
  })

  it('drags the blank reel canvas horizontally without stealing card controls', () => {
    const { container } = render(
      <VolumeWorkshopEditor raw={RAW} onContentChange={vi.fn()} disabled />,
    )
    const sequence = container.querySelector<HTMLElement>('.aw-volume-sequence')!
    Object.defineProperties(sequence, {
      scrollLeft: { configurable: true, value: 120, writable: true },
      getBoundingClientRect: {
        configurable: true,
        value: () => ({
          x: 0,
          y: 0,
          left: 0,
          right: 600,
          top: 0,
          bottom: 300,
          width: 600,
          height: 300,
          toJSON: () => ({}),
        }),
      },
      setPointerCapture: { configurable: true, value: vi.fn() },
      hasPointerCapture: { configurable: true, value: vi.fn(() => true) },
      releasePointerCapture: { configurable: true, value: vi.fn() },
    })

    fireEvent.pointerDown(sequence, {
      button: 0,
      pointerId: 4,
      pointerType: 'mouse',
      clientX: 420,
      clientY: 140,
    })
    fireEvent.pointerMove(sequence, {
      pointerId: 4,
      pointerType: 'mouse',
      clientX: 360,
      clientY: 140,
    })
    expect(sequence.scrollLeft).toBe(180)
    expect(sequence).toHaveClass('is-dragging')

    fireEvent.pointerUp(sequence, {
      pointerId: 4,
      pointerType: 'mouse',
      clientX: 360,
      clientY: 140,
    })
    expect(sequence).not.toHaveClass('is-dragging')

    const tab = screen.getByRole('tab', { name: /潮起/u })
    fireEvent.pointerDown(tab, {
      button: 0,
      pointerId: 5,
      pointerType: 'mouse',
      clientX: 300,
      clientY: 140,
    })
    fireEvent.pointerMove(sequence, {
      pointerId: 5,
      pointerType: 'mouse',
      clientX: 240,
      clientY: 140,
    })
    expect(sequence.scrollLeft).toBe(180)
  })

  it('activates the principles card for a pacing semantic locate request', () => {
    const issue = {
      id: 'pacing-issue',
      dimension: '节奏',
      severity: 'warn',
      section: 'volumeMap',
      evidence: '前三章一个小高潮。',
      description: '节奏需要调整',
      suggestion: '重写节奏原则',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 1 },
      semanticTargetAvailable: true,
      semanticSourceHash: stableContentHash(RAW),
      semanticTarget: {
        section: 'volume_map',
        list: 'pacingPrinciples',
        index: 0,
      },
    } as MarkerIssue

    const { container } = render(
      <VolumeWorkshopEditor
        raw={RAW}
        onContentChange={vi.fn()}
        disabled
        markerIssues={[issue]}
        scrollRequest={{ issueId: issue.id, nonce: 1 }}
      />,
    )

    expect(container.querySelector('[data-volume-kind="principles"]')).toHaveClass('is-active')
    expect(
      container.querySelector('[data-semantic-list="pacingPrinciples"][data-semantic-index="0"]'),
    ).toHaveClass('is-semantic-target')
  })

  it('keeps 添加卷 inside the reel head in edit mode', () => {
    const { container } = render(
      <VolumeWorkshopEditor raw={RAW} onContentChange={vi.fn()} disabled={false} />,
    )
    const add = screen.getByRole('button', { name: '添加卷' })
    expect(container.querySelector('.aw-volume-reel-head')).toContainElement(add)
    expect(container.querySelector('.aw-volume-reel-controls')).toContainElement(add)
    expect(container.querySelectorAll('.aw-volume-add')).toHaveLength(1)
  })

  it('applies floating severity marks and clears controlled selection', () => {
    const deckRef = { current: null as HTMLDivElement | null }
    const issue = {
      id: 'obj-issue',
      dimension: '目标',
      severity: 'warn',
      section: 'volumeMap',
      evidence: '取得离港资格',
      description: '目标偏弱',
      suggestion: '收紧目标',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 1 },
      semanticTargetAvailable: true,
      semanticSourceHash: stableContentHash(RAW),
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        field: 'objective',
      },
    } as MarkerIssue

    const { container, rerender } = render(
      <div
        ref={(node) => {
          deckRef.current = node
        }}
        className="aw-deck"
      >
        <CommentOverlayProvider
          activeSection="volumeMap"
          scopeKey="volume-floating"
          deckRef={deckRef}
        >
          <div className="aw-deck-viewport">
            <div className="aw-section-canvas">
              <VolumeWorkshopEditor
                raw={RAW}
                onContentChange={vi.fn()}
                disabled
                markerIssues={[issue]}
                commentPresentation="floating"
                floatingSection="volumeMap"
                renderIssueCard={() => <div>floating-card</div>}
                selectedIssueId="obj-issue"
              />
            </div>
          </div>
        </CommentOverlayProvider>
      </div>,
    )

    const target = container.querySelector('[data-semantic-field="objective"]')
    expect(target).toHaveClass('aw-volume-mark')
    expect(target).toHaveClass('aw-volume-mark-warn')
    expect(target).toHaveClass('is-issue-selected')
    expect(target).toHaveAttribute('data-comment-issue-ids', 'obj-issue')

    rerender(
      <div
        ref={(node) => {
          deckRef.current = node
        }}
        className="aw-deck"
      >
        <CommentOverlayProvider
          activeSection="volumeMap"
          scopeKey="volume-floating"
          deckRef={deckRef}
        >
          <div className="aw-deck-viewport">
            <div className="aw-section-canvas">
              <VolumeWorkshopEditor
                raw={RAW}
                onContentChange={vi.fn()}
                disabled
                markerIssues={[issue]}
                commentPresentation="floating"
                floatingSection="volumeMap"
                renderIssueCard={() => <div>floating-card</div>}
                selectedIssueId={null}
              />
            </div>
          </div>
        </CommentOverlayProvider>
      </div>,
    )

    const cleared = container.querySelector('[data-semantic-field="objective"]')
    expect(cleared).toHaveClass('aw-volume-mark-warn')
    expect(cleared).not.toHaveClass('is-issue-selected')
    expect(cleared).not.toHaveClass('is-semantic-target')
  })

  it('delegated hover opens floating comment for a semantic volume target', () => {
    // Geometry reproduces the runtime root cause: panel-body (~80px) is too
    // short to host the floating card (~180px). Placement must use the larger
    // section-canvas bounds (CommentOverlay canvas-bounds patch); otherwise
    // measurePlacement fail-closes with "insufficient vertical space".
    vi.useFakeTimers()
    vi.stubGlobal(
      'requestAnimationFrame',
      (callback: FrameRequestCallback) =>
        window.setTimeout(() => callback(Date.now()), 16),
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id))
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function getTestRect(this: HTMLElement) {
        if (this.classList.contains('aw-deck')) return new DOMRect(0, 0, 800, 600)
        if (this.classList.contains('aw-deck-viewport')) return new DOMRect(0, 0, 800, 600)
        if (this.classList.contains('aw-section-canvas')) return new DOMRect(20, 80, 620, 480)
        if (this.classList.contains('aw-volume-panel-body')) return new DOMRect(40, 120, 360, 80)
        if (this.classList.contains('aw-floating-comment-panel')) {
          return new DOMRect(0, 0, Number.parseFloat(this.style.width) || 365, 180)
        }
        if (this.getAttribute('data-semantic-field') === 'objective') {
          return new DOMRect(50, 140, 200, 24)
        }
        return new DOMRect(0, 0, 0, 0)
      },
    )

    const deckRef = { current: null as HTMLDivElement | null }
    const issue = {
      id: 'obj-hover',
      dimension: '目标',
      severity: 'info',
      section: 'volumeMap',
      evidence: '取得离港资格',
      description: 'hover me',
      suggestion: 'ok',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 1 },
      semanticTargetAvailable: true,
      semanticSourceHash: stableContentHash(RAW),
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        field: 'objective',
      },
    } as MarkerIssue

    const { container } = render(
      <div
        ref={(node) => {
          deckRef.current = node
        }}
        className="aw-deck"
      >
        <CommentOverlayProvider
          activeSection="volumeMap"
          scopeKey="volume-hover"
          deckRef={deckRef}
        >
          <div className="aw-deck-viewport">
            <div className="aw-section-canvas">
              <VolumeWorkshopEditor
                raw={RAW}
                onContentChange={vi.fn()}
                disabled
                markerIssues={[issue]}
                commentPresentation="floating"
                floatingSection="volumeMap"
                renderIssueCard={() => <div>hover-card</div>}
                selectedIssueId={null}
              />
            </div>
          </div>
        </CommentOverlayProvider>
      </div>,
    )

    const target = container.querySelector<HTMLElement>('[data-semantic-field="objective"]')!
    Object.defineProperty(target, 'getClientRects', {
      configurable: true,
      value: () => [new DOMRect(50, 140, 200, 24)],
    })

    fireEvent.pointerMove(target, { clientX: 60, clientY: 150 })
    act(() => {
      vi.advanceTimersByTime(32)
    })

    expect(document.querySelector('.aw-floating-comment-panel')?.textContent).toContain('hover-card')
  })

  it('opens the same hovered target even when its section has little vertical space', () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'requestAnimationFrame',
      (callback: FrameRequestCallback) =>
        window.setTimeout(() => callback(Date.now()), 16),
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id))
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function getTestRect(this: HTMLElement) {
        if (this.classList.contains('aw-deck')) return new DOMRect(0, 0, 800, 600)
        if (this.classList.contains('aw-deck-viewport')) return new DOMRect(0, 0, 800, 600)
        if (this.classList.contains('aw-section-canvas')) {
          return new DOMRect(20, 80, 620, 100)
        }
        if (this.classList.contains('aw-volume-panel-body')) return new DOMRect(40, 120, 360, 80)
        if (this.classList.contains('aw-floating-comment-panel')) {
          return new DOMRect(0, 0, Number.parseFloat(this.style.width) || 365, 180)
        }
        if (this.getAttribute('data-semantic-field') === 'objective') {
          return new DOMRect(50, 140, 200, 24)
        }
        return new DOMRect(0, 0, 0, 0)
      },
    )

    const deckRef = { current: null as HTMLDivElement | null }
    const issue = {
      id: 'obj-hover-recover',
      dimension: '目标',
      severity: 'info',
      section: 'volumeMap',
      evidence: '取得离港资格',
      description: 'hover me',
      suggestion: 'ok',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 1 },
      semanticTargetAvailable: true,
      semanticSourceHash: stableContentHash(RAW),
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        field: 'objective',
      },
    } as MarkerIssue

    const { container } = render(
      <div
        ref={(node) => {
          deckRef.current = node
        }}
        className="aw-deck"
      >
        <CommentOverlayProvider
          activeSection="volumeMap"
          scopeKey="volume-hover-recover"
          deckRef={deckRef}
        >
          <div className="aw-deck-viewport">
            <div className="aw-section-canvas">
              <VolumeWorkshopEditor
                raw={RAW}
                onContentChange={vi.fn()}
                disabled
                markerIssues={[issue]}
                commentPresentation="floating"
                floatingSection="volumeMap"
                renderIssueCard={() => <div>recovered-hover-card</div>}
                selectedIssueId={null}
              />
            </div>
          </div>
        </CommentOverlayProvider>
      </div>,
    )

    const target = container.querySelector<HTMLElement>('[data-semantic-field="objective"]')!
    Object.defineProperty(target, 'getClientRects', {
      configurable: true,
      value: () => [new DOMRect(50, 140, 200, 24)],
    })

    fireEvent.pointerMove(target, { clientX: 60, clientY: 150 })
    act(() => {
      vi.advanceTimersByTime(32)
    })
    const floatingPanel = document.querySelector('.aw-floating-comment-panel')
    expect(floatingPanel).not.toBeNull()
    expect(floatingPanel).toHaveTextContent('recovered-hover-card')
  })

  it('Sequence A: stay open while hovered; leave empty then expire then re-enter', () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'requestAnimationFrame',
      (callback: FrameRequestCallback) =>
        window.setTimeout(() => callback(Date.now()), 16),
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id))
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function getTestRect(this: HTMLElement) {
        if (this.classList.contains('aw-deck')) return new DOMRect(0, 0, 800, 600)
        if (this.classList.contains('aw-deck-viewport')) return new DOMRect(0, 0, 800, 600)
        if (this.classList.contains('aw-section-canvas')) return new DOMRect(20, 80, 620, 480)
        if (this.classList.contains('aw-volume-panel-body')) return new DOMRect(40, 120, 360, 80)
        if (this.classList.contains('aw-floating-comment-panel')) {
          return new DOMRect(0, 0, Number.parseFloat(this.style.width) || 365, 180)
        }
        if (this.getAttribute('data-semantic-field') === 'objective') {
          return new DOMRect(50, 140, 200, 24)
        }
        return new DOMRect(0, 0, 0, 0)
      },
    )

    const deckRef = { current: null as HTMLDivElement | null }
    const issue = {
      id: 'obj-hover-a',
      dimension: '目标',
      severity: 'info',
      section: 'volumeMap',
      evidence: '取得离港资格',
      description: 'hover me',
      suggestion: 'ok',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 1 },
      semanticTargetAvailable: true,
      semanticSourceHash: stableContentHash(RAW),
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        field: 'objective',
      },
    } as MarkerIssue

    const { container } = render(
      <div
        ref={(node) => {
          deckRef.current = node
        }}
        className="aw-deck"
        data-testid="volume-hover-root"
      >
        <CommentOverlayProvider
          activeSection="volumeMap"
          scopeKey="volume-hover-a"
          deckRef={deckRef}
        >
          <div className="aw-deck-viewport">
            <div className="aw-section-canvas">
              <VolumeWorkshopEditor
                raw={RAW}
                onContentChange={vi.fn()}
                disabled
                markerIssues={[issue]}
                commentPresentation="floating"
                floatingSection="volumeMap"
                renderIssueCard={() => <div>hover-card-a</div>}
                selectedIssueId={null}
              />
            </div>
          </div>
        </CommentOverlayProvider>
      </div>,
    )

    const target = container.querySelector<HTMLElement>('[data-semantic-field="objective"]')!
    Object.defineProperty(target, 'getClientRects', {
      configurable: true,
      value: () => [new DOMRect(50, 140, 200, 24)],
    })
    const workshop = container.querySelector<HTMLElement>('.aw-volume-workshop')!

    fireEvent.pointerMove(target, { clientX: 60, clientY: 150 })
    act(() => {
      vi.advanceTimersByTime(32)
    })
    expect(document.querySelector('.aw-floating-comment-panel')?.textContent).toContain('hover-card-a')

    act(() => {
      vi.advanceTimersByTime(3000 + 160)
    })
    expect(document.querySelector('.aw-floating-comment-panel')).not.toBeNull()

    // Must hit Volume's delegated root so flushPointer can leaveAnchor.
    fireEvent.pointerMove(workshop, { clientX: 10, clientY: 10 })
    act(() => {
      vi.advanceTimersByTime(32)
    })
    act(() => {
      vi.advanceTimersByTime(3000 + 160)
    })
    expect(document.querySelector('.aw-floating-comment-panel')).toBeNull()

    fireEvent.pointerMove(target, { clientX: 60, clientY: 150 })
    act(() => {
      vi.advanceTimersByTime(32)
    })
    expect(document.querySelector('.aw-floating-comment-panel')?.textContent).toContain('hover-card-a')
  })

  it('Sequence B: panel enter/leave then origin leave expire then re-enter', () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'requestAnimationFrame',
      (callback: FrameRequestCallback) =>
        window.setTimeout(() => callback(Date.now()), 16),
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id))
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function getTestRect(this: HTMLElement) {
        if (this.classList.contains('aw-deck')) return new DOMRect(0, 0, 800, 600)
        if (this.classList.contains('aw-deck-viewport')) return new DOMRect(0, 0, 800, 600)
        if (this.classList.contains('aw-section-canvas')) return new DOMRect(20, 80, 620, 480)
        if (this.classList.contains('aw-volume-panel-body')) return new DOMRect(40, 120, 360, 80)
        if (this.classList.contains('aw-floating-comment-panel')) {
          return new DOMRect(0, 0, Number.parseFloat(this.style.width) || 365, 180)
        }
        if (this.getAttribute('data-semantic-field') === 'objective') {
          return new DOMRect(50, 140, 200, 24)
        }
        return new DOMRect(0, 0, 0, 0)
      },
    )

    const deckRef = { current: null as HTMLDivElement | null }
    const issue = {
      id: 'obj-hover-b',
      dimension: '目标',
      severity: 'info',
      section: 'volumeMap',
      evidence: '取得离港资格',
      description: 'hover me',
      suggestion: 'ok',
      anchor: { matchQuality: 'exact', charStart: 0, charEnd: 1 },
      semanticTargetAvailable: true,
      semanticSourceHash: stableContentHash(RAW),
      semanticTarget: {
        section: 'volume_map',
        volumeId: 'V001',
        field: 'objective',
      },
    } as MarkerIssue

    const { container } = render(
      <div
        ref={(node) => {
          deckRef.current = node
        }}
        className="aw-deck"
        data-testid="volume-hover-root-b"
      >
        <CommentOverlayProvider
          activeSection="volumeMap"
          scopeKey="volume-hover-b"
          deckRef={deckRef}
        >
          <div className="aw-deck-viewport">
            <div className="aw-section-canvas">
              <VolumeWorkshopEditor
                raw={RAW}
                onContentChange={vi.fn()}
                disabled
                markerIssues={[issue]}
                commentPresentation="floating"
                floatingSection="volumeMap"
                renderIssueCard={() => <div>hover-card-b</div>}
                selectedIssueId={null}
              />
            </div>
          </div>
        </CommentOverlayProvider>
      </div>,
    )

    const target = container.querySelector<HTMLElement>('[data-semantic-field="objective"]')!
    Object.defineProperty(target, 'getClientRects', {
      configurable: true,
      value: () => [new DOMRect(50, 140, 200, 24)],
    })
    const workshop = container.querySelector<HTMLElement>('.aw-volume-workshop')!

    fireEvent.pointerMove(target, { clientX: 60, clientY: 150 })
    act(() => {
      vi.advanceTimersByTime(32)
    })
    const firstPanel = document.querySelector('.aw-floating-comment-panel')
    expect(firstPanel).not.toBeNull()
    expect(firstPanel?.textContent).toContain('hover-card-b')

    fireEvent.pointerEnter(firstPanel!)
    fireEvent.pointerLeave(firstPanel!)
    act(() => {
      vi.advanceTimersByTime(32)
    })
    expect(document.querySelector('.aw-floating-comment-panel')).not.toBeNull()

    fireEvent.pointerMove(workshop, { clientX: 10, clientY: 10 })
    act(() => {
      vi.advanceTimersByTime(32)
    })
    act(() => {
      vi.advanceTimersByTime(3000 + 160)
    })
    expect(document.querySelector('.aw-floating-comment-panel')).toBeNull()

    fireEvent.pointerMove(target, { clientX: 60, clientY: 150 })
    act(() => {
      vi.advanceTimersByTime(32)
    })
    expect(document.querySelector('.aw-floating-comment-panel')?.textContent).toContain('hover-card-b')
  })
})

describe('VolumeWorkshopEditor rewrite body projection', () => {
  function makeRewriteTarget(overrides: {
    changes: SectionRevisionChange[]
    view?: 'old' | 'new'
    issueId?: string
  }): SectionRewriteTarget {
    return {
      slot: {
        issueId: overrides.issueId ?? 'vol-rewrite-1',
        sessionId: 'session-1',
        streamId: 'session-1',
        section: 'volumeMap',
        phase: 'done',
        terminalStatus: 'complete',
        changes: overrides.changes,
        view: overrides.view ?? 'new',
        charCount: overrides.changes.reduce((sum, change) => sum + change.newText.length, 0),
        candidate: overrides.changes.map((change) => change.newText).join(''),
        originalText: overrides.changes.map((change) => change.oldText).join(''),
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

  function makeIssue(
    id: string,
    evidence: string,
    semanticTarget: NonNullable<MarkerIssue['semanticTarget']>,
  ): MarkerIssue {
    const from = RAW.indexOf(evidence)
    return {
      id,
      dimension: '长线承载力',
      severity: 'warn',
      section: 'volumeMap',
      evidence,
      description: 'rewrite target',
      suggestion: 'rewrite',
      anchor: {
        matchQuality: 'exact',
        charStart: Math.max(0, from),
        charEnd: Math.max(evidence.length, from + evidence.length),
      },
      semanticTargetAvailable: true,
      semanticTarget,
      semanticSourceHash: stableContentHash(RAW),
    }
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

  it.each([
    {
      name: 'objective field',
      evidence: '取得离港资格。',
      candidate: '拿到离港令。',
      semanticTarget: {
        section: 'volume_map' as const,
        volumeId: 'V001',
        field: 'objective' as const,
      },
      selector: '[data-semantic-field="objective"]',
    },
    {
      name: 'keyResults[0]',
      evidence: '获得剑名',
      candidate: '拿到真正的剑名',
      semanticTarget: {
        section: 'volume_map' as const,
        volumeId: 'V001',
        list: 'keyResults' as const,
        index: 0,
      },
      selector: '[data-semantic-list="keyResults"][data-semantic-index="0"]',
    },
    {
      name: 'pacingPrinciples[0]',
      evidence: '前三章一个小高潮。',
      candidate: '开卷即抛悬念钩。',
      semanticTarget: {
        section: 'volume_map' as const,
        list: 'pacingPrinciples' as const,
        index: 0,
      },
      selector: '[data-semantic-list="pacingPrinciples"][data-semantic-index="0"]',
    },
  ])('projects $name candidate into semantic DOM with .rx-host', ({
    evidence,
    candidate,
    semanticTarget,
    selector,
  }) => {
    const issue = makeIssue('vol-rewrite-1', evidence, semanticTarget)
    const rewriteTarget = makeRewriteTarget({
      changes: [changeFor(evidence, candidate)],
    })

    const { container } = render(
      <VolumeWorkshopEditor
        raw={RAW}
        onContentChange={vi.fn()}
        disabled
        markerIssues={[issue]}
        rewriteTarget={rewriteTarget}
      />,
    )

    const node = container.querySelector(selector)
    expect(node).not.toBeNull()
    expect(node!.querySelector('.rx-host')).not.toBeNull()
    expect(node!.textContent ?? '').toContain(candidate)
    expect(node!.textContent ?? '').not.toContain(evidence)
  })

  it('view=old keeps baseline target text with .showing-old and hides candidate', () => {
    const evidence = '取得离港资格。'
    const candidate = '拿到离港令。'
    const issue = makeIssue('vol-rewrite-1', evidence, {
      section: 'volume_map',
      volumeId: 'V001',
      field: 'objective',
    })
    const rewriteTarget = makeRewriteTarget({
      changes: [changeFor(evidence, candidate)],
      view: 'old',
    })

    const { container } = render(
      <VolumeWorkshopEditor
        raw={RAW}
        onContentChange={vi.fn()}
        disabled
        markerIssues={[issue]}
        rewriteTarget={rewriteTarget}
      />,
    )

    const objective = container.querySelector('[data-semantic-field="objective"]')
    expect(objective).not.toBeNull()
    expect(objective!.querySelector('.rx-host')).not.toBeNull()
    expect(objective!.querySelector('.showing-old')).not.toBeNull()
    expect(objective!.textContent ?? '').toContain(evidence)
    expect(objective!.textContent ?? '').not.toContain(candidate)
  })

  it('fail-closes to baseline body when changes do not match raw', () => {
    const issue = makeIssue('vol-rewrite-1', '取得离港资格。', {
      section: 'volume_map',
      volumeId: 'V001',
      field: 'objective',
    })
    const rewriteTarget = makeRewriteTarget({
      changes: [{
        id: 'change-1',
        from: 0,
        to: 1,
        oldText: '错',
        newText: '拿到离港令。',
      }],
    })

    const { container } = render(
      <VolumeWorkshopEditor
        raw={RAW}
        onContentChange={vi.fn()}
        disabled
        markerIssues={[issue]}
        rewriteTarget={rewriteTarget}
      />,
    )

    const objective = container.querySelector('[data-semantic-field="objective"]')
    expect(objective!.querySelector('.rx-host')).toBeNull()
    expect(objective!.textContent ?? '').toContain('取得离港资格')
    expect(objective!.textContent ?? '').not.toContain('拿到离港令')
  })

  it('fail-closes to baseline + no rx-host when revised source is non-canonical', () => {
    const marker = '---END_VOLUME_MAP---'
    const from = RAW.lastIndexOf(marker)
    expect(from).toBeGreaterThanOrEqual(0)
    const issue = makeIssue('vol-rewrite-1', '取得离港资格。', {
      section: 'volume_map',
      volumeId: 'V001',
      field: 'objective',
    })
    const rewriteTarget = makeRewriteTarget({
      changes: [{
        id: 'change-1',
        from,
        to: from + marker.length,
        oldText: marker,
        newText: `${marker}\n\n`,
      }],
    })

    const { container } = render(
      <VolumeWorkshopEditor
        raw={RAW}
        onContentChange={vi.fn()}
        disabled
        markerIssues={[issue]}
        rewriteTarget={rewriteTarget}
      />,
    )

    const objective = container.querySelector('[data-semantic-field="objective"]')
    expect(objective!.querySelector('.rx-host')).toBeNull()
    expect(objective!.textContent ?? '').toContain('取得离港资格')
  })
})
