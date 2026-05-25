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

vi.mock('../../hooks/use-files', () => ({
  useBookFiles: () => useBookFilesMock.result,
}))

beforeEach(() => {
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

  it('renders a chapter row with padded chapter number', () => {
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

  it('renders virtual bookbible-section rows by section label', () => {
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
    expect(screen.getByText(/storyFrame/)).toBeInTheDocument()
    expect(screen.getByText(/roles/)).toBeInTheDocument()
  })

  it('calls onSelectFile prop when a row is clicked', async () => {
    useBookFilesMock.result.snapshot = {
      bookId: 'book-1',
      chapters: [
        { chapter: 1, textPath: '.swarm/chapters/0001/text.md', hasText: true, byteCount: 1 },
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
    }))
  })
})
