import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { MarkerIssue, MarkerIssueStates } from '../../../../../shared/ipc-contract'
import {
  locateVolumeIssue,
  type ParsedVolume,
  type ParsedVolumeMap,
  type SourceSlice,
  type VolumeIssueLocation,
} from './volume-map-parser'
import { centerElementLocally } from './local-scroll'
import { WorkshopRewriteSurface } from './SectionAnnotationEditor'
import type { SectionRewriteTarget } from './useSectionRewrite'

export interface VolumeMapViewProps {
  raw: string
  parsed: ParsedVolumeMap
  issues: readonly MarkerIssue[]
  issueStates: MarkerIssueStates
  annotationsVisible: boolean
  selectedIssueId: string | null
  scrollRequest: { issueId: string; nonce: number } | null
  renderIssueCard: (issue: MarkerIssue) => ReactNode
  /** Semantic rewrite target for the active streaming/done revision. */
  rewriteTarget?: SectionRewriteTarget
  /** Authoritative volume location; null is handled by the section fallback. */
  rewriteLocation?: VolumeIssueLocation | null
}

/**
 * Selector-as-subject VolumeMap view (adaptive-comments Task 7).
 *
 * Arbitrary volume counts render as one horizontal card sequence; the active
 * card expands in place (CSS flex-basis, no geometry transition) and is the
 * only mounted panel, so inactive volume content can never hold focus. The
 * derived model is display-only — raw storage and the edit path stay
 * untouched.
 */

function padOrdinal(ordinal: number): string {
  return String(ordinal).padStart(2, '0')
}

/** Strip the recognized label line/prefix from a semantic slice for display. */
function splitLabel(slice: SourceSlice): { label: string | null; body: string } {
  const text = slice.text
  const headingMatch = /^\s{0,3}#{1,6}\s*([^\n]*)$/mu.exec(text.split('\n', 1)[0] ?? '')
  if (headingMatch) {
    const rest = text.slice(text.indexOf('\n') + 1)
    return {
      label: (headingMatch[1] ?? '').trim() || null,
      body: text.includes('\n') ? rest : '',
    }
  }
  const inlineMatch = /^(\s*[^：:\n]{1,24}[：:])/u.exec(text)
  if (inlineMatch) {
    return {
      label: inlineMatch[1]!.replace(/[：:]\s*$/u, '').trim() || null,
      body: text.slice(inlineMatch[1]!.length).trim(),
    }
  }
  return { label: null, body: text }
}

interface RenderBlock {
  readonly key: string
  readonly kind: 'themeTone' | 'objective' | 'keyResult' | 'bridgePromise' | 'irreversibleEvent' | 'remainder'
  readonly slice: SourceSlice
  readonly column: 'main' | 'facts'
}

function volumeBlocks(volume: ParsedVolume): RenderBlock[] {
  const blocks: RenderBlock[] = []
  if (volume.themeTone) {
    blocks.push({ key: 'themeTone', kind: 'themeTone', slice: volume.themeTone, column: 'main' })
  }
  if (volume.objective) {
    blocks.push({ key: 'objective', kind: 'objective', slice: volume.objective, column: 'main' })
  }
  volume.keyResults.forEach((slice, index) => {
    blocks.push({ key: `keyResult-${index}`, kind: 'keyResult', slice, column: 'main' })
  })
  volume.remainder.forEach((slice, index) => {
    blocks.push({ key: `remainder-${index}`, kind: 'remainder', slice, column: 'main' })
  })
  if (volume.bridgePromise) {
    blocks.push({ key: 'bridgePromise', kind: 'bridgePromise', slice: volume.bridgePromise, column: 'facts' })
  }
  if (volume.irreversibleEvent) {
    blocks.push({
      key: 'irreversibleEvent',
      kind: 'irreversibleEvent',
      slice: volume.irreversibleEvent,
      column: 'facts',
    })
  }
  return blocks.sort((a, b) => a.slice.from - b.slice.from)
}

interface LocatedIssue {
  readonly issue: MarkerIssue
  readonly location: VolumeIssueLocation
}

