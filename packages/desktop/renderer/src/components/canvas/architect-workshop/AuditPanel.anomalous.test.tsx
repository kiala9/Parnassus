// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, type ReactNode } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  BookBibleDraftEditableContent,
  BookBibleDraftEditableContentV2,
  BookBibleDraftWithDiff,
  MarkerIssue,
  MarkerResult,
} from '../../../../../shared/ipc-contract'
import { AuditPanel } from './AuditPanel'
import {
  initialMarkerRevisionState,
  type MarkerRevisionState,
} from './marker-revision-reducer'
import { MarkerRevisionProvider, useMarkerRevision } from './MarkerRevisionContext'

// AuditPanel uses useOptionalMarkerRevision from the real context module.
// For action capture we wrap the real provider and spy dispatch by replacing
// the module path is unnecessary — we use a thin capturing provider that
// mirrors MarkerRevisionProvider and is installed via the same context...
// which is private. So we spy via state after actions:
// - SCROLL_TO_ISSUE sets selectedIssueId + scrollRequest
// - TOGGLE_CHECKED mutates checked.ids

const v1Content: BookBibleDraftEditableContent = {
  storyFrame: '世界',
  volumeMap: '卷纲',
  roles: '角色正文',
  bookRules: '规则正文',
  pendingHooks: '伏笔',
}

const v2Content: BookBibleDraftEditableContentV2 = {
  schemaVersion: 2,
  story_frame: '世界 v2',
  volume_map: '卷纲 v2',
  codex_entries: [],
  pending_hooks: '伏笔 v2',
}

const rolesIssue: MarkerIssue = {
  id: 'roles-orphan-1',
  dimension: '角色区分度',
  severity: 'warn',
  section: 'roles',
  evidence: '角色正文',
  description: '角色区分不足',
  suggestion: '补全动机',
  anchor: { matchQuality: 'exact', charStart: 0, charEnd: 4 },
}

function makeDraft(
  content: BookBibleDraftEditableContent,
  issues: readonly MarkerIssue[],
): BookBibleDraftWithDiff {
  const auditReport = {
    passed: false,
    totalScore: 70,
    dimensions: [
      { name: '角色区分度', score: 55, feedback: '角色需区分。' },
    ],
    overallFeedback: 'anomalous gate regression.',
  }
  const markerResult: MarkerResult = {
    issues: [...issues],
    runId: 'marker-run',
    generatedAt: '2026-07-22T00:00:00.000Z',
    model: 'test',
    provider: 'test',
    promptRef: 'test',
    markerStatus: 'complete',
  }
  return {
    index: 1,
    status: 'audited',
    createdAt: '2026-07-22T00:00:00.000Z',
    activeRevision: 1,
    revisions: [{
      version: 1,
      label: '初稿',
      content,
      createdAt: '2026-07-22T00:00:00.000Z',
      source: 'architect',
      auditReport,
      markerResult,
    }],
    architectOutput: content,
    auditReport,
  }
}

function LoadMarkers({
  children,
  issues,
}: {
  children: ReactNode
  issues: readonly MarkerIssue[]
}) {
  const { dispatch } = useMarkerRevision()
  useEffect(() => {
    const issueStates = Object.fromEntries(
      issues.map((issue) => [issue.id, 'open' as const]),
    )
    dispatch({
      type: 'MARKERS_LOADED',
      draftIndex: 1,
      revision: 1,
      markerResult: {
        issues: [...issues],
        runId: 'marker-run',
        generatedAt: '2026-07-22T00:00:00.000Z',
        model: 'test',
        provider: 'test',
        promptRef: 'test',
        markerStatus: 'complete',
      },
      issueStates,
    })
  }, [dispatch, issues])
  return <>{children}</>
}

function MarkerStateProbe({
  onState,
}: {
  onState: (state: MarkerRevisionState) => void
}) {
  const { state } = useMarkerRevision()
  useEffect(() => {
    onState(state)
  }, [state, onState])
  return null
}

afterEach(cleanup)

