// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(cleanup)
import { DiscoverImportFlow } from './DiscoverImportFlow'
import type { BookshelfDiscoveryCandidate } from '@muses/writing-contracts'

const candidate = (path: string, title: string, status: BookshelfDiscoveryCandidate['status'] = 'ok', alreadyIndexed = false): BookshelfDiscoveryCandidate => ({
  bookJsonPath: path,
  alreadyIndexed,
  status,
  metadata: {
    bookId: `book-${path}`,
    title,
    genre: '玄幻',
    platform: '起点',
    targetChapters: 300,
    chapterWordCount: 2000,
    createdAt: '2026-01-01T00:00:00Z',
  },
})

describe('DiscoverImportFlow', () => {
  it('shows pick folder button in idle state', () => {
    render(
      <DiscoverImportFlow
        onPickFolder={vi.fn()}
        onDiscover={vi.fn()}
        onImport={vi.fn()}
        onDone={vi.fn()}
      />,
    )
    expect(screen.getByTestId('dif-pick-btn')).toBeTruthy()
  })

  it('uses a compact trigger and overlay panel in bookshelf headers', async () => {
    const onPickFolder = vi.fn().mockResolvedValue('/tmp/books')
    const onDiscover = vi.fn().mockResolvedValue([
      candidate('/tmp/books/a/book.json', '剑来'),
    ])
    const { container } = render(
      <DiscoverImportFlow
        compact
        onPickFolder={onPickFolder}
        onDiscover={onDiscover}
        onImport={vi.fn()}
        onDone={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: '扫描导入' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '扫描导入' }))
    await waitFor(() => screen.getByTestId('dif-candidate-list'))
    expect(container.querySelector('.dif-root-popover')).toBeTruthy()
  })

  it('calls onPickFolder then onDiscover when pick button clicked', async () => {
    const onPickFolder = vi.fn().mockResolvedValue('/tmp/books')
    const onDiscover = vi.fn().mockResolvedValue([])
    render(
      <DiscoverImportFlow
        onPickFolder={onPickFolder}
        onDiscover={onDiscover}
        onImport={vi.fn()}
        onDone={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('dif-pick-btn'))
    await waitFor(() => expect(onPickFolder).toHaveBeenCalled())
    await waitFor(() => expect(onDiscover).toHaveBeenCalledWith('/tmp/books'))
  })

  it('shows candidate list after discovery', async () => {
    const onPickFolder = vi.fn().mockResolvedValue('/tmp/books')
    const onDiscover = vi.fn().mockResolvedValue([
      candidate('/tmp/books/a/book.json', '剑来'),
      candidate('/tmp/books/b/book.json', '遮天'),
    ])
    render(
      <DiscoverImportFlow
        onPickFolder={onPickFolder}
        onDiscover={onDiscover}
        onImport={vi.fn()}
        onDone={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('dif-pick-btn'))
    await waitFor(() => screen.getByTestId('dif-candidate-list'))
    expect(screen.getByText('剑来')).toBeTruthy()
    expect(screen.getByText('遮天')).toBeTruthy()
  })

  it('calls onImport with selected paths when import button clicked', async () => {
    const onPickFolder = vi.fn().mockResolvedValue('/tmp/books')
    const onDiscover = vi.fn().mockResolvedValue([
      candidate('/tmp/books/a/book.json', '剑来'),
    ])
    const onImport = vi.fn().mockResolvedValue({ imported: [{}], skipped: [] })
    render(
      <DiscoverImportFlow
        onPickFolder={onPickFolder}
        onDiscover={onDiscover}
        onImport={onImport}
        onDone={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('dif-pick-btn'))
    await waitFor(() => screen.getByTestId('dif-import-btn'))
    fireEvent.click(screen.getByTestId('dif-import-btn'))
    await waitFor(() => expect(onImport).toHaveBeenCalledWith(['/tmp/books/a/book.json']))
  })

  it('shows done state with import count after successful import', async () => {
    const onPickFolder = vi.fn().mockResolvedValue('/tmp/books')
    const onDiscover = vi.fn().mockResolvedValue([candidate('/tmp/a/book.json', '甲')])
    const onImport = vi.fn().mockResolvedValue({ imported: [{}], skipped: [] })
    render(
      <DiscoverImportFlow
        onPickFolder={onPickFolder}
        onDiscover={onDiscover}
        onImport={onImport}
        onDone={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('dif-pick-btn'))
    await waitFor(() => screen.getByTestId('dif-import-btn'))
    fireEvent.click(screen.getByTestId('dif-import-btn'))
    await waitFor(() => screen.getByTestId('dif-done'))
    expect(screen.getByText(/已导入 1 本/)).toBeTruthy()
  })

  it('aborts and stays idle when pickFolder returns null', async () => {
    const onPickFolder = vi.fn().mockResolvedValue(null)
    const onDiscover = vi.fn()
    render(
      <DiscoverImportFlow
        onPickFolder={onPickFolder}
        onDiscover={onDiscover}
        onImport={vi.fn()}
        onDone={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('dif-pick-btn'))
    await waitFor(() => expect(onPickFolder).toHaveBeenCalled())
    expect(onDiscover).not.toHaveBeenCalled()
    expect(screen.getByTestId('dif-pick-btn')).toBeTruthy()
  })

  it('already-indexed candidates show "已在书架" and are not selectable', async () => {
    const onPickFolder = vi.fn().mockResolvedValue('/tmp/books')
    const onDiscover = vi.fn().mockResolvedValue([
      candidate('/tmp/books/a/book.json', '甲', 'ok', true),
    ])
    render(
      <DiscoverImportFlow
        onPickFolder={onPickFolder}
        onDiscover={onDiscover}
        onImport={vi.fn()}
        onDone={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('dif-pick-btn'))
    await waitFor(() => screen.getByTestId('dif-candidate-list'))
    expect(screen.getByText('已在书架')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /选择 甲/ })).toBeNull()
  })

  it('duplicate candidates are selectable and show "疑似副本" warning (spec §3.6)', async () => {
    const onPickFolder = vi.fn().mockResolvedValue('/tmp/books')
    const dupCandidate = { ...candidate('/tmp/books/copy/book.json', '剑来副本', 'duplicate'), duplicateOf: 'original-entry-id' }
    const onDiscover = vi.fn().mockResolvedValue([dupCandidate])
    render(
      <DiscoverImportFlow
        onPickFolder={onPickFolder}
        onDiscover={onDiscover}
        onImport={vi.fn()}
        onDone={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('dif-pick-btn'))
    await waitFor(() => screen.getByTestId('dif-candidate-list'))
    expect(screen.getByText('疑似副本')).toBeTruthy()
    expect(screen.getByRole('button', { name: /选择 剑来副本/ })).toBeTruthy()
  })

  it('parse-error candidates show error detail and are not selectable', async () => {
    const onPickFolder = vi.fn().mockResolvedValue('/tmp/books')
    const errCandidate = { ...candidate('/tmp/broken/book.json', '', 'parse-error'), metadata: undefined, errorDetail: 'invalid book.json: bookId' }
    const onDiscover = vi.fn().mockResolvedValue([errCandidate])
    render(
      <DiscoverImportFlow
        onPickFolder={onPickFolder}
        onDiscover={onDiscover}
        onImport={vi.fn()}
        onDone={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('dif-pick-btn'))
    await waitFor(() => screen.getByTestId('dif-candidate-list'))
    expect(screen.getByText(/invalid book\.json/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^选择 / })).toBeNull()
  })

  it('empty discovery result shows no-results state', async () => {
    const onPickFolder = vi.fn().mockResolvedValue('/tmp/empty')
    const onDiscover = vi.fn().mockResolvedValue([])
    render(
      <DiscoverImportFlow
        onPickFolder={onPickFolder}
        onDiscover={onDiscover}
        onImport={vi.fn()}
        onDone={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('dif-pick-btn'))
    await waitFor(() => screen.getByTestId('dif-candidate-list'))
    expect(screen.getByText(/发现 0 本/)).toBeTruthy()
  })
})
