// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { createRef } from 'react'
import type { ReactNode } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuditPreviewIsland } from './AuditPreviewIsland'

afterEach(() => {
  cleanup()
})

function rect(partial: Partial<DOMRect> = {}): DOMRect {
  return {
    x: 100, y: 40, width: 80, height: 24,
    top: 40, right: 180, bottom: 64, left: 100,
    toJSON: () => ({}),
    ...partial,
  } as DOMRect
}

function renderIsland(props: {
  onRequestClose?: () => void
  onPin?: () => void
  onKeepOpen?: () => void
  onScheduleClose?: () => void
  children?: ReactNode
  anchorRect?: DOMRect
} = {}) {
  const shellRef = createRef<HTMLDivElement>()
  const view = render(
    <AuditPreviewIsland
      anchorRect={props.anchorRect ?? rect()}
      shellRef={shellRef}
      onRequestClose={props.onRequestClose ?? vi.fn()}
      onPin={props.onPin ?? vi.fn()}
      onKeepOpen={props.onKeepOpen ?? vi.fn()}
      onScheduleClose={props.onScheduleClose ?? vi.fn()}
    >
      {props.children ?? <div className="aw-audit-panel"><div className="aw-audit-body">body</div></div>}
    </AuditPreviewIsland>,
  )
  return { ...view, shellRef }
}

describe('AuditPreviewIsland unit', () => {
  it('portals to document.body with frozen fixed geometry (case 1 unit)', () => {
    const anchor = rect({ right: 200, bottom: 80, top: 50, left: 120 })
    const { container } = renderIsland({ anchorRect: anchor })
    const island = document.getElementById('aw-audit-preview')!
    expect(island).toBeTruthy()
    expect(island.parentElement).toBe(document.body)
    expect(container.contains(island)).toBe(false)
    expect(island).toHaveStyle({ position: 'fixed' })
    const left = island.style.left
    const top = island.style.top
    // Force a re-render without changing the anchor identity — geometry must hold.
    fireEvent.pointerEnter(island)
    expect(island.style.left).toBe(left)
    expect(island.style.top).toBe(top)
  })

  it('blur related-target inside shell does not schedule close; outside does (case 3 unit)', () => {
    const onScheduleClose = vi.fn()
    const { shellRef } = renderIsland({ onScheduleClose })
    const island = shellRef.current!
    const inner = document.createElement('button')
    island.appendChild(inner)
    fireEvent.blur(island, { relatedTarget: inner })
    expect(onScheduleClose).not.toHaveBeenCalled()
    fireEvent.blur(island, { relatedTarget: document.body })
    expect(onScheduleClose).toHaveBeenCalledTimes(1)
  })

  it('Escape preventDefault + stopPropagation and requests close (case 4 unit)', () => {
    const onRequestClose = vi.fn()
    renderIsland({ onRequestClose })
    const island = document.getElementById('aw-audit-preview')!
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    const stopSpy = vi.spyOn(event, 'stopPropagation')
    island.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(stopSpy).toHaveBeenCalled()
    expect(onRequestClose).toHaveBeenCalledTimes(1)
  })

  it('wheel capture stops propagation without preventDefault (case 5 unit)', () => {
    renderIsland()
    const island = document.getElementById('aw-audit-preview')!
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true })
    const stopSpy = vi.spyOn(event, 'stopPropagation')
    island.dispatchEvent(event)
    expect(stopSpy).toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it('dialog is non-modal with fixed id (case 10 unit)', () => {
    renderIsland()
    const island = screen.getByRole('dialog', { name: '架构评审预览' })
    expect(island).toHaveAttribute('id', 'aw-audit-preview')
    expect(island.getAttribute('aria-modal')).toBeNull()
  })

  it('pin button invokes onPin', () => {
    const onPin = vi.fn()
    renderIsland({ onPin })
    fireEvent.click(screen.getByRole('button', { name: /固定到侧栏/ }))
    expect(onPin).toHaveBeenCalledTimes(1)
  })

  it('keeps geometry when parent re-renders with the same anchorRect (freeze)', () => {
    const shellRef = createRef<HTMLDivElement>()
    const anchor = rect({ right: 220, bottom: 90, top: 60, left: 140 })
    function Host({ tick }: { tick: number }) {
      return (
        <AuditPreviewIsland
          anchorRect={anchor}
          shellRef={shellRef}
          onRequestClose={vi.fn()}
          onPin={vi.fn()}
          onKeepOpen={vi.fn()}
          onScheduleClose={vi.fn()}
        >
          <span data-tick={tick}>x</span>
        </AuditPreviewIsland>
      )
    }
    const { rerender } = render(<Host tick={0} />)
    const island = document.getElementById('aw-audit-preview')!
    const snapshot = { left: island.style.left, top: island.style.top, width: island.style.width }
    // Mutate viewport so a recompute would change numbers if style were live.
    Object.defineProperty(window, 'innerWidth', { value: 200, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 200, configurable: true })
    rerender(<Host tick={1} />)
    expect(island.style.left).toBe(snapshot.left)
    expect(island.style.top).toBe(snapshot.top)
    expect(island.style.width).toBe(snapshot.width)
  })
})
