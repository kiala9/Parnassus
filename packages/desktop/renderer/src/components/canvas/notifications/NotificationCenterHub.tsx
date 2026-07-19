import { useState, useCallback, type ReactNode } from 'react'
import type {
  NotificationItem,
  NotificationAction,
  NotificationTypeHandler,
  NotificationContent,
  NotificationActionContext,
} from './notification-types.js'

export interface NotificationCenterHubProps {
  readonly items: ReadonlyArray<NotificationItem>
  readonly handlers: Record<string, NotificationTypeHandler>
  readonly actionContext: NotificationActionContext
  readonly onActionError?: (
    item: NotificationItem,
    actionId: string,
    err: unknown,
  ) => void
}

export function NotificationCenterHub({
  items,
  handlers,
  actionContext,
  onActionError,
}: NotificationCenterHubProps) {
  const [busyMap, setBusyMap] = useState<Map<string, Set<string>>>(new Map())
  const [errorMap, setErrorMap] = useState<Map<string, string>>(new Map())

  const runAction = useCallback(
    async (item: NotificationItem, action: NotificationAction) => {
      const key = item.id
      setBusyMap((prev) => {
        const next = new Map(prev)
        const set = next.get(key) ?? new Set<string>()
        set.add(action.id)
        next.set(key, set)
        return next
      })
      setErrorMap((prev) => {
        const next = new Map(prev)
        next.delete(key)
        return next
      })
      try {
        await action.onClick(item)
      } catch (err: unknown) {
        onActionError?.(item, action.id, err)
        setErrorMap((prev) => {
          const next = new Map(prev)
          next.set(key, err instanceof Error ? err.message : String(err))
          return next
        })
      } finally {
        setBusyMap((prev) => {
          const next = new Map(prev)
          const set = next.get(key)
          if (set) {
            set.delete(action.id)
            if (set.size === 0) next.delete(key)
          }
          return next
        })
      }
    },
    [onActionError],
  )

  // Group by sectionLabel (preserve handler.priority for section order)
  const sections = new Map<
    string,
    { label: string; priority: number; items: NotificationItem[] }
  >()
  for (const item of items) {
    const handler = handlers[item.kind]
    if (!handler) continue
    const key = handler.sectionLabel
    if (!sections.has(key)) {
      sections.set(key, {
        label: handler.sectionLabel,
        priority: handler.priority ?? 0,
        items: [],
      })
    }
    sections.get(key)!.items.push(item)
  }
  const sortedSections = [...sections.values()]
    .map((section) => ({
      ...section,
      items: [...section.items].sort((a, b) => {
        const pa = handlers[a.kind]?.priority ?? 0
        const pb = handlers[b.kind]?.priority ?? 0
        if (pb !== pa) return pb - pa
        return a.createdAt.localeCompare(b.createdAt)
      }),
    }))
    .sort((a, b) => b.priority - a.priority)

  // is-primary = first card in display order (not raw items[0])
  const primaryItemId = sortedSections[0]?.items[0]?.id

  if (items.length === 0) {
    return <p className="ncp-empty">暂无通知</p>
  }

  return (
    <>
      {sortedSections.map((section) => (
        <div key={section.label} className="ncp-section">
          <div className="ncp-section-label">{section.label}</div>
          {section.items.map((item) => {
            const handler = handlers[item.kind]!
            const actions = handler.actions(item, actionContext)
            const itemBusy = busyMap.get(item.id)
            const itemError = errorMap.get(item.id)
            // P9 escape: handler.render overrides the default describe() body
            // for types that need a custom body (e.g. codex diff preview).
            const customBody = handler.render?.(item)
            const content: NotificationContent | null = customBody
              ? null
              : handler.describe(item.data)
            const isFirst = item.id === primaryItemId
            const primaryClass = isFirst ? 'is-primary' : ''
            const toneClass = content?.tone ? `cc-tone-${content.tone}` : ''
            return (
              <div
                key={item.id}
                className={`ncp-item ${toneClass} ${primaryClass}`.trim().replace(/\s+/g, ' ')}
                data-kind={item.kind}
              >
                {customBody != null ? (
                  <div className="ncp-item-custom">{customBody}</div>
                ) : (
                  <>
                    <div className="ncp-item-main">
                      {content!.icon != null && (
                        <span className="ncp-item-icon">{content!.icon}</span>
                      )}
                      <div className="ncp-item-text">
                        <span className="ncp-item-title">{content!.title}</span>
                        <span className="ncp-item-desc">{content!.description}</span>
                        {content!.badges && content!.badges.length > 0 && (
                          <div className="ncp-item-badges">
                            {content!.badges.map((b) => (
                              <span
                                key={b.label}
                                className={`ncp-badge ncp-badge-${b.tone}`}
                              >
                                {b.label}
                              </span>
                            ))}
                          </div>
                        )}
                        {content!.detail}
                        {itemError != null && (
                          <div className="ncp-item-error">{itemError}</div>
                        )}
                      </div>
                    </div>
                  </>
                )}
                <div className="ncp-item-actions">
                  {actions.map((action) => {
                    const isBusy =
                      (itemBusy?.has(action.id) ?? false) ||
                      (action.busy?.(item) ?? false)
                    const isDisabled = action.disabled?.(item) ?? false
                    return (
                      <button
                        key={action.id}
                        type="button"
                        className={
                          action.variant === 'primary'
                            ? 'ow-ncp-action-primary'
                            : 'ow-ncp-action-ghost'
                        }
                        disabled={isBusy || isDisabled}
                        onClick={() => void runAction(item, action)}
                      >
                        {action.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      ))}
    </>
  )
}
