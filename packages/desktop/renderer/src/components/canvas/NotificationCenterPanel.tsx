import { useEffect } from 'react'
import { IconX } from '../icons.js'
import { NotificationCenterHub } from './notifications/NotificationCenterHub.js'
import { NOTIFICATION_TYPE_HANDLERS } from './notifications/notification-types.js'
import { useNotificationFeed } from './notifications/use-notification-feed.js'

export interface NotificationCenterPanelProps {
  readonly onClose: () => void
  readonly onOpenWorkshop: () => void
}

export function NotificationCenterPanel({
  onClose,
  onOpenWorkshop,
}: NotificationCenterPanelProps) {
  const {
    items,
    actionContext,
    message,
    onActionError,
  } = useNotificationFeed({ onOpenWorkshop })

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
          onActionError={onActionError}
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