// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SessionHistoryDivision } from './SessionHistoryDivision.js'

vi.mock('../../hooks/use-session', () => ({
  useSession: () => ({ session: null }),
}))

beforeEach(() => {
  ;(window as unknown as { muses: unknown }).muses = {
    runs: {
      list: vi.fn().mockResolvedValue([
        { runId: 'rA', chapter: 12, startedAt: 2000, status: 'completed' },
      ]),
    },
    events: {
      onRunEnded: () => () => {},
    },
  } as never
})

afterEach(cleanup)

describe('SessionHistoryDivision runs section', () => {
  it('lists runs and fires onSelectRun on click', async () => {
    const onSelectRun = vi.fn()
    render(<SessionHistoryDivision activeSessionId={null} onSelectRun={onSelectRun} />)
    await waitFor(() => expect(screen.getByText(/第 0012 章/)).toBeInTheDocument())
    fireEvent.click(screen.getByText(/第 0012 章/))
    expect(onSelectRun).toHaveBeenCalledWith(expect.objectContaining({ runId: 'rA' }))
  })
})
