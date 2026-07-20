import { useMemo, useState, useCallback } from 'react'
import { useContinuityNotifications } from '../../../hooks/use-continuity-notifications.js'
import { useOutlinerRunCtx } from '../outline-workshop/OutlinerRunContext.js'
import { useAllRunGates } from '../../../contexts/run-gate-store.js'
import { useRuns } from '../../../hooks/use-runs.js'
import { useLiveRuns } from '../../../hooks/use-live-runs.js'
import { resolveRunReviewEntry } from '../../../utils/resolve-run-review-entry.js'
import {
  sortNotificationItemsByPriority,
  type NotificationItem,
  type NotificationActionContext,
} from './notification-types.js'
import { useCodexSeedNotification } from './codex-seed-notification-context.js'
import { useCodexProposalNotification } from './codex-proposal-notification-context.js'

export function useNotificationFeed(options?: { onOpenWorkshop?: () => void }) {
  const {
    pendingIntervalSuggestions,
    resolveIntervalSuggestion,
  } = useContinuityNotifications()
  const { pendingProposals, requestOpenProposal } = useOutlinerRunCtx()
  const runGates = useAllRunGates()
  const { runs } = useRuns()
  const { runs: liveRuns } = useLiveRuns()
  const {
    bookId: seedBookId,
    status: seedStatus,
    visible: seedVisible,
    requestSeedImport,
    dismissSeedLater,
  } = useCodexSeedNotification()
  const { reviewableProposals } = useCodexProposalNotification()

  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null)

  const requestOpenRunReview = useCallback(
    (runId: string, focus?: 'revise' | 'continuity' | 'story-conflict') => {
      const entry = resolveRunReviewEntry(runId, runs, liveRuns)
      if (!entry) {
        console.warn(`[console] no chapter for run ${runId}; not opening run-tab (Ship 3: open console status)`)
        return
      }
      window.dispatchEvent(
        new CustomEvent('parnassus:open-run', {
          detail: { ...entry, ...(focus ? { focus } : {}) },
        }),
      )
    },
    [runs, liveRuns],
  )

  const requestOpenCodexReview = useCallback((proposalId: string, bookId: string) => {
    window.dispatchEvent(
      new CustomEvent('parnassus:open-codex-proposal', {
        detail: { proposalId, bookId },
      }),
    )
  }, [])

  const actionContext: NotificationActionContext = useMemo(
    () => ({
      resolveIntervalSuggestion: async (suggestion, action) => {
        setMessage(null)
        try {
          await resolveIntervalSuggestion(suggestion, action)
          if (action === 'accept') {
            setMessage({ text: '已为本书调大审计间隔', type: 'success' })
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e)
          setMessage({ text: `建议处理失败: ${msg}`, type: 'error' })
        }
      },
      requestOpenProposal,
      requestOpenRunReview,
      requestOpenCodexReview,
      requestSeedImport: async () => {
        setMessage(null)
        try {
          await requestSeedImport()
          setMessage({ text: '已按当前进度导入秘典', type: 'success' })
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e)
          setMessage({ text: `导入失败: ${msg}`, type: 'error' })
          throw e
        }
      },
      dismissSeedImport: dismissSeedLater,
      ...(options?.onOpenWorkshop ? { onOpenWorkshop: options.onOpenWorkshop } : {}),
    }),
    [
      resolveIntervalSuggestion,
      requestOpenProposal,
      options?.onOpenWorkshop,
      requestOpenRunReview,
      requestOpenCodexReview,
      requestSeedImport,
      dismissSeedLater,
    ],
  )

  const items = useMemo<NotificationItem[]>(() => {
    const list: NotificationItem[] = []

    for (const p of pendingProposals) {
      list.push({
        id: `prop-${p.id}`,
        kind: 'outline-proposal',
        createdAt: p.createdAt || new Date().toISOString(),
        data: p,
      })
    }

    for (const proposal of reviewableProposals) {
      list.push({
        id: `codex-proposal-${proposal.id}`,
        kind: 'codex-proposal-review',
        createdAt: proposal.createdAt || new Date().toISOString(),
        data: proposal,
      })
    }

    for (const s of pendingIntervalSuggestions) {
      list.push({
        id: s.id,
        kind: 'continuity-interval-suggestion',
        createdAt: s.createdAt || new Date().toISOString(),
        data: s,
      })
    }

    for (const gateState of runGates) {
      if (!gateState.runId || typeof gateState.chapter !== 'number') continue
      const runId = gateState.runId
      const chapter = gateState.chapter

      if (gateState.reviseGate) {
        list.push({
          id: `gate-revise-${runId}`,
          kind: 'revise-gate',
          createdAt: new Date().toISOString(),
          data: {
            runId,
            chapter,
            blockCount: gateState.reviseGate.auditReport.severityCounts?.block ?? 0,
          },
        })
      }

      if (gateState.continuityGate) {
        const review = gateState.continuityGate.pending as { issues?: unknown[]; acceptances?: unknown[] } | null
        const issues = review?.issues ?? []
        const acceptances = review?.acceptances ?? []
        const delegatedIds = new Set(gateState.continuityGate.delegatedContinuityIssueIds ?? [])
        const acceptedIds = new Set(
          acceptances
            .map((a) => (a && typeof a === 'object' && 'issueId' in a ? String(a.issueId) : ''))
            .filter(Boolean),
        )
        const blockingIssues = issues.filter(
          (i) => i && typeof i === 'object' && 'severity' in i && i.severity !== 'info',
        )
        const pendingCount = blockingIssues.filter(
          (i) => i && typeof i === 'object' && 'id' in i && !acceptedIds.has(String(i.id)) && !delegatedIds.has(String(i.id)),
        ).length

        list.push({
          id: `gate-continuity-${runId}`,
          kind: 'continuity-gate',
          createdAt: new Date().toISOString(),
          data: {
            runId,
            chapter,
            pendingCount,
          },
        })
      }

      if (gateState.storyConflictWarnings && gateState.storyConflictWarnings.length > 0) {
        list.push({
          id: `gate-conflict-${runId}`,
          kind: 'story-conflict',
          createdAt: new Date().toISOString(),
          data: {
            runId,
            chapter,
            warningCount: gateState.storyConflictWarnings.length,
          },
        })
      }
    }

    // P9·SEED — pending iff status === 'eligible' and not Later-hidden for this open
    if (seedVisible && seedBookId && seedStatus) {
      const data: import('./notification-types.js').CodexSeedImportData = {
        bookId: seedBookId,
        create: seedStatus.counts.create,
        patchMissing: seedStatus.counts.patchMissing,
        alreadyCovered: seedStatus.counts.alreadyCovered,
        candidates: seedStatus.counts.candidates,
      }
      list.push({
        id: `codex-seed-import-${seedBookId}`,
        kind: 'codex-seed-import',
        createdAt: new Date().toISOString(),
        data,
      })
    }

    return sortNotificationItemsByPriority(list)
  }, [
    pendingProposals,
    reviewableProposals,
    pendingIntervalSuggestions,
    runGates,
    seedVisible,
    seedBookId,
    seedStatus,
  ])

  const onActionError = useCallback((item: NotificationItem, actionId: string, err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err)
    setMessage({ text: `操作失败: ${msg}`, type: 'error' })
  }, [])

  return {
    items,
    /** Unread = pending notification count for Pipeline/Console nonintrusive badge. */
    unreadCount: items.length,
    actionContext,
    message,
    setMessage,
    onActionError,
  }
}
