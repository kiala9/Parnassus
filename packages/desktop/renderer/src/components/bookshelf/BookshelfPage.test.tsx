// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { BookshelfPage } from './BookshelfPage'
import type { BookshelfEntry } from '@muses/writing-contracts'

const entry = (id: string, title: string): BookshelfEntry => ({
  entryId: id,
  bookId: `b-${id}`,
  path: `/tmp/${id}`,
  title,
  genre: '玄幻',
  platform: '起点',
  targetChapters: 300,
  chapterWordCount: 2000,
  createdAt: '2026-01-01T00:00:00Z',
  favorite: false,
  tags: [],
  lastOpenedAt: '2026-06-01T00:00:00Z',
  lastModifiedAt: '2026-06-01T00:00:00Z',
  totalChapters: 10,
  totalWords: 20000,
  hasBookBible: false,
  hasCodex: false,
  currentChapter: 10,
  status: 'available',
})

beforeEach(() => {
  ;(window as unknown as { muses: unknown }).muses = {
    bookshelf: {
      list: vi.fn().mockResolvedValue([entry('a', '剑来'), entry('b', '遮天')]),
      updateMeta: vi.fn(),
      updateSynopsis: vi.fn(),
      remove: vi.fn().mockResolvedValue(undefined),
      discover: vi.fn().mockResolvedValue([]),
      import: vi.fn(),
      onBookshelfUpdated: vi.fn().mockReturnValue(() => {}),
    },
    book: {
      getCurrent: vi.fn().mockResolvedValue(null),
      listRecent: vi.fn().mockResolvedValue([]),
      open: vi.fn(),
      create: vi.fn(),
      close: vi.fn(),
    },
    dialog: { pickFolder: vi.fn().mockResolvedValue({ path: null }) },
    events: {
      onBookChanged: vi.fn().mockReturnValue(() => {}),
      onBookBibleFinalSet: vi.fn().mockReturnValue(() => {}),
      onRunCompleted: vi.fn().mockReturnValue(() => {}),
      onChapterSaved: vi.fn().mockReturnValue(() => {}),
    },
  } as never
})

afterEach(() => {
  cleanup()
  delete (window as unknown as { muses?: unknown }).muses
})

