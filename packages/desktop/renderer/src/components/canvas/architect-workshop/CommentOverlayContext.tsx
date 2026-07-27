import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
  type WheelEvent,
} from 'react'
import { createPortal } from 'react-dom'
import type { WorkshopSectionField } from './workshop-section'

export type FloatingCommentSection = Extract<
  WorkshopSectionField,
  'storyFrame' | 'bookRules' | 'pendingHooks' | 'volumeMap'
>

export interface CommentOverlayAnchor {
  issueId: string
  section: FloatingCommentSection
  validityToken: string
  renderCard: () => ReactNode
  getFragments: () => readonly DOMRect[]
  getScrollOwner: () => HTMLElement | null
  scrollLocallyIntoView: () => void
}

interface CommentOverlayApi {
  registerAnchor: (anchor: CommentOverlayAnchor) => () => void
  enterAnchor: (issueId: string, pointerY: number) => void
  leaveAnchor: (issueId: string) => void
  openFromRail: (issueId: string) => void
  invalidateIssue: (issueId: string) => void
}

interface VisiblePanel {
  issueId: string
  generation: number
  source: 'anchor' | 'rail'
  pointerY: number | null
  expiresAt: number
  closing: boolean
}

interface PanelPlacement {
  left: number
  top: number
  width: number
  maxHeight: number
  notchX: number
  side: 'below' | 'above' | 'floating'
}

const PANEL_LIFETIME_MS = 3000
const PANEL_EXIT_MS = 160
const PANEL_MAX_WIDTH = 365
const PANEL_MIN_WIDTH = 220
const PANEL_GAP = 8
const PANEL_INSET = 12
const REWRITE_TOOLBAR_SELECTOR = '.aw-rx-toolbar-host'

const CommentOverlayContext = createContext<CommentOverlayApi | null>(null)

function reducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function requestFrame(callback: FrameRequestCallback): number {
  if (typeof window.requestAnimationFrame === 'function') {
    return window.requestAnimationFrame(callback)
  }
  return window.setTimeout(() => callback(performance.now()), 0)
}

function cancelFrame(id: number | null): void {
  if (id === null) return
  if (typeof window.cancelAnimationFrame === 'function') {
    window.cancelAnimationFrame(id)
  } else {
    window.clearTimeout(id)
  }
}

function rectIsVisible(rect: DOMRect, bounds: DOMRect): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.right > bounds.left &&
    rect.left < bounds.right &&
    rect.bottom > bounds.top &&
    rect.top < bounds.bottom
  )
}

function chooseFragment(
  fragments: readonly DOMRect[],
  bounds: DOMRect,
  source: VisiblePanel['source'],
  pointerY: number | null,
): DOMRect | null {
  const visible = fragments.filter((rect) => rectIsVisible(rect, bounds))
  if (visible.length === 0) return null
  if (source === 'rail') {
    return [...visible].sort((a, b) => a.bottom - b.bottom).at(-1) ?? null
  }
  if (pointerY === null) return visible[0] ?? null
  const containing = visible.find(
    (rect) => pointerY >= rect.top && pointerY <= rect.bottom,
  )
  if (containing) return containing
  return [...visible].sort(
    (a, b) =>
      Math.abs((a.top + a.bottom) / 2 - pointerY) -
      Math.abs((b.top + b.bottom) / 2 - pointerY),
  )[0] ?? null
}

function visibleRailRightBoundary(owner: HTMLElement): number | null {
  const grid = owner.closest('.aw-slide-grid')
  const rail = grid?.querySelector<HTMLElement>('.aw-comment-rail')
  if (!rail) return null
  const style = window.getComputedStyle(rail)
  const immersive = style.position === 'relative'
  const overlayOpen = rail.dataset.open === 'true'
  if ((!immersive && !overlayOpen) || style.display === 'none') return null
  const rect = rail.getBoundingClientRect()
  return rect.width > 0 ? rect.left : null
}

type AnchoredSide = 'below' | 'above'

function occupiedRewriteToolbarSide(owner: HTMLElement): AnchoredSide | null {
  const canvas = owner.closest<HTMLElement>('.aw-section-canvas')
  const toolbar = canvas?.querySelector<HTMLElement>(
    `${REWRITE_TOOLBAR_SELECTOR}[data-anchored="true"]`,
  )
  const side = toolbar?.dataset.anchorSide
  return side === 'below' || side === 'above' ? side : null
}

