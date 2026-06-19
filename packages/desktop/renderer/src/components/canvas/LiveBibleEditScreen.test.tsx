// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  BibleSnapshotRef,
  BookBibleDraftIndex,
  BookBibleDraftWithDiff,
} from '../../../../shared/ipc-contract'
import { LiveBibleEditScreen } from './LiveBibleEditScreen'

const listBookBibleDrafts = vi.fn<() => Promise<BookBibleDraftIndex>>()
const readBookBibleDraft = vi.fn<() => Promise<BookBibleDraftWithDiff | null>>()
const editLiveBible = vi.fn()
const listBibleRevisions = vi.fn<() => Promise<BibleSnapshotRef[]>>()
const restoreBibleRevision = vi.fn()
const editProposalList = vi.fn()
const editProposalApplyItems = vi.fn()
const editProposalRevertItem = vi.fn()
const onBookBibleLiveEdited = vi.fn()
const onEditProposalUpdated = vi.fn()

const unsubscribe = vi.fn()

function draft(): BookBibleDraftWithDiff {
  return {
    index: 2,
    status: 'final',
    createdAt: '2026-06-19T00:00:00.000Z',
    activeRevision: 3,
    finalRevision: 3,
    architectOutput: {
      storyFrame: '旧故事框架',
      volumeMap: '旧卷纲',
      roles: '旧角色',
      bookRules: '旧规则',
      pendingHooks: '旧伏笔',
    },
    auditReport: {
      totalScore: 90,
      passed: true,
      dimensions: [],
      overallFeedback: '',
    },
    revisions: [
      {
        version: 3,
        label: '当前版本',
        source: 'user-live-edit',
        createdAt: '2026-06-19T00:00:00.000Z',
        content: {
          storyFrame: '旧故事框架',
          volumeMap: '旧卷纲',
          roles: '旧角色',
          bookRules: '旧规则',
          pendingHooks: '旧伏笔',
        },
      },
    ],
  }
}

beforeEach(() => {
  listBookBibleDrafts.mockResolvedValue({
    drafts: [{ index: 2, status: 'final', createdAt: '2026-06-19T00:00:00.000Z' }],
    finalIndex: 2,
    nextIndex: 3,
  })
  readBookBibleDraft.mockResolvedValue(draft())
  editLiveBible.mockResolvedValue({ revision: 4 })
  listBibleRevisions.mockResolvedValue([
    {
      revision: 3,
      label: '当前版本',
      source: 'user-live-edit',
      createdAt: '2026-06-19T00:00:00.000Z',
      trigger: 'manual',
    },
    {
      revision: 2,
      label: '回退前自动存档',
      source: 'manual',
      createdAt: '2026-06-18T00:00:00.000Z',
      trigger: 'auto',
    },
  ])
  restoreBibleRevision.mockResolvedValue({ revision: 5 })
  editProposalList.mockResolvedValue([])
  editProposalApplyItems.mockResolvedValue(undefined)
  editProposalRevertItem.mockResolvedValue(undefined)
  onBookBibleLiveEdited.mockReturnValue(unsubscribe)
  onEditProposalUpdated.mockReturnValue(unsubscribe)
  window.muses = {
    pipeline: {
      listBookBibleDrafts,
      readBookBibleDraft,
      editLiveBible,
      listBibleRevisions,
      restoreBibleRevision,
    },
    editProposal: {
      list: editProposalList,
      applyItems: editProposalApplyItems,
      revertItem: editProposalRevertItem,
    },
    events: {
      onBookBibleLiveEdited,
      onEditProposalUpdated,
    },
  } as unknown as typeof window.muses
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  Reflect.deleteProperty(window, 'muses')
})

describe('LiveBibleEditScreen', () => {
  it('loads the final draft into five editable sections and saves via editLiveBible', async () => {
    render(<LiveBibleEditScreen bookId="book-1" bookTitle="测试书" onClose={vi.fn()} />)

    const storyFrame = await screen.findByLabelText('故事框架')
    fireEvent.change(storyFrame, { target: { value: '新故事框架' } })
    fireEvent.click(screen.getByRole('button', { name: '保存设定稿' }))

    await waitFor(() => {
      expect(editLiveBible).toHaveBeenCalledWith({
        bookId: 'book-1',
        edited: {
          storyFrame: '新故事框架',
          volumeMap: '旧卷纲',
          roles: '旧角色',
          bookRules: '旧规则',
          pendingHooks: '旧伏笔',
        },
        baseRevision: 3,
        label: '实时编辑设定稿',
      })
    })
  })

  it('renders bible revision list and restores the chosen revision', async () => {
    render(<LiveBibleEditScreen bookId="book-1" bookTitle="测试书" onClose={vi.fn()} />)

    await screen.findByText('当前版本')
    fireEvent.click(screen.getByRole('button', { name: '回退到 v2' }))

    await waitFor(() => {
      expect(restoreBibleRevision).toHaveBeenCalledWith({
        bookId: 'book-1',
        revision: 2,
      })
    })
  })

  it('loads edit proposals for the focused bible section', async () => {
    render(<LiveBibleEditScreen bookId="book-1" bookTitle="测试书" onClose={vi.fn()} />)

    await screen.findByLabelText('故事框架')
    await waitFor(() => {
      expect(editProposalList).toHaveBeenCalledWith({
        bookId: 'book-1',
        target: { kind: 'bible', section: 'roles' },
      })
    })

    fireEvent.focus(screen.getByLabelText('写作规则'))

    await waitFor(() => {
      expect(editProposalList).toHaveBeenCalledWith({
        bookId: 'book-1',
        target: { kind: 'bible', section: 'bookRules' },
      })
    })
  })
})
