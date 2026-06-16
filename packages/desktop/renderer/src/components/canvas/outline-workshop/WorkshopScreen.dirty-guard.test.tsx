// @vitest-environment jsdom
import { expect, test, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WorkshopScreen } from './WorkshopScreen.js'
import { setWorkshopDirtyGuardForTesting, clearWorkshopDirtyGuardForTesting } from './workshop-dirty-registry.js'

// Mock useOutline and useScratchpad to return a valid document so chips render
vi.mock('./hooks/useOutline.js', () => ({
  useOutline: () => ({
    doc: {
      rootId: 'root',
      nodes: {
        root: { id: 'root', type: 'book', children: ['vol1'] },
        vol1: { id: 'vol1', type: 'volume', children: [] },
      },
      proposals: {},
    },
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
}))

vi.mock('./hooks/useScratchpad.js', () => ({
  useScratchpad: () => ({
    notes: '',
    loading: false,
    setNotes: vi.fn(),
  }),
}))

// Mock views so they don't break in jsdom (e.g. ResizeObserver missing in TimelineView)
vi.mock('./timeline/TimelineView.js', () => ({
  TimelineView: () => <div data-testid="timeline-view" />
}))
vi.mock('./kanban/KanbanView.js', () => ({
  KanbanView: () => <div data-testid="kanban-view" />
}))

// We're focusing purely on the chip click guard behavior.
vi.mock('./derive-node-state.js', () => ({
  deriveAdvisoryChips: () => [
    { id: 'reference', label: '参考积累', description: 'desc', done: false }
  ]
}))

afterEach(() => {
  clearWorkshopDirtyGuardForTesting()
})

test('reference chip navigation is blocked if dirty guard declines', async () => {
  const user = userEvent.setup()
  const onNavigateArchitect = vi.fn()

  // Force the registry to simulate a declined discard prompt.
  // We simulate a dirty state by having the guard return false.
  setWorkshopDirtyGuardForTesting(() => false)

  render(
    <WorkshopScreen
      bookId="test-book"
      bookTitle="Test"
      hasStoryFrame={false}
      onNavigateArchitect={onNavigateArchitect}
    />
  )

  const referenceChip = screen.getByRole('button', { name: /参考积累/ })
  await user.click(referenceChip)

  // Should NOT call the navigate callback because guard returned false
  expect(onNavigateArchitect).not.toHaveBeenCalled()

  // Now simulate an approved discard
  setWorkshopDirtyGuardForTesting(() => true)

  await user.click(referenceChip)
  expect(onNavigateArchitect).toHaveBeenCalledTimes(1)
})