/** Pick the block an issue attaches to inside its located volume. */
function anchorBlockKey(
  blocks: readonly RenderBlock[],
  location: VolumeIssueLocation,
  issue: MarkerIssue,
  volume: ParsedVolume,
): string | null {
  if (blocks.length === 0) return null
  // A semantic location must land on its exact rendered block — a stale or
  // unrendered slice never degrades to nearest-block placement.
  if (location.sliceKind !== null) {
    const exact = blocks.find(
      (block) => block.slice.from === location.from && block.slice.to === location.to,
    )
    return exact ? exact.key : null
  }
  // Volume-only location (the only approved nearest-block path): use the
  // issue's anchor start only when it is a real offset inside this volume;
  // otherwise the last preserved block.
  const anchorStart = issue.anchor.charStart
  const validAnchor =
    typeof anchorStart === 'number' &&
    anchorStart >= volume.source.from &&
    anchorStart < volume.source.to
  if (!validAnchor) return blocks[blocks.length - 1]!.key
  let best = blocks[0]!
  let bestDistance = Number.POSITIVE_INFINITY
  for (const block of blocks) {
    const distance =
      anchorStart >= block.slice.from && anchorStart < block.slice.to
        ? 0
        : Math.min(
            Math.abs(block.slice.from - anchorStart),
            Math.abs(anchorStart - block.slice.to),
          )
    if (distance < bestDistance) {
      bestDistance = distance
      best = block
    }
  }
  return best.key
}

