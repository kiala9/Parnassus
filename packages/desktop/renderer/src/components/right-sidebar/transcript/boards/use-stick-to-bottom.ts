/**
 * useStickToBottom — TBO Ship 2 B9: per-board terminal-tail follow.
 *
 * One instance per BoardStrip pane (panes never unmount, so per-board memory
 * is the three hook instances). Distance-threshold semantics, no
 * programmatic-scroll flag (review NIT-3): our own writes always land at
 * dist≈0, so they can never falsely detach; any user scroll — wheel,
 * scrollbar drag, keyboard — funnels through onScroll and detaches past
 * DETACH_AT_PX. Scrolling back under REATTACH_AT_PX re-engages, as does the
 * 「跟随直播」pill via follow().
 *
 * Content arrival is rAF-coalesced: many notifies per frame produce a single
 * scrollTop write, and the frame callback re-checks the follow flag so a
 * detach mid-frame cancels the pending write (focus is never stolen).
 *
 * Distinct from the trailing-row 「回到直播」 button — that is the
 * cross-board camera entry back to the live board; this is vertical scroll
 * follow inside one pane.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'

export const DETACH_AT_PX = 24
export const REATTACH_AT_PX = 4

export interface StickToBottom {
  following: boolean
  /** Pill click: re-engage and snap to the bottom. */
  follow: () => void
  /** Wire to the pane's onScroll. */
  onScroll: () => void
  /** Call when the pane's board content grew. */
  notifyContent: () => void
}

export function useStickToBottom(
  paneRef: RefObject<HTMLElement | null>,
  opts: { enabled: boolean },
): StickToBottom {
  const [following, setFollowing] = useState(true)
  const followingRef = useRef(true)
  const enabledRef = useRef(opts.enabled)
  const rafPending = useRef(false)
  enabledRef.current = opts.enabled

  const setFollow = useCallback((value: boolean): void => {
    followingRef.current = value
    setFollowing(value)
  }, [])

  const notifyContent = useCallback((): void => {
    if (!enabledRef.current || !followingRef.current) return
    if (rafPending.current) return
    rafPending.current = true
    requestAnimationFrame(() => {
      rafPending.current = false
      if (!enabledRef.current || !followingRef.current) return
      const el = paneRef.current
      if (el) el.scrollTop = el.scrollHeight
    })
  }, [paneRef])

  const onScroll = useCallback((): void => {
    if (!enabledRef.current) return
    const el = paneRef.current
    if (!el) return
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight
    if (dist > DETACH_AT_PX) {
      if (followingRef.current) setFollow(false)
    } else if (dist < REATTACH_AT_PX) {
      if (!followingRef.current) setFollow(true)
    }
  }, [paneRef, setFollow])

  const follow = useCallback((): void => {
    setFollow(true)
    const el = paneRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [paneRef, setFollow])

  // A run going live again (enabled flipping on) restarts in follow mode.
  useEffect(() => {
    if (opts.enabled) setFollow(true)
  }, [opts.enabled, setFollow])

  return { following, follow, onScroll, notifyContent }
}
