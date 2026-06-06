import { useEffect, useState } from 'react'
import { IconTrending, IconX } from '../icons'
import { useContinuityNotifications } from '../../hooks/use-continuity-notifications'

export interface NotificationCenterPanelProps {
  onClose: () => void
}

export function NotificationCenterPanel({ onClose }: NotificationCenterPanelProps) {
  const {
    pendingIntervalSuggestions,
    pendingCount,
    resolvingSuggestionId,
    resolveIntervalSuggestion,
  } = useContinuityNotifications()
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element | null
      if (!target?.closest('.notification-center-popover') && !target?.closest('.util-btn-pipeline')) {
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

  const handleResolve = async (
    suggestionId: string,
    action: 'accept' | 'dismiss',
  ) => {
    const suggestion = pendingIntervalSuggestions.find((item) => item.id === suggestionId)
    if (!suggestion) return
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
  }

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
            {pendingCount > 0 ? `${pendingCount} 条待处理` : '暂无待处理通知'}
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
        {pendingIntervalSuggestions.length === 0 ? (
          <p className="ncp-empty">暂无通知</p>
        ) : (
          pendingIntervalSuggestions.map((suggestion) => (
            <div key={suggestion.id} className="cag-interval-suggestion ncp-item">
              <div className="cag-interval-suggestion-main">
                <IconTrending size={14} aria-hidden="true" className="cag-interval-suggestion-icon" />
                <div className="cag-interval-suggestion-text">
                  <span className="cag-interval-suggestion-title">
                    本书连续 {suggestion.triggerPasses} 次通过连续性审计
                  </span>
                  <span className="cag-interval-suggestion-desc">
                    可将本书审计间隔从 {suggestion.currentIntervalChapters} 章调至 {suggestion.suggestedIntervalChapters} 章，减少长上下文审计消耗。
                  </span>
                </div>
              </div>
              <div className="cag-interval-suggestion-actions">
                <button
                  type="button"
                  className="settings-btn-primary"
                  disabled={resolvingSuggestionId === suggestion.id}
                  onClick={() => void handleResolve(suggestion.id, 'accept')}
                >
                  允许
                </button>
                <button
                  type="button"
                  className="settings-btn-ghost"
                  disabled={resolvingSuggestionId === suggestion.id}
                  onClick={() => void handleResolve(suggestion.id, 'dismiss')}
                >
                  忽略
                </button>
              </div>
            </div>
          ))
        )}

        {message && (
          <div className={`cag-toast ${message.type}`} role="status" aria-live="polite">
            {message.text}
          </div>
        )}
      </div>
    </div>
  )
}
