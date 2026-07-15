// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkshopProgress } from './WorkshopProgress'

const { useBookBibleRunMock } = vi.hoisted(() => ({
  useBookBibleRunMock: vi.fn(),
}))

vi.mock('../../../hooks/use-bookbible-run', () => ({
  useBookBibleRun: () => useBookBibleRunMock(),
}))

beforeEach(() => {
  useBookBibleRunMock.mockReturnValue({
    kind: 'bookbible-reaudit',
    status: 'running',
    startedAt: 0,
    durationMs: 32_000,
    bookId: 'book-1',
    draftIndex: 4,
    stage: 'reviewer',
    logTail: [],
    error: null,
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('WorkshopProgress reviewer projection', () => {
  it('leaves the top reviewer step static during reaudit because the viewer pill owns the spinner', () => {
    const { container } = render(
      <WorkshopProgress fallbackLabel="Reviewer 审核中" />,
    )

    const reviewerIcon = container.querySelector('.aw-progress-step-icon')
    expect(reviewerIcon?.querySelector('.aw-spinner')).toBeNull()
    expect(reviewerIcon?.querySelector('.aw-progress-step-dot')).not.toBeNull()
  })
})
