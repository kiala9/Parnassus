// @vitest-environment jsdom
import { Fragment } from 'react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { useAttemptSnapshot, __resetSnapshotCache } from './use-attempt-snapshot'

function Probe({ bookId = 'book-1', chapter, attemptId }: { bookId?: string; chapter: number; attemptId: string | null }) {
  const snap = useAttemptSnapshot(bookId, chapter, attemptId)
  return <span data-testid="s">{snap.state}:{snap.lines?.join('|') ?? ''}</span>
}

const readAttempt = vi.fn()
beforeEach(() => {
  __resetSnapshotCache()
  readAttempt.mockReset().mockResolvedValue({ attemptId: 'attempt-000001', revision: 'sha256:a', text: '第一行\n第二行' })
  ;(window as unknown as { muses: unknown }).muses = { drafts: { readAttempt } }
})

afterEach(cleanup)

describe('useAttemptSnapshot', () => {
  it('fetches once, splits lines, and serves later mounts from the permanent cache', async () => {
    const a = render(<Probe chapter={21} attemptId="attempt-000001" />)
    await waitFor(() => expect(screen.getByTestId('s').textContent).toBe('ready:第一行|第二行'))
    a.unmount()
    render(<Probe chapter={21} attemptId="attempt-000001" />)
    expect(screen.getByTestId('s').textContent).toBe('ready:第一行|第二行')
    expect(readAttempt).toHaveBeenCalledTimes(1)
    expect(readAttempt).toHaveBeenCalledWith({
      bookId: 'book-1',
      chapter: 21,
      attemptId: 'attempt-000001',
    })
  })

  it('keys the permanent cache by bookId as well as chapter and attempt', async () => {
    readAttempt
      .mockResolvedValueOnce({ attemptId: 'attempt-000001', revision: 'sha256:a', text: '书一' })
      .mockResolvedValueOnce({ attemptId: 'attempt-000001', revision: 'sha256:b', text: '书二' })

    const first = render(<Probe bookId="book-1" chapter={21} attemptId="attempt-000001" />)
    await waitFor(() => expect(screen.getByTestId('s').textContent).toBe('ready:书一'))
    first.unmount()
    render(<Probe bookId="book-2" chapter={21} attemptId="attempt-000001" />)
    await waitFor(() => expect(screen.getByTestId('s').textContent).toBe('ready:书二'))

    expect(readAttempt).toHaveBeenCalledTimes(2)
    expect(readAttempt).toHaveBeenNthCalledWith(2, {
      bookId: 'book-2',
      chapter: 21,
      attemptId: 'attempt-000001',
    })
  })

  it('reports error state on IPC failure and does not cache the failure', async () => {
    readAttempt.mockRejectedValueOnce(new Error('no active book'))
    const first = render(<Probe chapter={21} attemptId="attempt-000001" />)
    await waitFor(() => expect(screen.getByTestId('s').textContent).toBe('error:'))
    first.unmount()
    render(<Probe chapter={21} attemptId="attempt-000001" />)
    await waitFor(() => expect(readAttempt).toHaveBeenCalledTimes(2))
  })

  it('never fetches for null or legacy ids', () => {
    render(
      <Fragment>
        <Probe chapter={21} attemptId={null} />
        <Probe chapter={21} attemptId="legacy-stage-3" />
      </Fragment>,
    )
    expect(readAttempt).not.toHaveBeenCalled()
    expect(screen.getAllByTestId('s')[1]!.textContent).toBe('idle:')
  })
})
