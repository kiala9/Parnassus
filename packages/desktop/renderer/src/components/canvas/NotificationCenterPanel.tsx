import { useEffect, useMemo, useState } from 'react'
import { IconX } from '../icons'
import { useContinuityNotifications } from '../../hooks/use-continuity-notifications'
import { useOutlinerRunCtx } from './outline-workshop/OutlinerRunContext.js'
import { NotificationCenterHub } from './notifications/NotificationCenterHub.js'
import {
  NOTIFICATION_TYPE_HANDLERS,
  type NotificationActionContext,
  type NotificationItem,
} from './notifications/notification-types.js'
import type {
  ContinuityIntervalSuggestion,
  OutlinerProposal,
} from '@muses/writing-contracts'

export interface NotificationCenterPanelProps {
  onClose: () => void
  onOpenWorkshop: () => void
}

export function NotificationCenterPanel({
  onClose,
  onOpenWorkshop,
}: NotificationCenterPanelProps) {
  const {
    pendingIntervalSuggestions,
    pendingCount,
    resolveIntervalSuggestion,
  } = useContinuityNotifications()
  const { pendingProposals, requestOpenProposal } = useOutlinerRunCtx()
  const [message, setMessage] = useState<{
    text: string
    type: 'success' | 'error'
  } | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element | null
      if (
        !target?.closest('.notification-center-popover') &&
        !target?.closest('.util-btn-pipeline')
      ) {
        onClose()
      }
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onClick)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onClick)
    }
  }, [onClose])

  // Build the action context that handlers read from (halo Q1/a — registry
  // is the single insertion point, NC builds ctx once, all handlers use it).
  const actionContext: NotificationActionContext = useMemo(
    () => ({
      resolveIntervalSuggestion: async (
        suggestion: ContinuityIntervalSuggestion,
        action: 'accept' | 'dismiss',
      ) => {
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
      onOpenWorkshop,
    }),
    [resolveIntervalSuggestion, requestOpenProposal, onOpenWorkshop],
  )

  // Aggregate all notification items: continuity + outline proposals.
  const items = useMemo<NotificationItem[]>(() => {
    const continuityItems: NotificationItem[] = pendingIntervalSuggestions.map(
      (s) => ({
        id: s.id,
        kind: 'continuity-interval-suggestion',
        createdAt: s.createdAt,
        data: s,
      }),
    )
    const outlineItems: NotificationItem[] = pendingProposals.map(
      (p: OutlinerProposal) => ({
        id: `prop-${p.id}`,
        kind: 'outline-proposal',
        createdAt: p.createdAt,
        data: p,
      }),
    )
    return [...outlineItems, ...continuityItems]
  }, [pendingIntervalSuggestions, pendingProposals])

  const handleActionError = (_item: NotificationItem, _actionId: string, err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err)
    setMessage({ text: `操作失败: ${msg}`, type: 'error' })
  }

  const totalCount = items.length

  return (
    <div
      className="notification-center-popover"
      role="dialog"
      aria-label="通知中心"
    >
      <header className="ncp-head">
        <div className="ncp-head-titles">
          <div className="ncp-head-title">通知中心</div>
          <div className="ncp-head-sub">
            {totalCount > 0 ? `${totalCount} 条待处理` : '暂无待处理通知'}
          </div>
        </div>
        <button
          type="button"
          className="ncp-close"
          onClick={onClose}
          aria-label="关闭通知中心"
        >
          <IconX size={13} />
        </button>
      </header>

      <div className="ncp-body">
        <NotificationCenterHub
          items={items}
          handlers={NOTIFICATION_TYPE_HANDLERS}
          actionContext={actionContext}
          onActionError={handleActionError}
        />

        {message && (
          <div className={`cag-toast ${message.type}`} role="status" aria-live="polite">
            {message.text}
          </div>
        )}
      </div>
    </div>
  )
}