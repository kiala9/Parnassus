// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  BookBibleDraftIndex,
  BookBibleDraftWithDiff,
} from '../../../../../shared/ipc-contract'
import { ArchitectWorkshop } from './ArchitectWorkshop'

const originalMuses = window.muses

class MockIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null = null
  readonly rootMargin = ''
  readonly thresholds: ReadonlyArray<number> = []

  disconnect(): void {}
  observe(): void {}
  takeRecords(): IntersectionObserverEntry[] { return [] }
  unobserve(): void {}
}

function editableContent(storyFrame: string) {
  return {
    storyFrame,
    volumeMap: 'Volume map',
    roles: 'Roles',
    bookRules: 'Rules',
    pendingHooks: 'Hooks',
  }
}

function makeAudit(totalScore = 85) {
  return {
    passed: true,
    totalScore,
    dimensions: [
      { name: '核心冲突', score: totalScore, feedback: 'OK' },
    ],
    overallFeedback: `audit ${totalScore}`,
  }
}

function makeDraft(): BookBibleDraftWithDiff {
  const revisionOne = editableContent('V1 story selected')
  const revisionTwo = editableContent('V2 story active')
  return {
    index: 1,
    status: 'audited',
    createdAt: '2026-06-15T00:00:00.000Z',
    activeRevision: 2,
    revisions: [
      {
        version: 1,
        label: '初稿',
        content: revisionOne,
        createdAt: '2026-06-15T00:00:00.000Z',
        source: 'architect',
        auditReport: makeAudit(70),
      },
      {
        version: 2,
        label: '修改版',
        content: revisionTwo,
        createdAt: '2026-06-15T00:01:00.000Z',
        source: 'manual',
        baseRevision: 1,
        auditReport: makeAudit(85),
      },
    ],
    architectOutput: revisionTwo,
    auditReport: makeAudit(85),
  }
}

function makeDraftIndex(): BookBibleDraftIndex {
  return {
    finalIndex: null,
    nextIndex: 2,
    drafts: [
      {
        index: 1,
        status: 'audited',
        createdAt: '2026-06-15T00:00:00.000Z',
        auditPassed: true,
        auditTotalScore: 85,
        activeRevision: 2,
        revisionCount: 2,
      },
    ],
  }
}

function unsubscribe(): void {}

function installMusesMocks(draft: BookBibleDraftWithDiff) {
  window.muses = {
    pipeline: {
      listBookBibleDrafts: vi.fn(async () => makeDraftIndex()),
      readBookBibleDraft: vi.fn(async () => draft),
      readWorkingSidecar: vi.fn(async () => null),
      streamArchitectCycle: vi.fn(),
      resumeArchitect: vi.fn(),
      discardGeneratingDraft: vi.fn(),
      saveManualBookBibleEdit: vi.fn(),
      requestRevisionReaudit: vi.fn(),
      reauditDraft: vi.fn(),
      setBookBibleFinal: vi.fn(),
      discardWorkingSidecar: vi.fn(),
      runBookBibleMarker: vi.fn(),
      startBookBibleRevisionStream: vi.fn(),
      startBookBibleBatchRevision: vi.fn(),
      stopBookBibleRevisionStream: vi.fn(),
      acceptBookBibleRevision: vi.fn(),
    },
    events: {
      onRunEnded: vi.fn(() => unsubscribe),
      onBookBibleDraftCreated: vi.fn(() => unsubscribe),
      onBookBibleSectionCompleted: vi.fn(() => unsubscribe),
      onBookBibleRevisionDelta: vi.fn(() => unsubscribe),
      onBookBibleRevisionDone: vi.fn(() => unsubscribe),
      onBookBibleDraftAudited: vi.fn(() => unsubscribe),
      onBookBibleFinalSet: vi.fn(() => unsubscribe),
      onBookBibleDraftDeleted: vi.fn(() => unsubscribe),
      onBookBibleMarkerUpdated: vi.fn(() => unsubscribe),
    },
  } as unknown as Window['muses']
}

async function flushEffects(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  window.IntersectionObserver = MockIntersectionObserver
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  window.muses = originalMuses
  vi.restoreAllMocks()
})

describe('ArchitectWorkshop revision switching', () => {
  it('keeps the selected same-draft revision after sync effects settle', async () => {
    installMusesMocks(makeDraft())

    render(
      <ArchitectWorkshop
        bookId="book-1"
        bookTitle="Test Book"
      />,
    )

    await screen.findByText('V2 story active')
    fireEvent.focus(screen.getByRole('tab', { name: /草稿 1/ }))
    await userEvent.click(await screen.findByRole('button', { name: /v1/ }))
    await flushEffects()

    await waitFor(() => {
      expect(screen.getByText('V1 story selected')).toBeInTheDocument()
      expect(screen.queryByText('V2 story active')).not.toBeInTheDocument()
    })
  })
})
