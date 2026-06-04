// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest'
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { BookFileSnapshot } from '../../../../shared/ipc-contract'
import { FilesDivision } from './FilesDivision'

const useBookFilesMock = vi.hoisted(() => ({
  result: { snapshot: null as BookFileSnapshot | null, loading: false, refresh: async () => undefined },
}))

const useBookMock = vi.hoisted(() => ({ result: { current: null as null | { bookId: string } } }))

vi.mock('../../hooks/use-book', () => ({
  useBook: () => ({ current: useBookMock.result.current }),
}))

vi.mock('../../hooks/use-files', () => ({
  useBookFiles: () => useBookFilesMock.result,
}))

beforeEach(() => {
  useBookMock.result.current = null
  useBookFilesMock.result = { snapshot: null, loading: false, refresh: async () => undefined }
})

afterEach(() => {
  cleanup()
})

describe('FilesDivision', () => {
  it('renders no-book empty state when snapshot is null', () => {
    render(<FilesDivision />)
    expect(screen.getByText(/请先打开书籍/)).toBeInTheDocument()
  })

  it('renders three group headers with counts when a snapshot is present', () => {
    useBookMock.result.current = { bookId: 'book-1' }
    useBookFilesMock.result.snapshot = {
      bookId: 'book-1',
      chapters: [
        { chapter: 1, textPath: '.swarm/chapters/0001/text.md', hasText: true, byteCount: 17 },
      ],
      truthFiles: [
        { chapter: 1, filePath: '.swarm/chapters/0001/truth.json', byteCount: 2 },
      ],
      settings: [
        { kind: 'bookbible-section', section: 'storyFrame', draftIndex: 1, sourcePath: '.swarm/bookbible-drafts/draft-1.json', byteCount: 10 },
      ],
      scannedAt: '2026-05-25T00:00:00.000Z',
    }
    render(<FilesDivision />)
    expect(screen.getByText(/^章节$/)).toBeInTheDocument()
    expect(screen.getByText(/^Truth Files$/)).toBeInTheDocument()
    expect(screen.getByText(/^设定$/)).toBeInTheDocument()
  })

  it('collapses and expands a file group without hiding other groups', async () => {
    useBookMock.result.current = { bookId: 'book-1' }
    useBookFilesMock.result.snapshot = {
      bookId: 'book-1',
      chapters: [
        { chapter: 1, textPath: '.swarm/chapters/0001/text.md', hasText: true, byteCount: 1800 },
      ],
      truthFiles: [
        { chapter: 1, filePath: '.swarm/chapters/0001/truth.json', byteCount: 2 },
      ],
      settings: [],
      scannedAt: '2026-05-25T00:00:00.000Z',
    }
    render(<FilesDivision />)

    await userEvent.click(screen.getByRole('button', { name: '展开Truth Files' }))
    expect(screen.getByRole('button', { name: /truth\.json · 0001/ })).toBeInTheDocument()

    const chapterToggle = screen.getByRole('button', { name: '收起章节' })
    expect(chapterToggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: /第 0001 章/ })).toBeInTheDocument()

    await userEvent.click(chapterToggle)

    expect(screen.getByRole('button', { name: '展开章节' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: /第 0001 章/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /truth\.json · 0001/ })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '展开章节' }))

    expect(screen.getByRole('button', { name: /第 0001 章/ })).toBeInTheDocument()
  })

  it('keeps chapters expanded and truth/settings collapsed by default', async () => {
    useBookMock.result.current = { bookId: 'book-1' }
    useBookFilesMock.result.snapshot = {
      bookId: 'book-1',
      chapters: [
        { chapter: 1, textPath: '.swarm/chapters/0001/text.md', hasText: true, byteCount: 1800 },
      ],
      truthFiles: [
        { chapter: 1, filePath: '.swarm/chapters/0001/truth.json', byteCount: 2 },
      ],
      settings: [
        { kind: 'bookbible-section', section: 'storyFrame', draftIndex: 1, sourcePath: '.swarm/bookbible-drafts/draft-1.json', byteCount: 10 },
      ],
      scannedAt: '2026-05-25T00:00:00.000Z',
    }
    render(<FilesDivision />)

    expect(screen.getByRole('button', { name: '收起章节' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: '展开Truth Files' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('button', { name: '展开设定' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('button', { name: /第 0001 章/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /truth\.json · 0001/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /storyFrame/ })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '展开Truth Files' }))
    await userEvent.click(screen.getByRole('button', { name: '展开设定' }))

    expect(screen.getByRole('button', { name: /truth\.json · 0001/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /storyFrame/ })).toBeInTheDocument()
  })

  it('renders a chapter row with padded chapter number', () => {
    useBookMock.result.current = { bookId: 'book-1' }
    useBookFilesMock.result.snapshot = {
      bookId: 'book-1',
      chapters: [
        { chapter: 1, textPath: '.swarm/chapters/0001/text.md', hasText: true, byteCount: 1800 },
      ],
      truthFiles: [],
      settings: [],
      scannedAt: '2026-05-25T00:00:00.000Z',
    }
    render(<FilesDivision />)
    expect(screen.getByText(/第 0001 章/)).toBeInTheDocument()
    expect(screen.getByText(/text\.md/)).toBeInTheDocument()
  })

  it('renders virtual bookbible-section rows by section label', async () => {
    useBookMock.result.current = { bookId: 'book-1' }
    useBookFilesMock.result.snapshot = {
      bookId: 'book-1',
      chapters: [],
      truthFiles: [],
      settings: [
        { kind: 'bookbible-section', section: 'storyFrame', draftIndex: 1, sourcePath: '.swarm/bookbible-drafts/draft-1.json', byteCount: 1 },
        { kind: 'bookbible-section', section: 'roles', draftIndex: 1, sourcePath: '.swarm/bookbible-drafts/draft-1.json', byteCount: 1 },
      ],
      scannedAt: '2026-05-25T00:00:00.000Z',
    }
    render(<FilesDivision />)
    await userEvent.click(screen.getByRole('button', { name: '展开设定' }))
    expect(screen.getByText(/storyFrame/)).toBeInTheDocument()
    expect(screen.getByText(/roles/)).toBeInTheDocument()
  })

  it('calls onSelectFile prop when a row is clicked', async () => {
    useBookMock.result.current = { bookId: 'book-1' }
    useBookFilesMock.result.snapshot = {
      bookId: 'book-1',
      chapters: [
        { chapter: 1, textPath: '.swarm/chapters/0001/text.md', hasText: true, byteCount: 1, title: '腰牌与晨雾' },
      ],
      truthFiles: [],
      settings: [],
      scannedAt: '2026-05-25T00:00:00.000Z',
    }
    const onSelectFile = vi.fn()
    render(<FilesDivision onSelectFile={onSelectFile} />)
    await userEvent.click(screen.getByRole('button', { name: /第 0001 章/ }))
    expect(onSelectFile).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'chapter',
      chapter: 1,
      relPath: '.swarm/chapters/0001/text.md',
      title: '腰牌与晨雾',
    }))
  })

  it('renders "正在扫描…" when current book is set but snapshot is still loading', () => {
    useBookMock.result.current = { bookId: 'book-1' }
    useBookFilesMock.result = { snapshot: null, loading: true, refresh: async () => undefined }
    render(<FilesDivision />)
    expect(screen.getByText(/正在扫描/)).toBeInTheDocument()
  })

  it('renders "尚未生成章节" hint when book is open but all 3 groups are empty', () => {
    useBookMock.result.current = { bookId: 'book-1' }
    useBookFilesMock.result = {
      snapshot: { bookId: 'book-1', chapters: [], truthFiles: [], settings: [], scannedAt: '' },
      loading: false,
      refresh: async () => undefined,
    }
    render(<FilesDivision />)
    expect(screen.getByText(/尚未生成章节/)).toBeInTheDocument()
  })

  it('refresh button calls useBookFiles.refresh', async () => {
    useBookMock.result.current = { bookId: 'book-1' }
    const refreshSpy = vi.fn(async () => undefined)
    useBookFilesMock.result = {
      snapshot: { bookId: 'book-1', chapters: [], truthFiles: [], settings: [], scannedAt: '' },
      loading: false,
      refresh: refreshSpy,
    }
    render(<FilesDivision />)
    await userEvent.click(screen.getByLabelText(/刷新/))
    expect(refreshSpy).toHaveBeenCalledTimes(1)
  })
})
