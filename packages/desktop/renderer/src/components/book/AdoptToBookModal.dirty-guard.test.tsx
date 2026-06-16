// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, act, cleanup } from '@testing-library/react'
import { AdoptToBookModal } from './AdoptToBookModal.js'
import {
  setWorkshopDirtyGuardForTesting,
  clearWorkshopDirtyGuardForTesting,
} from '../canvas/outline-workshop/workshop-dirty-registry.js'
import type { Session } from '../../../../shared/session'

const mockAdoptToBook = vi.fn()
const mockUiStateWrite = vi.fn().mockResolvedValue(undefined)
const mockPickFolder = vi.fn()

function makeSession(): Session {
  return {
    id: 'sess-1',
    title: 'Draft Story',
    messages: [],
  } as unknown as Session
}

beforeEach(() => {
  vi.clearAllMocks()
  clearWorkshopDirtyGuardForTesting()
  mockAdoptToBook.mockResolvedValue({
    book: { bookId: 'new-book', bookTitle: 'New Book' },
    sessionId: 'sess-1',
  })
  mockPickFolder.mockResolvedValue({ path: '/tmp/parent' })
  Object.defineProperty(window, 'muses', {
    value: {
      session: { adoptToBook: mockAdoptToBook },
      uiState: { write: mockUiStateWrite },
      book: {
        // useBook (mounted inside NewBookWizard via useBook()) talks to
        // these on init; minimal stubs keep the renderHook clean.
        getCurrent: vi.fn().mockResolvedValue(null),
        listRecent: vi.fn().mockResolvedValue([]),
      },
      dialog: { pickFolder: mockPickFolder },
      events: {
        onBookChanged: vi.fn().mockReturnValue(() => {}),
        onBookBibleFinalSet: vi.fn().mockReturnValue(() => {}),
        onRunCompleted: vi.fn().mockReturnValue(() => {}),
        onChapterSaved: vi.fn().mockReturnValue(() => {}),
      },
    },
    writable: true,
    configurable: true,
  })
})

afterEach(() => {
  cleanup()
  clearWorkshopDirtyGuardForTesting()
})

async function fillAndSubmit(getByPlaceholderText: any, getByText: any) {
  // Pick a folder so canCreate flips true.
  fireEvent.click(getByText(/选择/))
  await act(async () => {
    await Promise.resolve()
  })
  // Title pre-fills from session.title via initialBookTitle.
  const submitBtn = getByText(/升级为书籍/)
  await act(async () => {
    fireEvent.click(submitBtn)
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('AdoptToBookModal — dirty guard intercept', () => {
  it('aborts adoptToBook IPC when the guard declines and keeps the modal open', async () => {
    setWorkshopDirtyGuardForTesting(() => false)
    const onClose = vi.fn()
    const onBookRefresh = vi.fn()
    const { getByText } = render(
      <AdoptToBookModal
        session={makeSession()}
        onClose={onClose}
        onBookRefresh={onBookRefresh}
      />,
    )
    await fillAndSubmit(undefined, getByText)

    expect(mockAdoptToBook).not.toHaveBeenCalled()
    expect(onBookRefresh).not.toHaveBeenCalled()
    // onClose is the wizard's onCreated; it must not fire on abort or
    // the modal closes and the user loses their typed-in metadata.
    expect(onClose).not.toHaveBeenCalled()
  })

  it('proceeds with adoptToBook + onBookRefresh + onClose when the guard accepts', async () => {
    setWorkshopDirtyGuardForTesting(() => true)
    const onClose = vi.fn()
    const onBookRefresh = vi.fn().mockResolvedValue(undefined)
    const { getByText } = render(
      <AdoptToBookModal
        session={makeSession()}
        onClose={onClose}
        onBookRefresh={onBookRefresh}
      />,
    )
    await fillAndSubmit(undefined, getByText)

    expect(mockAdoptToBook).toHaveBeenCalledTimes(1)
    expect(onBookRefresh).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('proceeds when no guard is registered (no Workshop mounted)', async () => {
    const onClose = vi.fn()
    const onBookRefresh = vi.fn().mockResolvedValue(undefined)
    const { getByText } = render(
      <AdoptToBookModal
        session={makeSession()}
        onClose={onClose}
        onBookRefresh={onBookRefresh}
      />,
    )
    await fillAndSubmit(undefined, getByText)

    expect(mockAdoptToBook).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