describe('BookshelfPage', () => {
  it('renders page title', async () => {
    render(<BookshelfPage onClose={vi.fn()} />)
    expect(screen.getByText('书架')).toBeTruthy()
  })

  it('shows book entries from IPC', async () => {
    render(<BookshelfPage onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByText('剑来')).toBeTruthy())
    expect(screen.getByText('遮天')).toBeTruthy()
  })

  it('renders bookshelf page container', () => {
    render(<BookshelfPage onClose={vi.fn()} />)
    expect(screen.getByTestId('bookshelf-page').getAttribute('data-mode')).toBe('standalone')
  })

  it('onClose callback is wired to return button', async () => {
    const onClose = vi.fn()
    render(<BookshelfPage onClose={onClose} />)
    const returnBtn = screen.getByLabelText('返回')
    expect(returnBtn).toBeTruthy()
    fireEvent.click(returnBtn)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('renders as an embedded blank-workspace shelf without a return button', () => {
    render(<BookshelfPage embedded onClose={vi.fn()} />)

    expect(screen.getByTestId('bookshelf-page').getAttribute('data-mode')).toBe('embedded')
    expect(screen.queryByLabelText('返回')).toBeNull()
    expect(screen.getByText('选择一本继续写作，或从这里开始下一本')).toBeTruthy()
  })

  it('opens the new-book flow from the shelf header', () => {
    const onCreateBook = vi.fn()
    render(<BookshelfPage embedded onCreateBook={onCreateBook} />)

    fireEvent.click(screen.getByRole('button', { name: '新建书籍' }))
    expect(onCreateBook).toHaveBeenCalledTimes(1)
  })

  it('does NOT close Bookshelf when openBook returns null (dirty guard declined) (bela #1)', async () => {
    // useBook.open() returns null when runWorkshopDirtyGuard is declined.
    // handleOpenBook must NOT call onClose in that case — the user refused
    // to leave the Workshop, so they should stay on the Bookshelf.
    const bookOpen = vi.fn().mockResolvedValue(null)
    ;(window as unknown as { muses: { book: { open: typeof vi.fn } } }).muses.book.open = bookOpen
    const onClose = vi.fn()
    render(<BookshelfPage onClose={onClose} />)
    await waitFor(() => expect(screen.getByText('剑来')).toBeTruthy())
    const openBtns = screen.getAllByText('打开')
    expect(openBtns.length).toBeGreaterThan(0)
    fireEvent.click(openBtns[0]!)
    await waitFor(() => expect(bookOpen).toHaveBeenCalled())
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes Bookshelf when openBook succeeds (returns summary) (bela #1)', async () => {
    const bookOpen = vi.fn().mockResolvedValue({ bookId: 'b-a', bookTitle: '剑来' })
    ;(window as unknown as { muses: { book: { open: typeof vi.fn } } }).muses.book.open = bookOpen
    const onClose = vi.fn()
    render(<BookshelfPage onClose={onClose} />)
    await waitFor(() => expect(screen.getByText('剑来')).toBeTruthy())
    const openBtns = screen.getAllByText('打开')
    expect(openBtns.length).toBeGreaterThan(0)
    fireEvent.click(openBtns[0]!)
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })
})

describe('App bookshelf wiring', () => {
  it('threads bookshelf view through both sidebar surfaces', () => {
    const appSource = readFileSync(__dirname + '/../../App.tsx', 'utf-8')
    expect(appSource).toContain("activeView === 'bookshelf'")
    expect(appSource).toMatch(
      /<BookshelfPage[\s\S]*?onClose=\{\(\) => setActiveView\('workshop'\)\}[\s\S]*?onCreateBook=\{\(\) => setBookPickerTab\('new'\)\}/,
    )
    expect(appSource).toMatch(/<SidebarContent[\s\S]*onOpenBookshelf=\{\(\) => \{ void handleOpenBookshelf\(\) \}\}/)
    expect(appSource).toMatch(/<SidebarPeekPortal[\s\S]*onOpenBookshelf=\{\(\) => \{ void handleOpenBookshelf\(\) \}\}/)
    expect(appSource).toMatch(/noActiveSessionProps[\s\S]*onCreateBook: \(\) => setBookPickerTab\('new'\)/)
  })

  it('guards both the Bookshelf UI action and Ctrl+L before unmounting Workshop', () => {
    const appSource = readFileSync(__dirname + '/../../App.tsx', 'utf-8')
    const openBlock = appSource.match(/const handleOpenBookshelf = useCallback\(async \(\) => \{[\s\S]*?\n  \}, \[activeView\]\)/)
    expect(openBlock, 'handleOpenBookshelf callback not found').toBeTruthy()
    expect(openBlock![0]).toMatch(/if \(!\(await runWorkshopDirtyGuard\(\)\)\) return[\s\S]*setActiveView\('bookshelf'\)/)
    expect(appSource).toMatch(/else if \(key === 'l'\) \{[\s\S]*?void handleToggleBookshelf\(\)/)
  })

  it('openSessionFromSidebar returns to workshop view on success (bela #2)', () => {
    const appSource = readFileSync(__dirname + '/../../App.tsx', 'utf-8')
    // The openSessionFromSidebar function must setActiveView('workshop')
    // on its success paths so sidebar session clicks leave the Bookshelf
    // view. At least one call is unconditional (same-book / scratch paths);
    // the cross-book path guards it behind the open() result (dirty guard).
    const fnBlock = appSource.match(/async function openSessionFromSidebar[\s\S]*?\n  \}/)
    expect(fnBlock, 'openSessionFromSidebar function not found').toBeTruthy()
    expect(fnBlock![0]).toContain("setActiveView('workshop')")
  })

  it('scratch+current sidebar path guards setActiveView behind close() result (bela #2 r2)', () => {
    const appSource = readFileSync(__dirname + '/../../App.tsx', 'utf-8')
    const fnBlock = appSource.match(/async function openSessionFromSidebar[\s\S]*?\n  \}/)
    expect(fnBlock, 'openSessionFromSidebar function not found').toBeTruthy()
    // The scratch+current branch must check the close() return value
    // before switching the view — close() returns false when the dirty
    // guard is declined, and the user should stay on Bookshelf.
    expect(fnBlock![0]).toContain('const closed = await useBookHook.close(')
    expect(fnBlock![0]).toContain('if (!closed) return')
  })

  it('scratch+current pre-writes uiState via beforeClose callback before scope change (bela r3)', () => {
    const appSource = readFileSync(__dirname + '/../../App.tsx', 'utf-8')
    const fnBlock = appSource.match(/async function openSessionFromSidebar[\s\S]*?\n  \}/)
    expect(fnBlock, 'openSessionFromSidebar function not found').toBeTruthy()
    // preWriteScratchUiState must run inside the close() beforeClose
    // callback (before setCurrent/scope-flip), not after close() returns.
    expect(fnBlock![0]).toMatch(/useBookHook\.close\(\(\) => preWriteScratchUiState\(ref\.id\)\)/)
  })
})