export function useOptionalCommentOverlay(): CommentOverlayApi | null {
  return useContext(CommentOverlayContext)
}

export function CommentOverlayProvider({
  activeSection,
  scopeKey,
  deckRef,
  children,
}: {
  activeSection: WorkshopSectionField
  scopeKey: string
  deckRef: RefObject<HTMLDivElement | null>
  children: ReactNode
}): JSX.Element {
  const registrationsRef = useRef(new Map<string, CommentOverlayAnchor>())
  const hoveredRef = useRef(new Set<string>())
  const suppressedRef = useRef(new Set<string>())
  const generationRef = useRef(0)
  const visibleRef = useRef<VisiblePanel | null>(null)
  const lifetimeTimerRef = useRef<number | null>(null)
  const exitTimerRef = useRef<number | null>(null)
  const placementFrameRef = useRef<number | null>(null)
  const railFrameOneRef = useRef<number | null>(null)
  const railFrameTwoRef = useRef<number | null>(null)
  const pendingRailRef = useRef<VisiblePanel | null>(null)
  const reportedFailuresRef = useRef(new Set<string>())
  const panelRef = useRef<HTMLDivElement | null>(null)
  const [portalNode, setPortalNode] = useState<HTMLDivElement | null>(null)
  const [visible, setVisibleState] = useState<VisiblePanel | null>(null)
  const [placement, setPlacement] = useState<PanelPlacement | null>(null)

  const setVisible = useCallback((next: VisiblePanel | null) => {
    visibleRef.current = next
    setVisibleState(next)
  }, [])

  const clearLifetimeTimer = useCallback(() => {
    if (lifetimeTimerRef.current === null) return
    window.clearTimeout(lifetimeTimerRef.current)
    lifetimeTimerRef.current = null
  }, [])

  const clearExitTimer = useCallback(() => {
    if (exitTimerRef.current === null) return
    window.clearTimeout(exitTimerRef.current)
    exitTimerRef.current = null
  }, [])

  const clearRailFrames = useCallback(() => {
    cancelFrame(railFrameOneRef.current)
    cancelFrame(railFrameTwoRef.current)
    railFrameOneRef.current = null
    railFrameTwoRef.current = null
  }, [])

  const unmountGeneration = useCallback((generation: number) => {
    if (generationRef.current !== generation) return
    const current = visibleRef.current
    if (current && current.generation !== generation) return
    setVisible(null)
    setPlacement(null)
  }, [setVisible])

  const expireGeneration = useCallback((generation: number) => {
    if (generationRef.current !== generation) return
    lifetimeTimerRef.current = null
    const current = visibleRef.current
    if (!current || current.generation !== generation) {
      if (pendingRailRef.current?.generation === generation) {
        pendingRailRef.current = null
      }
      generationRef.current += 1
      return
    }
    // Anchor lifetime only arms after leaveAnchor, so expiry runs with the
    // origin already unhovered. Do not suppress here — outside dismiss owns
    // same-origin suppress until leave/re-enter.
    if (reducedMotion()) {
      unmountGeneration(generation)
      return
    }
    const closing = { ...current, closing: true }
    setVisible(closing)
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null
      unmountGeneration(generation)
    }, PANEL_EXIT_MS)
  }, [setVisible, unmountGeneration])

  const armLifetime = useCallback((generation: number, delay: number) => {
    clearLifetimeTimer()
    lifetimeTimerRef.current = window.setTimeout(
      () => expireGeneration(generation),
      Math.max(0, delay),
    )
  }, [clearLifetimeTimer, expireGeneration])

  const invalidateAll = useCallback(() => {
    generationRef.current += 1
    clearLifetimeTimer()
    clearExitTimer()
    clearRailFrames()
    pendingRailRef.current = null
    cancelFrame(placementFrameRef.current)
    placementFrameRef.current = null
    setVisible(null)
    setPlacement(null)
  }, [clearExitTimer, clearLifetimeTimer, clearRailFrames, setVisible])

  const beginTrigger = useCallback((
    issueId: string,
    source: VisiblePanel['source'],
    pointerY: number | null,
  ): VisiblePanel => {
    const generation = generationRef.current + 1
    generationRef.current = generation
    clearLifetimeTimer()
    clearExitTimer()
    clearRailFrames()
    pendingRailRef.current = null
    cancelFrame(placementFrameRef.current)
    placementFrameRef.current = null
    setPlacement(null)
    const next: VisiblePanel = {
      issueId,
      generation,
      source,
      pointerY,
      expiresAt: Date.now() + PANEL_LIFETIME_MS,
      closing: false,
    }
    // Anchor: stay open while origin is hovered; leaveAnchor arms lifetime.
    // Rail: no sustained hover, so arm immediately.
    if (source === 'rail') {
      armLifetime(generation, PANEL_LIFETIME_MS)
    }
    return next
  }, [armLifetime, clearExitTimer, clearLifetimeTimer, clearRailFrames])

  const scheduleRailMount = useCallback((
    next: VisiblePanel,
    registration: CommentOverlayAnchor,
  ) => {
    registration.scrollLocallyIntoView()
    railFrameOneRef.current = requestFrame(() => {
      railFrameOneRef.current = null
      if (
        generationRef.current !== next.generation ||
        registrationsRef.current.get(next.issueId) !== registration
      ) {
        return
      }
      railFrameTwoRef.current = requestFrame(() => {
        railFrameTwoRef.current = null
        if (
          generationRef.current !== next.generation ||
          registrationsRef.current.get(next.issueId) !== registration ||
          Date.now() >= next.expiresAt
        ) {
          return
        }
        setVisible(next)
      })
    })
  }, [setVisible])

  const registerAnchor = useCallback((anchor: CommentOverlayAnchor) => {
    const previous = registrationsRef.current.get(anchor.issueId)
    if (
      previous &&
      previous.validityToken !== anchor.validityToken &&
      visibleRef.current?.issueId === anchor.issueId
    ) {
      invalidateAll()
    }
    registrationsRef.current.set(anchor.issueId, anchor)
    const pending = pendingRailRef.current
    if (
      pending &&
      pending.issueId === anchor.issueId &&
      pending.generation === generationRef.current &&
      anchor.section === activeSection
    ) {
      pendingRailRef.current = null
      scheduleRailMount(pending, anchor)
    }
    return () => {
      if (registrationsRef.current.get(anchor.issueId) !== anchor) return
      registrationsRef.current.delete(anchor.issueId)
      hoveredRef.current.delete(anchor.issueId)
      suppressedRef.current.delete(anchor.issueId)
      if (visibleRef.current?.issueId === anchor.issueId) invalidateAll()
    }
  }, [activeSection, invalidateAll, scheduleRailMount])

  const enterAnchor = useCallback((issueId: string, pointerY: number) => {
    hoveredRef.current.add(issueId)
    if (suppressedRef.current.has(issueId)) return
    const registration = registrationsRef.current.get(issueId)
    if (!registration || registration.section !== activeSection) return
    const current = visibleRef.current
    if (current?.issueId === issueId && !current.closing) {
      // Still/again on origin while the card is up: keep generation, cancel any
      // leave-armed (or rail-armed) lifetime so the panel does not close under
      // an active hover. If the card was opened from rail, adopt it as anchor
      // so a later leaveAnchor can re-arm the close timer.
      clearLifetimeTimer()
      if (current.source === 'rail') {
        setVisible({
          ...current,
          source: 'anchor',
          pointerY,
        })
      }
      return
    }
    setVisible(beginTrigger(issueId, 'anchor', pointerY))
  }, [activeSection, beginTrigger, clearLifetimeTimer, setVisible])

  const leaveAnchor = useCallback((issueId: string) => {
    hoveredRef.current.delete(issueId)
    suppressedRef.current.delete(issueId)
    const current = visibleRef.current
    if (
      !current
      || current.closing
      || current.issueId !== issueId
      || current.source !== 'anchor'
    ) {
      return
    }
    const next = {
      ...current,
      expiresAt: Date.now() + PANEL_LIFETIME_MS,
    }
    setVisible(next)
    armLifetime(next.generation, PANEL_LIFETIME_MS)
  }, [armLifetime, setVisible])

  const openFromRail = useCallback((issueId: string) => {
    const next = beginTrigger(issueId, 'rail', null)
    setVisible(null)
    const registration = registrationsRef.current.get(issueId)
    if (!registration || registration.section !== activeSection) {
      pendingRailRef.current = next
      return
    }
    scheduleRailMount(next, registration)
  }, [activeSection, beginTrigger, scheduleRailMount, setVisible])

  const invalidateIssue = useCallback((issueId: string) => {
    if (
      visibleRef.current?.issueId === issueId ||
      pendingRailRef.current?.issueId === issueId
    ) {
      invalidateAll()
    }
  }, [invalidateAll])

  const reportPlacementFailure = useCallback((issueId: string, reason: string) => {
    if (!import.meta.env.DEV) return
    const key = `${scopeKey}:${issueId}:${reason}`
    if (reportedFailuresRef.current.has(key)) return
    reportedFailuresRef.current.add(key)
    console.warn(`Comment overlay suppressed for ${issueId}: ${reason}`)
  }, [scopeKey])

  const measurePlacement = useCallback((generation: number) => {
    if (generationRef.current !== generation) return
    const current = visibleRef.current
    const panel = panelRef.current
    const deck = deckRef.current
    if (!current || current.generation !== generation || current.closing || !panel || !deck) {
      return
    }
    const registration = registrationsRef.current.get(current.issueId)
    if (!registration || registration.section !== activeSection) {
      reportPlacementFailure(current.issueId, 'stale registration')
      invalidateAll()
      return
    }
    const owner = registration.getScrollOwner()
    const viewport = deck.querySelector<HTMLElement>('.aw-deck-viewport')
    if (!owner || !viewport) {
      reportPlacementFailure(current.issueId, 'missing local scroll geometry')
      invalidateAll()
      return
    }
    // Anchor visibility stays scoped to its section canvas, but the portal is
    // positioned against the whole deck viewport. A floating card must not
    // inherit the layout constraints of the prose or form that supplied its
    // anchor.
    const boundsSource =
      owner.closest<HTMLElement>('.aw-section-canvas') ?? owner
    const ownerRect = boundsSource.getBoundingClientRect()
    const viewportRect = viewport.getBoundingClientRect()
    const anchorBounds = {
      left: Math.max(ownerRect.left, viewportRect.left),
      right: Math.min(ownerRect.right, viewportRect.right),
      top: Math.max(ownerRect.top, viewportRect.top),
      bottom: Math.min(ownerRect.bottom, viewportRect.bottom),
    }
    const boundsRect = {
      ...anchorBounds,
      width: Math.max(0, anchorBounds.right - anchorBounds.left),
      height: Math.max(0, anchorBounds.bottom - anchorBounds.top),
      x: anchorBounds.left,
      y: anchorBounds.top,
      toJSON: () => ({}),
    } as DOMRect
    const fragment = chooseFragment(
      registration.getFragments(),
      boundsRect,
      current.source,
      current.pointerY,
    )
    if (!fragment) {
      reportPlacementFailure(current.issueId, 'no visible anchor fragment')
      invalidateAll()
      return
    }
    const leftBound = viewportRect.left + PANEL_INSET
    let rightBound = viewportRect.right - PANEL_INSET
    const railLeft = visibleRailRightBoundary(owner)
    const railSafeRight = railLeft === null ? null : railLeft - PANEL_INSET
    if (
      railSafeRight !== null
      && railSafeRight < rightBound
      && railSafeRight - leftBound >= PANEL_MIN_WIDTH
    ) {
      rightBound = railSafeRight
    }
    const topBound = viewportRect.top + PANEL_INSET
    const bottomBound = viewportRect.bottom - PANEL_INSET
    const availableWidth = rightBound - leftBound
    const availableHeight = bottomBound - topBound
    if (availableWidth <= 0 || availableHeight <= 0) {
      reportPlacementFailure(current.issueId, 'missing overlay viewport space')
      invalidateAll()
      return
    }
    const width = Math.min(PANEL_MAX_WIDTH, availableWidth)
    panel.style.width = `${width}px`
    const below = fragment.bottom + PANEL_GAP
    const roomBelow = bottomBound - below
    const roomAbove = fragment.top - PANEL_GAP - topBound
    const occupiedToolbarSide = occupiedRewriteToolbarSide(owner)
    // The persistent rewrite controls own one vertical side of the semantic
    // anchor. Keep the transient comment on the other side, but never crush
    // the card into a partial-height sliver when that side has no room.
    const requiredSide: AnchoredSide | null =
      occupiedToolbarSide === 'below'
        ? 'above'
        : occupiedToolbarSide === 'above'
          ? 'below'
          : null
    const requiredRoom =
      requiredSide === 'below'
        ? roomBelow
        : requiredSide === 'above'
          ? roomAbove
          : availableHeight
    panel.style.maxHeight = `${availableHeight}px`
    const height = Math.min(panel.getBoundingClientRect().height, availableHeight)
    if (requiredSide && requiredRoom < height) {
      reportPlacementFailure(
        current.issueId,
        `insufficient ${requiredSide} space opposite rewrite toolbar`,
      )
      invalidateAll()
      return
    }
    const above = fragment.top - PANEL_GAP - height
    const fitsBelow = below + height <= bottomBound
    const fitsAbove = above >= topBound
    let side: PanelPlacement['side']
    let top: number
    if (requiredSide === 'below') {
      side = 'below'
      top = below
    } else if (requiredSide === 'above') {
      side = 'above'
      top = above
    } else if (fitsBelow) {
      side = 'below'
      top = below
    } else if (fitsAbove) {
      side = 'above'
      top = above
    } else {
      const preferredTop = roomBelow >= roomAbove ? below : above
      top = Math.max(topBound, Math.min(preferredTop, bottomBound - height))
      side = 'floating'
    }
    const desiredLeft = fragment.left
    const left = Math.max(leftBound, Math.min(desiredLeft, rightBound - width))
    const anchorX = Math.max(fragment.left, Math.min(fragment.right, fragment.left + fragment.width / 2))
    const notchX = Math.max(18, Math.min(width - 18, anchorX - left))
    const deckRect = deck.getBoundingClientRect()
    setPlacement({
      left: left - deckRect.left,
      top: top - deckRect.top,
      width,
      maxHeight: availableHeight,
      notchX,
      side,
    })
  }, [activeSection, deckRef, invalidateAll, reportPlacementFailure])

  const schedulePlacement = useCallback((generation: number) => {
    cancelFrame(placementFrameRef.current)
    placementFrameRef.current = requestFrame(() => {
      placementFrameRef.current = null
      measurePlacement(generation)
    })
  }, [measurePlacement])

  useLayoutEffect(() => {
    if (!visible || visible.closing) return
    measurePlacement(visible.generation)
  }, [measurePlacement, visible?.generation, visible?.closing])

  useEffect(() => {
    if (!visible || visible.closing) return
    const registration = registrationsRef.current.get(visible.issueId)
    const owner = registration?.getScrollOwner() ?? null
    const deck = deckRef.current
    if (!registration || !owner || !deck) return
    const generation = visible.generation
    const onGeometryChange = () => schedulePlacement(generation)
    owner.addEventListener('scroll', onGeometryChange, { passive: true })
    window.addEventListener('resize', onGeometryChange)
    const observer =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(onGeometryChange)
        : null
    observer?.observe(owner)
    observer?.observe(deck)
    if (panelRef.current) observer?.observe(panelRef.current)
    const canvas = owner.closest<HTMLElement>('.aw-section-canvas')
    if (canvas && canvas !== owner) observer?.observe(canvas)
    const volumeCard = owner.closest<HTMLElement>('.aw-volume-card')
    if (volumeCard) observer?.observe(volumeCard)
    const rail = owner.closest('.aw-slide-grid')?.querySelector<HTMLElement>('.aw-comment-rail')
    if (rail) observer?.observe(rail)
    const toolbarObserver =
      canvas && typeof MutationObserver === 'function'
        ? new MutationObserver((records) => {
            const toolbarChanged = records.some((record) => {
              if (record.type === 'attributes') {
                return (
                  record.target instanceof Element
                  && record.target.matches(REWRITE_TOOLBAR_SELECTOR)
                )
              }
              return [...record.addedNodes, ...record.removedNodes].some(
                (node) =>
                  node instanceof Element
                  && (
                    node.matches(REWRITE_TOOLBAR_SELECTOR)
                    || node.querySelector(REWRITE_TOOLBAR_SELECTOR) !== null
                  ),
              )
            })
            if (toolbarChanged) onGeometryChange()
          })
        : null
    if (toolbarObserver && canvas) {
      toolbarObserver.observe(canvas, {
        attributes: true,
        attributeFilter: ['data-anchored', 'data-anchor-side'],
        childList: true,
        subtree: true,
      })
    }
    return () => {
      owner.removeEventListener('scroll', onGeometryChange)
      window.removeEventListener('resize', onGeometryChange)
      observer?.disconnect()
      toolbarObserver?.disconnect()
    }
  }, [deckRef, schedulePlacement, visible?.generation, visible?.issueId, visible?.closing])

  useEffect(() => {
    hoveredRef.current.clear()
    suppressedRef.current.clear()
    reportedFailuresRef.current.clear()
    invalidateAll()
  }, [activeSection, invalidateAll, scopeKey])

  // §18: capture-phase document pointerdown outside the portal panel kills the
  // visible generation immediately. Inside-panel downs (incl. action buttons)
  // never dismiss; same physical origin hover stays suppressed until leave/re-enter.
  useEffect(() => {
    if (!visible) return

    const onPointerDownCapture = (event: PointerEvent): void => {
      const panel = panelRef.current
      if (!panel) return
      const target = event.target
      if (target instanceof Node && panel.contains(target)) return

      const current = visibleRef.current
      if (!current) return
      // Preserve expired-hover suppression for the still-hovered origin.
      if (hoveredRef.current.has(current.issueId)) {
        suppressedRef.current.add(current.issueId)
      }
      invalidateAll()
    }

    document.addEventListener('pointerdown', onPointerDownCapture, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDownCapture, true)
    }
  }, [invalidateAll, visible])

  useEffect(() => {
    return () => {
      clearLifetimeTimer()
      clearExitTimer()
      clearRailFrames()
      cancelFrame(placementFrameRef.current)
    }
  }, [clearExitTimer, clearLifetimeTimer, clearRailFrames])

  const api = useMemo<CommentOverlayApi>(() => ({
    registerAnchor,
    enterAnchor,
    leaveAnchor,
    openFromRail,
    invalidateIssue,
  }), [enterAnchor, invalidateIssue, leaveAnchor, openFromRail, registerAnchor])

  const pauseLifetime = () => {
    const current = visibleRef.current
    if (!current || current.closing) return
    clearLifetimeTimer()
  }

  const resumeLifetime = () => {
    const current = visibleRef.current
    if (!current || current.closing) return
    const next = {
      ...current,
      expiresAt: Date.now() + PANEL_LIFETIME_MS,
    }
    setVisible(next)
    armLifetime(next.generation, PANEL_LIFETIME_MS)
  }

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    const current = visibleRef.current
    if (!current) return
    const panel =
      event.currentTarget.querySelector<HTMLElement>('.aw-floating-comment-scroll')
      ?? event.currentTarget
    const canScrollPanelY =
      event.deltaY < 0
        ? panel.scrollTop > 0
        : event.deltaY > 0 && panel.scrollTop + panel.clientHeight < panel.scrollHeight
    const canScrollPanelX =
      event.deltaX < 0
        ? panel.scrollLeft > 0
        : event.deltaX > 0 && panel.scrollLeft + panel.clientWidth < panel.scrollWidth
    if (canScrollPanelY || canScrollPanelX) return
    const owner = registrationsRef.current.get(current.issueId)?.getScrollOwner()
    if (!owner) return
    event.preventDefault()
    owner.scrollTop += event.deltaY
    owner.scrollLeft += event.deltaX
  }

  const registration = visible
    ? registrationsRef.current.get(visible.issueId) ?? null
    : null
  const panelStyle = {
    left: placement?.left ?? 0,
    top: placement?.top ?? 0,
    width: placement?.width ?? PANEL_MAX_WIDTH,
    maxHeight: placement?.maxHeight,
    visibility: placement ? 'visible' : 'hidden',
    '--aw-comment-notch-x': `${placement?.notchX ?? 56}px`,
  } as CSSProperties

  return (
    <CommentOverlayContext.Provider value={api}>
      {children}
      <div
        ref={setPortalNode}
        className="aw-comment-overlay-layer"
        data-comment-overlay-layer
      />
      {portalNode && visible && registration &&
        createPortal(
          <div
            ref={panelRef}
            className="aw-floating-comment-panel"
            style={panelStyle}
            data-issue-id={visible.issueId}
            data-generation={visible.generation}
            data-placement={placement?.side ?? 'below'}
            data-closing={visible.closing ? 'true' : 'false'}
            onPointerEnter={pauseLifetime}
            onPointerLeave={resumeLifetime}
            onWheel={handleWheel}
          >
            <div className="aw-floating-comment-scroll">
              {registration.renderCard()}
            </div>
          </div>,
          portalNode,
          `comment-overlay:${visible.generation}`,
        )}
    </CommentOverlayContext.Provider>
  )
}
