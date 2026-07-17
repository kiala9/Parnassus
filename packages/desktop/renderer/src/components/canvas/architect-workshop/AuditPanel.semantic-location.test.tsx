// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import {
  serializeVolumeMapDocument,
  stableContentHash,
} from '@muses/writing-formats'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, type ReactNode } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  BookBibleDraftEditableContent,
  BookBibleDraftWithDiff,
  MarkerIssue,
  MarkerResult,
} from '../../../../../shared/ipc-contract'
import { AuditPanel } from './AuditPanel'
import {
  MarkerRevisionProvider,
  useMarkerRevision,
} from './MarkerRevisionContext'
import { SEMANTIC_LOCATION_CONTENT_CHANGED } from './semantic-marker-target'

const originalVolume = serializeVolumeMapDocument({
  volumes: [{
    id: 'V001',
    title: '第一卷',
    theme: '主题',
    emotionalArc: '弧',
    objective: '目标',
    keyResults: ['甲关键结果', '乙关键结果'],
    bridgePromise: '桥',
    irreversibleEvent: '不可逆',
  }],
  pacingPrinciples: ['节奏一'],
})

const rewrittenVolume = serializeVolumeMapDocument({
  volumes: [{
    id: 'V001',
    title: '第一卷',
    theme: '主题',
    emotionalArc: '弧',
    objective: '目标',
    keyResults: ['甲关键结果-改写', '乙关键结果'],
    bridgePromise: '桥',
    irreversibleEvent: '不可逆',
  }],
  pacingPrinciples: ['节奏一'],
})

const baseContent: BookBibleDraftEditableContent = {
  storyFrame: '世界',
  volumeMap: originalVolume,
  roles: '角色',
  bookRules: '规则',
  pendingHooks: '伏笔',
}

const liveContent: BookBibleDraftEditableContent = {
  ...baseContent,
  volumeMap: rewrittenVolume,
}

const siblingIssue: MarkerIssue = {
  id: 'kr-sibling',
  dimension: '卷纲',
  severity: 'warn',
  section: 'volumeMap',
  evidence: '乙的模糊非exact证据',
  description: 'sibling 仍应可定位',
  suggestion: 'fix',
  anchor: { matchQuality: 'exact', charStart: 0, charEnd: 1 },
  semanticTargetAvailable: true,
  semanticTarget: {
    section: 'volume_map',
    volumeId: 'V001',
    list: 'keyResults',
    index: 1,
  },
  semanticSourceHash: stableContentHash(originalVolume),
}

const markerResult: MarkerResult = {
  issues: [siblingIssue],
  runId: 'marker-run',
  generatedAt: '2026-07-17T00:00:00.000Z',
  model: 'test',
  provider: 'test',
  promptRef: 'test',
  markerStatus: 'complete',
}

function makeDraft(): BookBibleDraftWithDiff {
  const auditReport = {
    passed: false,
    totalScore: 70,
    dimensions: [
      { name: '卷纲', score: 60, feedback: '关键结果需收紧。' },
    ],
    overallFeedback: '卷纲 sibling 定位回归。',
  }
  return {
    index: 1,
    status: 'audited',
    createdAt: '2026-07-17T00:00:00.000Z',
    activeRevision: 1,
    revisions: [{
      version: 1,
      label: '初稿',
      content: baseContent,
      createdAt: '2026-07-17T00:00:00.000Z',
      source: 'architect',
      auditReport,
      markerResult,
    }],
    architectOutput: baseContent,
    auditReport,
  }
}

function LoadMarkers({ children }: { children: ReactNode }) {
  const { dispatch } = useMarkerRevision()
  useEffect(() => {
    dispatch({
      type: 'MARKERS_LOADED',
      draftIndex: 1,
      revision: 1,
      markerResult,
      issueStates: { [siblingIssue.id]: 'open' },
    })
  }, [dispatch])
  return <>{children}</>
}

afterEach(cleanup)

describe('AuditPanel semantic markerSource wiring', () => {
  async function expandVolumeDimension() {
    const dim = await screen.findByRole('button', { name: /卷纲/i })
    if (dim.getAttribute('aria-expanded') !== 'true') {
      await userEvent.click(dim)
    }
  }

  it('remints unchanged KR sibling with markerSourceEditable so select stays enabled', async () => {
    render(
      <MarkerRevisionProvider>
        <LoadMarkers>
          <AuditPanel
            draft={makeDraft()}
            activeRevision={1}
            running={false}
            runningLabel={null}
            bookId="book-1"
            liveEditable={liveContent}
            markerSourceEditable={baseContent}
          />
        </LoadMarkers>
      </MarkerRevisionProvider>,
    )

    await expandVolumeDimension()
    const select = await screen.findByRole('button', { name: /sibling 仍应可定位/i })
    expect(screen.queryByText(SEMANTIC_LOCATION_CONTENT_CHANGED)).toBeNull()
    expect(select).not.toBeDisabled()
    await userEvent.click(select)
  })

  it('fail-closes when markerSourceEditable hash drifts from issue provenance', async () => {
    render(
      <MarkerRevisionProvider>
        <LoadMarkers>
          <AuditPanel
            draft={makeDraft()}
            activeRevision={1}
            running={false}
            runningLabel={null}
            bookId="book-1"
            liveEditable={liveContent}
            // Untrusted: hash(live) !== issue.semanticSourceHash
            markerSourceEditable={liveContent}
          />
        </LoadMarkers>
      </MarkerRevisionProvider>,
    )

    await expandVolumeDimension()
    await waitFor(() => {
      expect(screen.getByText(SEMANTIC_LOCATION_CONTENT_CHANGED)).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: /sibling 仍应可定位/i })).toBeDisabled()
  })
})
