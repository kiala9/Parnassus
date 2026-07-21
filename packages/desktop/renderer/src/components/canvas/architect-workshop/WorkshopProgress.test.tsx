// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { cleanup, render, screen } from '@testing-library/react'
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
  it('does not render a reviewer progress step while Architect runs', () => {
    useBookBibleRunMock.mockReturnValue({
      kind: 'bookbible-generate',
      status: 'running',
      startedAt: 0,
      durationMs: 32_000,
      bookId: 'book-1',
      draftIndex: 4,
      stage: 'architect',
      logTail: [],
      error: null,
    })

    render(<WorkshopProgress fallbackLabel="Architect 起草中" />)

    expect(screen.getByText('① Architect 起草')).toBeInTheDocument()
    expect(screen.queryByText('② Reviewer 审核')).not.toBeInTheDocument()
  })
})