describe('AuditPanel V2 anomalous roles/bookRules gates', () => {
  async function expandRolesDimension() {
    const dim = await screen.findByRole('button', { name: /角色区分度/i })
    if (dim.getAttribute('aria-expanded') !== 'true') {
      await userEvent.click(dim)
    }
  }

  it('V2: compact roles issue does not SCROLL and has no checkbox', async () => {
    let latest: MarkerRevisionState = initialMarkerRevisionState
    const draft = makeDraft(v2Content, [rolesIssue])

    render(
      <MarkerRevisionProvider>
        <LoadMarkers issues={[rolesIssue]}>
          <MarkerStateProbe onState={(s) => {
            latest = s
          }}
          />
          <AuditPanel
            draft={draft}
            activeRevision={1}
            running={false}
            runningLabel={null}
            bookId="book-1"
            liveEditable={v2Content}
          />
        </LoadMarkers>
      </MarkerRevisionProvider>,
    )

    await expandRolesDimension()
    await waitFor(() => {
      expect(screen.getByText('异常审计段 · 不可定位')).toBeInTheDocument()
    })
    expect(screen.queryByRole('checkbox')).toBeNull()

    const card = screen.getByRole('button', { name: /角色区分不足/i })
    expect(card).toBeDisabled()
    await userEvent.click(card)

    expect(latest.mode).toBe('loaded')
    if (latest.mode === 'loaded') {
      expect(latest.scrollRequest).toBeNull()
      expect(latest.selectedIssueId).toBeNull()
      expect(latest.checked.ids).toEqual([])
    }
  })

  it('V1: compact roles issue still allows locate and checkbox', async () => {
    let latest: MarkerRevisionState = initialMarkerRevisionState
    const draft = makeDraft(v1Content, [rolesIssue])

    render(
      <MarkerRevisionProvider>
        <LoadMarkers issues={[rolesIssue]}>
          <MarkerStateProbe onState={(s) => {
            latest = s
          }}
          />
          <AuditPanel
            draft={draft}
            activeRevision={1}
            running={false}
            runningLabel={null}
            bookId="book-1"
            liveEditable={v1Content}
          />
        </LoadMarkers>
      </MarkerRevisionProvider>,
    )

    await expandRolesDimension()
    expect(screen.queryByText('异常审计段 · 不可定位')).toBeNull()
    const card = await screen.findByRole('button', { name: /角色区分不足/i })
    expect(card).not.toBeDisabled()
    expect(screen.getByRole('checkbox')).toBeInTheDocument()

    await userEvent.click(card)
    await waitFor(() => {
      expect(latest.mode).toBe('loaded')
      if (latest.mode === 'loaded') {
        expect(latest.selectedIssueId).toBe(rolesIssue.id)
        expect(latest.scrollRequest?.issueId).toBe(rolesIssue.id)
      }
    })

    await userEvent.click(screen.getByRole('checkbox'))
    await waitFor(() => {
      expect(latest.mode).toBe('loaded')
      if (latest.mode === 'loaded') {
        expect(latest.checked.ids).toContain(rolesIssue.id)
      }
    })
  })

  it('prefers live V1 over a later V2 architectOutput (does not false-positive anomalous)', async () => {
    // draft.architectOutput is V2 but liveEditable is V1 — first-available must be V1.
    const draft = makeDraft(v2Content, [rolesIssue])
    draft.architectOutput = v2Content
    draft.revisions = (draft.revisions ?? []).map((revision) => ({
      ...revision,
      content: v1Content,
    }))

    render(
      <MarkerRevisionProvider>
        <LoadMarkers issues={[rolesIssue]}>
          <AuditPanel
            draft={draft}
            activeRevision={1}
            running={false}
            runningLabel={null}
            bookId="book-1"
            liveEditable={v1Content}
          />
        </LoadMarkers>
      </MarkerRevisionProvider>,
    )

    await expandRolesDimension()
    expect(screen.queryByText('异常审计段 · 不可定位')).toBeNull()
    const card = await screen.findByRole('button', { name: /角色区分不足/i })
    expect(card).not.toBeDisabled()
    expect(screen.getByRole('checkbox')).toBeInTheDocument()
  })
})
