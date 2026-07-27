/**
 * Per-section placement host for the shared Rx rewrite toolbar
 * (WorkshopRewriteSurface / RedactionToolbar — both untouched).
 *
 * Placement per boss decision:
 *   - storyFrame / pendingHooks: anchored mode — the toolbar floats next to
 *     the rewritten issue's semantic highlight (evidence <mark> when present,
 *     else the semantic field/record element). It is absolutely positioned
 *     inside the section's scroll context, so it scrolls WITH the content and
 *     may leave the viewport (no chasing); below preferred, flips above when
 *     the canvas viewport has no room.
 *   - volumeMap / codexEntries: sticky top overlay — floats over the section
 *     content, translucent panel background, zero document-flow space
 *     (negative bottom margin compensates its own height).
 * Anchor loss (issue resolved / content drift / degenerate geometry) degrades
 * anchored mode to the same overlay.
 *
 * NOT built on CommentOverlayContext: that is a 3s-lifetime hover card
 * framework; the toolbar is a persistent control for the whole stream.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import type { WorkshopSectionId } from '../../../../../shared/bookbible-draft-content'
import type { SectionRewriteTarget } from './useSectionRewrite'
import { WorkshopRewriteSurface } from './SectionAnnotationEditor'
import {
  readSemanticTarget,
  resolveSemanticIssueLocation,
  semanticTargetSelector,
} from './semantic-marker-target'

const ANCHORED_FIELDS: ReadonlySet<WorkshopSectionId> = new Set([
  'storyFrame',
  'pendingHooks',
])

const TOOLBAR_GAP = 8
const VIEWPORT_INSET = 8
/** jsdom / pre-measure fallback so the flip decision has a height to work with. */
const TOOLBAR_FALLBACK_HEIGHT = 34

/**
 * Locate the semantic anchor element for a rewrite session inside the section
 * body. storyFrame reuses the hover-comment fragment logic (e3804e7c): prefer
 * the evidence <mark data-evidence-mark>, which only exists for the board's
 * presented issue — trust it solely when the field marks this exact issue —
 * and fall back to the `[data-sf-card][data-sf-field]` container. pendingHooks
 * resolves the live semantic location and queries its record selector.
 */
export function findRewriteAnchorElement(args: {
  root: HTMLElement
  field: WorkshopSectionId
  issue: MarkerIssue
  liveSource: string
  markerSourceText?: string | undefined
}): HTMLElement | null {
  const { root, field, issue, liveSource, markerSourceText } = args
  if (field === 'storyFrame') {
    const target = readSemanticTarget(issue)
    if (!target || target.section !== 'story_frame') return null
    const el = root.querySelector<HTMLElement>(semanticTargetSelector(target))
    if (!el) return null
    if (el.getAttribute('data-marker-issue-id') === issue.id) {
      const mark = el.querySelector<HTMLElement>('mark[data-evidence-mark]')
      if (mark) return mark
    }
    return el
  }
  if (field === 'pendingHooks') {
    const resolved = resolveSemanticIssueLocation(
      issue,
      liveSource,
      markerSourceText,
    )
    if (resolved.status !== 'available' || resolved.target.section !== 'pending_hooks') {
      return null
    }
    return root.querySelector<HTMLElement>(semanticTargetSelector(resolved.target))
  }
  return null
}

interface AnchorPlacement {
  top: number
  left: number
  side: 'below' | 'above'
}

export function SectionRewriteToolbarHost({
  field,
  issue,
  target,
  liveSource,
  markerSourceText,
  className,
}: {
  field: WorkshopSectionId
  /** The issue owning the rewrite session; anchored mode needs it. */
  issue: MarkerIssue | null | undefined
  target: SectionRewriteTarget
  liveSource: string
  markerSourceText?: string | undefined
  className?: string | undefined
}): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const [placement, setPlacement] = useState<AnchorPlacement | null>(null)
  const [overlayHeight, setOverlayHeight] = useState(0)
  const [layoutTick, setLayoutTick] = useState(0)
  const anchorable = ANCHORED_FIELDS.has(field) && issue != null

  // Streaming reflows anchors without a dedicated signal — recompute after
  // every relevant render and on observed layout changes. The equality guard
  // keeps the loop safe (setState with an equal value bails out).
  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    let next: AnchorPlacement | null = null
    if (anchorable && issue) {
      const wrapper = host.closest<HTMLElement>('.aw-section-annotation')
      const anchor = wrapper
        ? findRewriteAnchorElement({
            root: wrapper,
            field,
            issue,
            liveSource,
            markerSourceText,
          })
        : null
      if (wrapper && anchor) {
        const aRect = anchor.getBoundingClientRect()
        if (aRect.width > 0 && aRect.height > 0) {
          const wRect = wrapper.getBoundingClientRect()
          const canvasRect =
            host.closest<HTMLElement>('.aw-section-canvas')?.getBoundingClientRect() ?? null
          const toolbarHeight = host.offsetHeight > 0 ? host.offsetHeight : TOOLBAR_FALLBACK_HEIGHT
          let side: AnchorPlacement['side'] = 'below'
          let top = aRect.bottom - wRect.top + TOOLBAR_GAP
          // 退化（零面积）画布矩形不做翻转判定——jsdom 未 mock 时保持 below
          if (
            canvasRect !== null &&
            canvasRect.bottom > canvasRect.top &&
            aRect.bottom + TOOLBAR_GAP + toolbarHeight > canvasRect.bottom - VIEWPORT_INSET
          ) {
            side = 'above'
            top = aRect.top - wRect.top - toolbarHeight - TOOLBAR_GAP
          }
          next = { top, left: Math.max(0, aRect.left - wRect.left), side }
        }
      }
    }
    setPlacement((prev) => {
      if (prev === null && next === null) return prev
      if (
        prev !== null &&
        next !== null &&
        Math.abs(prev.top - next.top) < 0.5 &&
        Math.abs(prev.left - next.left) < 0.5 &&
        prev.side === next.side
      ) {
        return prev
      }
      return next
    })
    if (next === null) {
      const measured = host.offsetHeight
      setOverlayHeight((prev) => (prev === measured ? prev : measured))
    }
  }, [anchorable, issue, field, liveSource, markerSourceText, layoutTick, target.slot.streamId, target.slot.phase])

  useEffect(() => {
    if (!anchorable) return
    const host = hostRef.current
    const wrapper = host?.closest<HTMLElement>('.aw-section-annotation')
    if (!wrapper) return
    const bump = () => setLayoutTick((tick) => tick + 1)
    const observer =
      typeof ResizeObserver === 'function' ? new ResizeObserver(bump) : null
    observer?.observe(wrapper)
    window.addEventListener('resize', bump)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', bump)
    }
  }, [anchorable])

  const anchored = placement !== null
  const style: CSSProperties = anchored
    ? { top: placement.top, left: placement.left }
    : ({ '--rx-toolbar-h': `${overlayHeight}px` } as CSSProperties)

  return (
    <div
      ref={hostRef}
      className={[
        'aw-rx-toolbar-host',
        anchored ? 'aw-rx-toolbar-anchored' : 'aw-rx-toolbar-overlay',
      ].join(' ')}
      data-rewrite-placement={anchored ? 'anchored' : 'overlay'}
      data-anchored={anchored ? 'true' : 'false'}
      data-anchor-side={placement?.side ?? ''}
      style={style}
    >
      <WorkshopRewriteSurface
        target={target}
        {...(className !== undefined ? { className } : {})}
      />
    </div>
  )
}