export function VolumeMapView(props: VolumeMapViewProps): JSX.Element | null {
  const {
    raw,
    parsed,
    annotationsVisible,
    scrollRequest,
    selectedIssueId,
    rewriteTarget,
    rewriteLocation,
  } = props
  const volumes = parsed.volumes

  const [activeId, setActiveId] = useState<string | null>(volumes[0]?.id ?? null)
  // Retain the active id while it still exists after raw changes; else first.
  const activeVolume = volumes.find((volume) => volume.id === activeId) ?? volumes[0] ?? null

  const [focusIndex, setFocusIndex] = useState(0)

  // P1b (review 0592801a): parser ids embed source offsets, so ordinary edits
  // can invalidate every id. Re-sync state whenever the parsed volumes change:
  // a vanished active id resets selection AND the roving tab stop together; a
  // stale roving index (count shrink) is pulled back onto the active card.
  useEffect(() => {
    const index = volumes.findIndex((volume) => volume.id === activeId)
    if (index === -1) {
      setActiveId(volumes[0]?.id ?? null)
      setFocusIndex(0)
      return
    }
    setFocusIndex((previous) => (previous >= volumes.length ? index : previous))
  }, [volumes, activeId])

  const cardRefs = useRef(new Map<string, HTMLElement>())
  const selectorRefs = useRef(new Map<string, HTMLButtonElement>())
  const rootRef = useRef<HTMLDivElement>(null)
  const sequenceRef = useRef<HTMLDivElement>(null)

  const openIssues = useMemo(
    () => props.issues.filter((issue) => (props.issueStates[issue.id] ?? 'open') === 'open'),
    [props.issues, props.issueStates],
  )

  const locatedIssues = useMemo<readonly LocatedIssue[]>(() => {
    if (!annotationsVisible) return []
    const located: LocatedIssue[] = []
    for (const issue of openIssues) {
      const location = locateVolumeIssue(raw, parsed, issue)
      if (location) located.push({ issue, location })
    }
    return located
  }, [annotationsVisible, openIssues, raw, parsed])

  const activate = useCallback(
    (id: string) => {
      setActiveId(id)
      const index = volumes.findIndex((volume) => volume.id === id)
      if (index >= 0) setFocusIndex(index)
      const sequence = sequenceRef.current
      const card = cardRefs.current.get(id)
      if (sequence && card) centerElementLocally(sequence, card, 'horizontal')
    },
    [volumes],
  )

  const onSelectorKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
      event.preventDefault()
      // Clamp, no wrap: first Left / last Right are no-ops.
      const next =
        event.key === 'ArrowRight'
          ? Math.min(index + 1, volumes.length - 1)
          : Math.max(index - 1, 0)
      if (next === index) return
      const target = volumes[next]
      if (!target) return
      activate(target.id)
      selectorRefs.current.get(target.id)?.focus()
    },
    [volumes, activate],
  )

  // scrollRequest: activate the owning volume, then (after the active body
  // commits) center the issue slot — or its mapped source block. Unresolved
  // requests change nothing.
  const handledNonce = useRef<number | null>(null)
  const pendingScroll = useRef<{ issueId: string; location: VolumeIssueLocation } | null>(null)
  useEffect(() => {
    if (!scrollRequest || scrollRequest.nonce === handledNonce.current) return
    handledNonce.current = scrollRequest.nonce
    if (!annotationsVisible) return
    const located = locatedIssues.find((entry) => entry.issue.id === scrollRequest.issueId)
    if (!located) return
    pendingScroll.current = { issueId: located.issue.id, location: located.location }
    setActiveId(located.location.volumeId)
    // Keep the roving tab stop on the volume a request just activated.
    const index = volumes.findIndex((volume) => volume.id === located.location.volumeId)
    if (index >= 0) setFocusIndex(index)
  }, [scrollRequest, annotationsVisible, locatedIssues, volumes])

  useEffect(() => {
    const pending = pendingScroll.current
    if (!pending) return
    if (activeVolume?.id !== pending.location.volumeId) return
    pendingScroll.current = null
    const root = rootRef.current
    if (!root) return
    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(pending.issueId)
        : pending.issueId.replace(/"/g, '\\"')
    const slot = root.querySelector<HTMLElement>(
      `.aw-volume-issue-slot[data-issue-id="${escaped}"]`,
    )
    const block = root.querySelector<HTMLElement>(
      `.aw-volume-block[data-source-from="${pending.location.from}"]`,
    )
    const target = slot ?? block
    const owner = root.closest<HTMLElement>('.aw-section-canvas')
    if (owner && target) centerElementLocally(owner, target, 'vertical')
  })

  if (!parsed.parsed || !activeVolume) return null

  const selectedLocation =
    selectedIssueId !== null
      ? locatedIssues.find((entry) => entry.issue.id === selectedIssueId)?.location ?? null
      : null

  const renderVolumeBody = (volume: ParsedVolume): ReactNode => {
    const blocks = volumeBlocks(volume)
    const issuesByBlock = new Map<string, MarkerIssue[]>()
    for (const { issue, location } of locatedIssues) {
      if (location.volumeId !== volume.id) continue
      const key = anchorBlockKey(blocks, location, issue, volume)
      if (key === null) continue
      const list = issuesByBlock.get(key) ?? []
      list.push(issue)
      issuesByBlock.set(key, list)
    }

    // Slice rewrites append after the owning .aw-volume-block. Volume-only
    // (sliceKind === null) rewrites append once after .aw-volume-card-body
    // and deliberately bypass anchorBlockKey.
    const rewriteForVolume =
      rewriteTarget &&
      rewriteLocation &&
      rewriteLocation.volumeId === volume.id
        ? { target: rewriteTarget, location: rewriteLocation }
        : null
    const volumeOnlyRewrite =
      rewriteForVolume && rewriteForVolume.location.sliceKind === null
        ? rewriteForVolume.target
        : null

    const renderBlock = (block: RenderBlock): ReactNode => {
      const { label, body } = splitLabel(block.slice)
      const selectedHere =
        selectedLocation !== null &&
        selectedLocation.volumeId === volume.id &&
        selectedLocation.sliceKind !== null &&
        selectedLocation.from === block.slice.from &&
        selectedLocation.to === block.slice.to
      const blockIssues = issuesByBlock.get(block.key) ?? []
      const sliceRewriteHere =
        rewriteForVolume &&
        rewriteForVolume.location.sliceKind !== null &&
        rewriteForVolume.location.from === block.slice.from &&
        rewriteForVolume.location.to === block.slice.to
          ? rewriteForVolume.target
          : null
      return (
        <div key={block.key} className="aw-volume-block-group" data-kind={block.kind}>
          <div
            className={selectedHere ? 'aw-volume-block is-selected' : 'aw-volume-block'}
            data-source-from={block.slice.from}
            data-source-to={block.slice.to}
          >
            {label !== null && block.kind !== 'remainder' && (
              <span className="aw-volume-label">{label}</span>
            )}
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {block.kind === 'remainder' ? block.slice.text : body}
            </ReactMarkdown>
          </div>
          {blockIssues.map((issue) => (
            <div key={issue.id} className="aw-volume-issue-slot" data-issue-id={issue.id}>
              {props.renderIssueCard(issue)}
            </div>
          ))}
          {sliceRewriteHere && (
            <div className="aw-rewrite-slot" data-stream-id={sliceRewriteHere.slot.streamId}>
              <WorkshopRewriteSurface target={sliceRewriteHere} />
            </div>
          )}
        </div>
      )
    }

    const mainBlocks = blocks.filter((block) => block.column === 'main')
    const factBlocks = blocks.filter((block) => block.column === 'facts')
    return (
      <>
        <div
          className="aw-volume-card-body"
          role="tabpanel"
          id={`aw-volume-panel-${volume.id}`}
          aria-labelledby={`aw-volume-tab-${volume.id}`}
        >
          <div className="aw-volume-main">{mainBlocks.map(renderBlock)}</div>
          {factBlocks.length > 0 && (
            <div className="aw-volume-facts">{factBlocks.map(renderBlock)}</div>
          )}
        </div>
        {volumeOnlyRewrite && (
          <div className="aw-rewrite-slot" data-stream-id={volumeOnlyRewrite.slot.streamId}>
            <WorkshopRewriteSurface target={volumeOnlyRewrite} />
          </div>
        )}
      </>
    )
  }

  return (
    <div className="aw-volume-map" ref={rootRef}>
      {parsed.leading && (
        <div className="aw-volume-leading">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{parsed.leading.text}</ReactMarkdown>
        </div>
      )}
      <div
        className="aw-volume-sequence"
        role="tablist"
        aria-label="卷纲卷次"
        ref={sequenceRef}
      >
        {volumes.map((volume, index) => {
          const isActive = volume.id === activeVolume.id
          const tone = volume.themeTone ? splitLabel(volume.themeTone).body : null
          return (
            <article
              key={volume.id}
              className={isActive ? 'aw-volume-card is-active' : 'aw-volume-card'}
              data-volume-id={volume.id}
              ref={(node) => {
                if (node) cardRefs.current.set(volume.id, node)
                else cardRefs.current.delete(volume.id)
              }}
            >
              <button
                type="button"
                className="aw-volume-selector"
                role="tab"
                id={`aw-volume-tab-${volume.id}`}
                aria-selected={isActive}
                {...(isActive ? { 'aria-controls': `aw-volume-panel-${volume.id}` } : {})}
                tabIndex={focusIndex === index ? 0 : -1}
                ref={(node) => {
                  if (node) selectorRefs.current.set(volume.id, node)
                  else selectorRefs.current.delete(volume.id)
                }}
                onClick={() => activate(volume.id)}
                onKeyDown={(event) => onSelectorKeyDown(event, index)}
                onFocus={() => setFocusIndex(index)}
              >
                <span className="aw-volume-index">{padOrdinal(volume.ordinal)}</span>
                <span className="aw-volume-copy">
                  <strong>{volume.title}</strong>
                  {tone && <span className="aw-volume-tone">{tone}</span>}
                </span>
              </button>
              {isActive && renderVolumeBody(volume)}
            </article>
          )
        })}
      </div>
      {parsed.pacing && (
        <section className="aw-volume-pacing">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {splitLabel(parsed.pacing).body || parsed.pacing.text}
          </ReactMarkdown>
        </section>
      )}
    </div>
  )
}
