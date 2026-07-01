import React, { useState, useCallback, useEffect } from 'react'
import { useNotificationFeed } from './notifications/use-notification-feed.js'
import { NOTIFICATION_TYPE_HANDLERS } from './notifications/notification-types.js'
import { ConsoleTicket } from './ConsoleTicket'
import { ConsoleRoutingView } from './ConsoleRoutingView'
import type { RunState } from '../../hooks/use-begin-chapter'

export function ConsolePanel({
  onClose,
  runState,
  onAbort,
  view = 'status',
  onOpenRouting,
  onBackToStatus,
}: {
  onClose?: () => void
  runState?: RunState
  onAbort?: () => void
  view?: 'status' | 'routing'
  onOpenRouting?: () => void
  onBackToStatus?: () => void
} = {}) {
  const {
    items,
    actionContext,
    onActionError,
  } = useNotificationFeed()

  const [expanded, setExpanded] = useState(false)
  const [busyMap, setBusyMap] = useState<Map<string, Set<string>>>(new Map())

  const handleToggle = useCallback(() => {
    setExpanded((prev) => !prev)
  }, [])

  // Dismiss ergonomics restored from the old NotificationCenterPanel: Escape or
  // a click outside the panel (but not on the flag trigger) closes the console.
  useEffect(() => {
    if (!onClose) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Element | null
      if (
        !target?.closest('.cc-panel') &&
        !target?.closest('.util-btn-pipeline') &&
        // The console links to the ReviewBoard gate (查看审计 → open-run). Don't
        // dismiss the run surface while the user is handling the gate / transcript
        // in the right sidebar — that's complementary, not "outside".
        !target?.closest('.right-sidebar')
      ) {
        onClose()
      }
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDocClick)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDocClick)
    }
  }, [onClose])

  const runAction = useCallback(
    async (item: any, action: any) => {
      const key = item.id
      setBusyMap((prev) => {
        const next = new Map(prev)
        const set = next.get(key) ?? new Set<string>()
        set.add(action.id)
        next.set(key, set)
        return next
      })
      try {
        await action.onClick(item)
      } catch (err: unknown) {
        onActionError?.(item, action.id, err)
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

  // 放映券 Ticket / blank state — rendered whenever App feeds a runState,
  // independent of the notification stack (Ship 2, additive). ConsoleTicket
  // shows the blank 未有排场 state itself when status === 'idle'.
  const ticket = runState ? (
    <ConsoleTicket
      state={runState}
      onAbort={onAbort ?? (() => {})}
      onOpenRouting={onOpenRouting ?? (() => {})}
    />
  ) : null

  if (view === 'routing') {
    return (
      <div className="cc-panel cc-panel--routing">
        <ConsoleRoutingView onBack={onBackToStatus ?? (() => {})} />
      </div>
    )
  }

  if (items.length === 0) {
    // No notifications: still surface the ticket/blank if there's a run;
    // only fall back to the empty placeholder when there's nothing at all.
    return (
      <div className="cc-panel">
        {ticket ?? <div className="ncp-head-sub">暂无待处理通知</div>}
      </div>
    )
  }

  const isSolo = items.length === 1
  const primaryItem = items[0]!
  const siblingItems = items.slice(1)

  const primaryHandler = NOTIFICATION_TYPE_HANDLERS[primaryItem.kind]
  const primaryContent = primaryHandler ? primaryHandler.describe(primaryItem.data) : null
  const primaryActions = primaryHandler ? primaryHandler.actions(primaryItem, actionContext) : []
  const primaryBusy = busyMap.get(primaryItem.id)

  return (
    <div className="cc-panel">
      <div className={`cc-nstack ${expanded ? 'exp' : ''}`}>
        {/* Primary Card */}
        <div
          className={`cc-ncard is-primary ${primaryContent?.tone ? `cc-tone-${primaryContent.tone}` : ''} ${
            isSolo ? 'is-solo' : ''
          }`}
          data-kind={primaryItem.kind}
          // Dune 灵动岛: the WHOLE primary card toggles — pill (collapsed) ⇄ card
          // (expanded). Click the card to fold back to the pill (mockup: 点首卡折回).
          // Only when a stack exists (a solo card has no pill / no collapse).
          onClick={!isSolo ? handleToggle : undefined}
          style={!isSolo ? { cursor: 'pointer' } : undefined}
        >
          {/* Pill mode (only when not solo, hidden by CSS when expanded).
              Toggle lives on the card wrapper, not here — a handler on both would
              double-fire and cancel out. */}
          {!isSolo && (
            <div className="cc-pill">
              <span className="cc-pdot" />
              <span className="cc-ptxt">
                第 <b>{String(primaryItem.data && typeof primaryItem.data === 'object' && 'chapter' in primaryItem.data ? primaryItem.data.chapter : '')}</b> 章待处理通知
              </span>
              <span className="cc-pcnt">{items.length}</span>
              <span className="cc-pchev" style={{ transform: expanded ? 'rotate(180deg)' : 'none' }}>
                <svg viewBox="0 0 16 16">
                  <polyline points="4,6 8,10 12,6" />
                </svg>
              </span>
            </div>
          )}

          {/* Card mode */}
          <div className="cc-card">
            {primaryContent?.icon && <span className="cc-nico">{primaryContent.icon}</span>}
            <div className="cc-ndiv" />
            <div className="cc-nb">
              <div className="cc-nr1">
                <span className="cc-napp">{primaryHandler?.sectionLabel}</span>
                <span className="cc-ntime">
                  {primaryItem.createdAt ? new Date(primaryItem.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                </span>
              </div>
              <div className="cc-nmsg">
                <b>{primaryContent?.title}</b>
                <div>{primaryContent?.description}</div>
              </div>
              <div className="cc-nactions">
                {primaryActions.map((act) => {
                  const isBusy = (primaryBusy?.has(act.id) ?? false) || (act.busy?.(primaryItem) ?? false)
                  const isDisabled = act.disabled?.(primaryItem) ?? false
                  return (
                    <button
                      key={act.id}
                      type="button"
                      className={`cc-nact ${act.variant === 'primary' ? 'primary' : ''}`}
                      disabled={isBusy || isDisabled}
                      onClick={(e) => {
                        // don't let a CTA click bubble to the card's collapse toggle
                        e.stopPropagation()
                        void runAction(primaryItem, act)
                      }}
                    >
                      {act.label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Sibling Cards */}
        {siblingItems.map((item) => {
          const handler = NOTIFICATION_TYPE_HANDLERS[item.kind]
          const content = handler ? handler.describe(item.data) : null
          const actions = handler ? handler.actions(item, actionContext) : []
          const itemBusy = busyMap.get(item.id)

          return (
            <div
              key={item.id}
              className={`cc-ncard is-sib ${content?.tone ? `cc-tone-${content.tone}` : ''}`}
              data-kind={item.kind}
            >
              <div className="cc-card">
                {content?.icon && <span className="cc-nico">{content.icon}</span>}
                <div className="cc-ndiv" />
                <div className="cc-nb">
                  <div className="cc-nr1">
                    <span className="cc-napp">{handler?.sectionLabel}</span>
                    <span className="cc-ntime">
                      {item.createdAt ? new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                    </span>
                  </div>
                  <div className="cc-nmsg">
                    <b>{content?.title}</b>
                    <div>{content?.description}</div>
                  </div>
                  <div className="cc-nactions">
                    {actions.map((act) => {
                      const isBusy = (itemBusy?.has(act.id) ?? false) || (act.busy?.(item) ?? false)
                      const isDisabled = act.disabled?.(item) ?? false
                      return (
                        <button
                          key={act.id}
                          type="button"
                          className={`cc-nact ${act.variant === 'primary' ? 'primary' : ''}`}
                          disabled={isBusy || isDisabled}
                          onClick={() => void runAction(item, act)}
                        >
                          {act.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            </div>
          )
        })}
      </div>
      {ticket}
    </div>
  )
}
