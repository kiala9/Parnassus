// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import { WorkshopTopBar } from './WorkshopTopBar.js'
import { WorkshopProvider, useWorkshop } from './workshop-context.js'

// Helper that exposes the reducer dispatch so a test can mark a node
// dirty without having to render the whole Workshop tree.
function DirtyHarness({
  dirtyId,
  onClose,
}: {
  readonly dirtyId?: string
  readonly onClose?: () => void
}) {
  const { dispatch } = useWorkshop()
  return (
    <>
      <button
        type="button"
        data-testid="seed-dirty"
        onClick={() => {
          if (dirtyId) dispatch({ type: 'MARK_DIRTY', nodeId: dirtyId })
        }}
      >
        seed
      </button>
      <WorkshopTopBar
        bookTitle="Book"
        confirmDiscard={(window as unknown as { __confirmStub?: (msg: string) => boolean })
          .__confirmStub ?? (() => true)}
        {...(onClose ? { onClose } : {})}
      />
    </>
  )
}

afterEach(() => {
  cleanup()
  delete (window as unknown as { __confirmStub?: unknown }).__confirmStub
})

describe('WorkshopTopBar — dirty guard', () => {
  it('switches view immediately when there are no dirty nodes', () => {
    const { getByRole } = render(
      <WorkshopProvider>
        <DirtyHarness />
      </WorkshopProvider>,
    )
    const kanban = getByRole('tab', { name: 'Kanban' })
    expect(kanban.getAttribute('aria-selected')).toBe('false')
    fireEvent.click(kanban)
    expect(kanban.getAttribute('aria-selected')).toBe('true')
  })

  it('blocks view switch when dirty and the discard confirm returns false', () => {
    ;(window as unknown as { __confirmStub: (msg: string) => boolean }).__confirmStub =
      () => false
    const { getByRole, getByTestId } = render(
      <WorkshopProvider>
        <DirtyHarness dirtyId="ch-1" />
      </WorkshopProvider>,
    )
    fireEvent.click(getByTestId('seed-dirty'))
    const kanban = getByRole('tab', { name: 'Kanban' })
    fireEvent.click(kanban)
    expect(kanban.getAttribute('aria-selected')).toBe('false')
    const timeline = getByRole('tab', { name: 'Timeline' })
    expect(timeline.getAttribute('aria-selected')).toBe('true')
  })

  it('clears dirty set and proceeds when the discard confirm returns true', () => {
    ;(window as unknown as { __confirmStub: (msg: string) => boolean }).__confirmStub =
      () => true
    const { getByRole, getByTestId } = render(
      <WorkshopProvider>
        <DirtyHarness dirtyId="ch-1" />
      </WorkshopProvider>,
    )
    fireEvent.click(getByTestId('seed-dirty'))
    fireEvent.click(getByRole('tab', { name: 'Kanban' }))
    expect(getByRole('tab', { name: 'Kanban' }).getAttribute('aria-selected')).toBe('true')
  })

  it('blocks the 返回写作 close path when discard is declined', () => {
    ;(window as unknown as { __confirmStub: (msg: string) => boolean }).__confirmStub =
      () => false
    const onClose = vi.fn()
    const { getByLabelText, getByTestId } = render(
      <WorkshopProvider>
        <DirtyHarness dirtyId="ch-1" onClose={onClose} />
      </WorkshopProvider>,
    )
    fireEvent.click(getByTestId('seed-dirty'))
    fireEvent.click(getByLabelText('返回写作'))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('calls onClose after dirty confirm is accepted', () => {
    ;(window as unknown as { __confirmStub: (msg: string) => boolean }).__confirmStub =
      () => true
    const onClose = vi.fn()
    const { getByLabelText, getByTestId } = render(
      <WorkshopProvider>
        <DirtyHarness dirtyId="ch-1" onClose={onClose} />
      </WorkshopProvider>,
    )
    fireEvent.click(getByTestId('seed-dirty'))
    fireEvent.click(getByLabelText('返回写作'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('blocks Edit/Browse mode switch when dirty + decline', () => {
    ;(window as unknown as { __confirmStub: (msg: string) => boolean }).__confirmStub =
      () => false
    const { getByRole, getByTestId } = render(
      <WorkshopProvider>
        <DirtyHarness dirtyId="ch-1" />
      </WorkshopProvider>,
    )
    fireEvent.click(getByTestId('seed-dirty'))
    const editBtn = getByRole('tab', { name: 'Edit' })
    fireEvent.click(editBtn)
    expect(editBtn.getAttribute('aria-selected')).toBe('false')
  })
})
