/**
 * Architect-b Story Frame V2 view — controlled board for StoryFrameDocumentV2
 * or StoryFramePartialDocument. Four fixed narrative sections, full-width
 * natural-height flow; no inner scroll. Missing card/field → deterministic empty.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from 'react'
import type {
  StoryFrameCard,
  StoryFrameCardId,
  StoryFrameDocumentV2,
  StoryFramePartialDocument,
  StoryFrameSemanticTarget,
} from '@muses/writing-contracts'
import {
  STORY_FRAME_CARD_ORDER,
} from '@muses/writing-contracts'
import { centerElementLocally } from './local-scroll.js'
import './story-frame-v2.css'

/** Locate nearest Workshop section canvas (only allowed scroll owner). */
export function findNearestSectionCanvas(
  from: Element | null,
): HTMLElement | null {
  if (!from || !(from instanceof Element)) return null
  return from.closest('.aw-section-canvas')
}

/**
 * Scroll a field/card target into view by mutating only the nearest
 * `.aw-section-canvas`. Does not introduce nested scroll on the board.
 */
export function scrollStoryFrameTargetIntoCanvas(target: HTMLElement): void {
  const canvas = findNearestSectionCanvas(target)
  if (!canvas) return
  centerElementLocally(canvas, target, 'vertical')
}

/** Align a section heading with the rail's reading line instead of centering it. */
export function scrollStoryFrameSectionIntoCanvas(target: HTMLElement): void {
  const canvas = findNearestSectionCanvas(target)
  if (!canvas) return
  const canvasRect = canvas.getBoundingClientRect()
  const targetRect = target.getBoundingClientRect()
  const readingInset = Math.min(Math.max(canvas.clientHeight * 0.18, 24), 72)
  canvas.scrollTop += targetRect.top - canvasRect.top - readingInset
}

const CARD_TITLES: Record<StoryFrameCardId, string> = {
  theme_tone: '主题与情绪承诺',
  conflict_stakes: '核心冲突与代价',
  stage_layers: '前台 / 后台暗线',
  ending_objective: '终局与可验证目标',
}

const CARD_SUBTITLES: Record<StoryFrameCardId, string> = {
  theme_tone: 'theme_tone · narrative card',
  conflict_stakes: 'conflict_stakes · character-linked',
  stage_layers: 'stage_layers · two narrative planes',
  ending_objective: 'ending_objective · end state',
}

const CARD_RAIL_TITLES: Record<StoryFrameCardId, readonly [string, string]> = {
  theme_tone: ['主题', '承诺'],
  conflict_stakes: ['冲突', '代价'],
  stage_layers: ['前台', '暗线'],
  ending_objective: ['终局', '目标'],
}

const CARD_RAIL_GROUPS: readonly (readonly StoryFrameCardId[])[] = [
  ['theme_tone'],
  ['conflict_stakes', 'stage_layers'],
  ['ending_objective'],
]

const FIELD_LABELS: Record<string, string> = {
  theme: '主题',
  tone: '基调',
  emotionalPromise: '情感承诺',
  protagonistDirection: '主角方向',
  coreConflict: '核心冲突',
  stakes: '赌注',
  protagonistEntryId: '主角',
  opponentEntryIds: '对手',
  frontstage: '前台',
  backstage: '后台',
  finalImage: '终局画面',
  objective: '全书目标',
}

export type StoryFrameBoardDocument =
  | StoryFrameDocumentV2
  | StoryFramePartialDocument

/** External semantic focus request — re-fire when `nonce` changes. */
export interface StoryFrameFocusRequest {
  readonly target: StoryFrameSemanticTarget
  readonly nonce: number
}

/**
 * Structured marker presentation supplied by SectionPanel. The card itself is
 * still the canonical MarkerIssueCard, so the board only owns semantic
 * placement and visual emphasis — not comment or Reviser state.
 */
export interface StoryFrameMarkerPresentation {
  readonly target: StoryFrameSemanticTarget
  readonly issueId: string
  readonly card: ReactNode
}

const StoryFrameMarkerContext = createContext<StoryFrameMarkerPresentation | null>(null)

export interface StoryFrameV2BoardProps {
  readonly document: StoryFrameBoardDocument
  /** Only fired for complete documents when not readOnly/disabled. */
  readonly onChange?: (next: StoryFrameDocumentV2) => void
  readonly onFieldFocus?: (target: StoryFrameSemanticTarget) => void
  readonly activeCardId?: StoryFrameCardId
  /** Display-only — no onChange. */
  readonly readOnly?: boolean
  /** Alias of readOnly for form-control disabled state. */
  readonly disabled?: boolean
  /**
   * External seam: parent requests scroll+highlight for a semantic field.
   * Handled root-scoped; same target with a new nonce re-applies.
   */
  readonly focusRequest?: StoryFrameFocusRequest | null
  /** Inline comment card anchored to one semantic field. */
  readonly markerPresentation?: StoryFrameMarkerPresentation | null
}

export function isStoryFramePartialDocument(
  doc: StoryFrameBoardDocument,
): doc is StoryFramePartialDocument {
  return 'incomplete' in doc && doc.incomplete === true
}

/** Deterministic empty card for missing partial slots. */
export function emptyStoryFrameCard(id: StoryFrameCardId): StoryFrameCard {
  switch (id) {
    case 'theme_tone':
      return {
        id: 'theme_tone',
        theme: '',
        tone: '',
        emotionalPromise: '',
        protagonistDirection: '',
      }
    case 'conflict_stakes':
      return {
        id: 'conflict_stakes',
        coreConflict: '',
        stakes: '',
        protagonistEntryId: '',
        opponentEntryIds: [],
      }
    case 'stage_layers':
      return { id: 'stage_layers', frontstage: '', backstage: '' }
    case 'ending_objective':
      return { id: 'ending_objective', finalImage: '', objective: '' }
  }
}

/** Resolve a view card: missing → empty; partial fields filled with ''. */
export function resolveViewCard(
  doc: StoryFrameBoardDocument,
  id: StoryFrameCardId,
): StoryFrameCard {
  const empty = emptyStoryFrameCard(id)
  const found = doc.cards.find((c) => c.id === id)
  if (!found) return empty
  return { ...empty, ...found } as StoryFrameCard
}

function isCardFilled(card: StoryFrameCard): boolean {
  switch (card.id) {
    case 'theme_tone':
      return Boolean(
        card.theme.trim() &&
          card.tone.trim() &&
          card.emotionalPromise.trim() &&
          card.protagonistDirection.trim(),
      )
    case 'conflict_stakes':
      return Boolean(
        card.coreConflict.trim() &&
          card.stakes.trim() &&
          card.protagonistEntryId.trim() &&
          card.opponentEntryIds.filter((x) => x.trim()).length >= 2,
      )
    case 'stage_layers':
      return Boolean(card.frontstage.trim() && card.backstage.trim())
    case 'ending_objective':
      return Boolean(card.finalImage.trim() && card.objective.trim())
    default:
      return false
  }
}

function replaceCard(
  doc: StoryFrameDocumentV2,
  nextCard: StoryFrameCard,
): StoryFrameDocumentV2 {
  const cards = STORY_FRAME_CARD_ORDER.map((id) =>
    id === nextCard.id ? nextCard : resolveViewCard(doc, id),
  ) as StoryFrameDocumentV2['cards']
  return { schemaVersion: 2, cards }
}

/** DOM id for a field control — instance-unique via React useId prefix. */
export function fieldControlId(
  idPrefix: string,
  cardId: string,
  field: string,
): string {
  return `${idPrefix}-sf-${cardId}-${field}`
}

export function cardTitleId(idPrefix: string, cardId: string): string {
  return `${idPrefix}-sf-title-${cardId}`
}

function StorySectionHead(props: {
  cardId: StoryFrameCardId
  idPrefix: string
}) {
  const index = STORY_FRAME_CARD_ORDER.indexOf(props.cardId) + 1
  return (
    <header className="sf-v2-card-head">
      <span className="sf-v2-card-index">
        {String(index).padStart(2, '0')}
      </span>
      <div>
        <h3
          className="sf-v2-card-title"
          id={cardTitleId(props.idPrefix, props.cardId)}
        >
          {CARD_TITLES[props.cardId]}
        </h3>
        <p className="sf-v2-card-eyebrow">{CARD_SUBTITLES[props.cardId]}</p>
      </div>
    </header>
  )
}

function fieldActiveKey(cardId: string, field: string): string {
  return `${cardId}:${field}`
}

function FieldShell(props: {
  cardId: StoryFrameCardId
  field: StoryFrameSemanticTarget['field']
  label: string
  controlId: string
  children: ReactNode
  active: boolean
  onFieldFocus?: ((target: StoryFrameSemanticTarget) => void) | undefined
}) {
  const markerPresentation = useContext(StoryFrameMarkerContext)
  const ownsMarker =
    markerPresentation?.target.cardId === props.cardId
    && markerPresentation.target.field === props.field
  const target = {
    section: 'story_frame' as const,
    cardId: props.cardId,
    field: props.field,
  } as StoryFrameSemanticTarget

  return (
    <div
      className={[
        'sf-v2-field',
        props.active ? 'sf-v2-field-active' : '',
        ownsMarker ? 'sf-v2-field-marker' : '',
      ].filter(Boolean).join(' ')}
      data-sf-card={props.cardId}
      data-sf-field={props.field}
      data-active={props.active ? 'true' : 'false'}
      data-marker-issue-id={ownsMarker ? markerPresentation?.issueId : undefined}
      data-testid={`sf-field-${props.cardId}-${props.field}`}
    >
      <label className="sf-v2-field-label" htmlFor={props.controlId}>
        {props.label}
      </label>
      <div
        onFocusCapture={(e: FocusEvent) => {
          if (!(e.target instanceof HTMLElement)) return
          props.onFieldFocus?.(target)
        }}
      >
        {props.children}
      </div>
      {ownsMarker ? (
        <div className="sf-v2-marker-card-slot">
          {markerPresentation?.card}
        </div>
      ) : null}
    </div>
  )
}

/**
 * Keep editable prose fields sized to their actual text instead of turning a
 * Story Frame card into a fixed-height mini editor. The outer section canvas
 * remains the only scroll owner.
 */
function useAutosizeTextArea(value: string) {
  const ref = useRef<HTMLTextAreaElement>(null)

  const resize = useCallback(() => {
    const textarea = ref.current
    if (!textarea) return
    textarea.style.height = '0px'
    textarea.style.height = `${Math.max(textarea.scrollHeight, 72)}px`
  }, [])

  useLayoutEffect(() => {
    resize()
  }, [resize, value])

  return { ref, resize }
}

function ReadOnlyTextValue(props: {
  controlId: string
  value: string
  testId: string
}) {
  const empty = props.value.trim().length === 0
  return (
    <output
      id={props.controlId}
      className={
        empty ? 'sf-v2-readonly-value sf-v2-readonly-empty' : 'sf-v2-readonly-value'
      }
      data-testid={props.testId}
      data-empty={empty ? 'true' : 'false'}
    >
      {empty ? '未填写' : props.value}
    </output>
  )
}

/** A visible but low-noise reference to an existing canonical Codex entry. */
function CodexEntryIdPill(props: {
  controlId?: string
  value: string
  testId?: string
}) {
  const empty = props.value.trim().length === 0
  return (
    <output
      id={props.controlId}
      className={
        empty ? 'sf-v2-entry-id-pill sf-v2-entry-id-pill-empty' : 'sf-v2-entry-id-pill'
      }
      data-testid={props.testId}
      data-empty={empty ? 'true' : 'false'}
      title={empty ? undefined : props.value}
    >
      {empty ? '未关联 Codex 条目' : props.value}
    </output>
  )
}

function canonicalEntryMonogram(value: string, fallback: string): string {
  const slug = value.trim().split(':').at(-1) ?? ''
  const initials = slug
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
  return initials || fallback
}

function CanonicalEntryRow(props: {
  value: string
  role: '主角' | '对手'
  tone: 'protagonist' | 'opponent'
  fallback: string
  children: ReactNode
}) {
  return (
    <div className="sf-v2-canonical-row" data-tone={props.tone}>
      <span className="sf-v2-canonical-monogram" aria-hidden="true">
        {canonicalEntryMonogram(props.value, props.fallback)}
      </span>
      <strong className="sf-v2-canonical-role">{props.role}</strong>
      <span className="sf-v2-canonical-value">{props.children}</span>
    </div>
  )
}

function TextAreaField(props: {
  cardId: StoryFrameCardId
  field: StoryFrameSemanticTarget['field']
  value: string
  onValue: (v: string) => void
  onFieldFocus?: ((target: StoryFrameSemanticTarget) => void) | undefined
  locked: boolean
  idPrefix: string
  active: boolean
  rows?: number
}) {
  const id = fieldControlId(props.idPrefix, props.cardId, props.field)
  const { ref, resize } = useAutosizeTextArea(props.value)
  return (
    <FieldShell
      cardId={props.cardId}
      field={props.field}
      label={FIELD_LABELS[props.field] ?? props.field}
      controlId={id}
      active={props.active}
      onFieldFocus={props.onFieldFocus}
    >
      {props.locked ? (
        <ReadOnlyTextValue
          controlId={id}
          value={props.value}
          testId={`sf-value-${props.cardId}-${props.field}`}
        />
      ) : (
        <textarea
          ref={ref}
          id={id}
          className="sf-v2-textarea"
          rows={props.rows ?? 3}
          value={props.value}
          onInput={resize}
          onChange={(e) => props.onValue(e.target.value)}
          data-testid={`sf-input-${props.cardId}-${props.field}`}
        />
      )}
    </FieldShell>
  )
}

function ProtagonistEntryEditor(props: {
  value: string
  onValue: (v: string) => void
  onFieldFocus?: ((target: StoryFrameSemanticTarget) => void) | undefined
  locked: boolean
  idPrefix: string
  active: boolean
}) {
  const cardId = 'conflict_stakes' as const
  const field = 'protagonistEntryId' as const
  const id = fieldControlId(props.idPrefix, cardId, field)
  return (
    <FieldShell
      cardId={cardId}
      field={field}
      label={FIELD_LABELS[field]!}
      controlId={id}
      active={props.active}
      onFieldFocus={props.onFieldFocus}
    >
      {props.locked ? (
        <CanonicalEntryRow
          value={props.value}
          role="主角"
          tone="protagonist"
          fallback="主"
        >
          <CodexEntryIdPill
            controlId={id}
            value={props.value}
            testId="sf-entry-id-conflict_stakes-protagonistEntryId"
          />
        </CanonicalEntryRow>
      ) : (
        <CanonicalEntryRow
          value={props.value}
          role="主角"
          tone="protagonist"
          fallback="主"
        >
          <input
            id={id}
            className="sf-v2-input"
            type="text"
            value={props.value}
            onChange={(e) => props.onValue(e.target.value)}
            data-testid="sf-input-conflict_stakes-protagonistEntryId"
          />
        </CanonicalEntryRow>
      )}
    </FieldShell>
  )
}

function OpponentListEditor(props: {
  value: readonly string[]
  onChange: (next: string[]) => void
  onFieldFocus?: ((target: StoryFrameSemanticTarget) => void) | undefined
  locked: boolean
  idPrefix: string
  active: boolean
}) {
  const cardId = 'conflict_stakes' as const
  const field = 'opponentEntryIds' as const
  const controlId = fieldControlId(props.idPrefix, cardId, field)

  if (props.locked) {
    const entryIds = props.value.filter((id) => id.trim().length > 0)
    return (
      <FieldShell
        cardId={cardId}
        field={field}
        label={FIELD_LABELS.opponentEntryIds!}
        controlId={controlId}
        active={props.active}
        onFieldFocus={props.onFieldFocus}
      >
        <output
          id={controlId}
          className="sf-v2-entry-id-list"
          data-testid="sf-opponent-entry-id-list"
          data-empty={entryIds.length === 0 ? 'true' : 'false'}
        >
          {entryIds.length > 0 ? (
            entryIds.map((entryId, index) => (
              <CanonicalEntryRow
                key={`${entryId}-${index}`}
                value={entryId}
                role="对手"
                tone="opponent"
                fallback={String(index + 1).padStart(2, '0')}
              >
                <CodexEntryIdPill
                  value={entryId}
                  testId={`sf-opponent-entry-id-${index}`}
                />
              </CanonicalEntryRow>
            ))
          ) : (
            <span className="sf-v2-readonly-value sf-v2-readonly-empty">
              未关联 Codex 条目
            </span>
          )}
        </output>
      </FieldShell>
    )
  }

  const updateAt = (index: number, text: string) => {
    const next = props.value.map((v, i) => (i === index ? text : v))
    props.onChange(next)
  }
  const removeAt = (index: number) => {
    props.onChange(props.value.filter((_, i) => i !== index))
  }
  const add = () => {
    props.onChange([...props.value, ''])
  }

  return (
    <FieldShell
      cardId={cardId}
      field={field}
      label={FIELD_LABELS.opponentEntryIds!}
      controlId={controlId}
      active={props.active}
      onFieldFocus={props.onFieldFocus}
    >
      <div className="sf-v2-opponents" data-testid="sf-opponents">
        {props.value.map((id, index) => (
          <CanonicalEntryRow
            key={`opp-${index}`}
            value={id}
            role="对手"
            tone="opponent"
            fallback={String(index + 1).padStart(2, '0')}
          >
            <span className="sf-v2-opponent-row">
              <input
                className="sf-v2-input"
                type="text"
                value={id}
                // First input receives the group label's htmlFor (labelable control).
                id={index === 0 ? controlId : undefined}
                aria-label={`对手 ${index + 1}`}
                data-testid={`sf-opponent-${index}`}
                onChange={(e) => updateAt(index, e.target.value)}
              />
              <button
                type="button"
                className="sf-v2-btn sf-v2-btn-danger"
                aria-label={`移除对手 ${index + 1}`}
                onClick={() => removeAt(index)}
              >
                移除
              </button>
            </span>
          </CanonicalEntryRow>
        ))}
        <button
          type="button"
          className="sf-v2-btn"
          data-testid="sf-opponent-add"
          // Empty list: label htmlFor targets the add button (still labelable).
          id={props.value.length === 0 ? controlId : undefined}
          onClick={add}
        >
          添加对手
        </button>
      </div>
    </FieldShell>
  )
}

export function StoryFrameV2Board({
  document,
  onChange,
  onFieldFocus,
  activeCardId,
  readOnly = false,
  disabled = false,
  focusRequest = null,
  markerPresentation = null,
}: StoryFrameV2BoardProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  // React useId → instance-unique IDREF prefix (multi-board safe)
  const rawId = useId()
  const idPrefix = rawId.replace(/:/g, '')
  const partial = isStoryFramePartialDocument(document)
  const locked = readOnly || disabled || partial
  const [activeFieldKey, setActiveFieldKey] = useState<string | null>(null)
  const [viewportCardId, setViewportCardId] = useState<StoryFrameCardId>('theme_tone')
  const handledFocusNonce = useRef<number | null>(null)

  const orderedCards = useMemo(
    () => STORY_FRAME_CARD_ORDER.map((id) => resolveViewCard(document, id)),
    [document],
  )

  const patchCard = useCallback(
    (nextCard: StoryFrameCard) => {
      // partial / readOnly / disabled — never emit
      if (locked) return
      if (isStoryFramePartialDocument(document)) return
      if (!onChange) return
      onChange(replaceCard(document, nextCard))
    },
    [document, locked, onChange],
  )

  /** Query only inside this board root — never globalThis.document. */
  const queryInBoard = useCallback((selector: string): HTMLElement | null => {
    const root = rootRef.current
    if (!root) return null
    return root.querySelector(selector)
  }, [])

  const applyFieldFocus = useCallback(
    (cardId: StoryFrameCardId, field: string, emit = true) => {
      const el = queryInBoard(`[data-testid="sf-field-${cardId}-${field}"]`)
      if (!el) return false
      scrollStoryFrameTargetIntoCanvas(el)
      setActiveFieldKey(fieldActiveKey(cardId, field))
      if (emit) {
        onFieldFocus?.({
          section: 'story_frame',
          cardId,
          field,
        } as StoryFrameSemanticTarget)
      }
      return true
    },
    [onFieldFocus, queryInBoard],
  )

  const locateCard = useCallback(
    (cardId: StoryFrameCardId) => {
      const section = queryInBoard(`[data-testid="sf-card-${cardId}"]`)
      const heading = section?.querySelector<HTMLElement>('.sf-v2-card-head') ?? null
      const target = heading ?? section
      if (!target) return
      setActiveFieldKey(null)
      setViewportCardId(cardId)
      scrollStoryFrameSectionIntoCanvas(target)
    },
    [queryInBoard],
  )

  // External focus request seam — root-scoped; re-run when nonce changes
  useEffect(() => {
    if (!focusRequest) return
    if (handledFocusNonce.current === focusRequest.nonce) return
    handledFocusNonce.current = focusRequest.nonce
    const { cardId, field } = focusRequest.target
    // Defer one frame so dual-mount / late layout still finds the field node
    const raf = requestAnimationFrame(() => {
      applyFieldFocus(cardId, field, true)
    })
    return () => cancelAnimationFrame(raf)
  }, [focusRequest, applyFieldFocus])

  /*
   * The focus rail is a manuscript-scale coordinate strip: it scrolls with the
   * prose instead of squeezing every section into the viewport. Match each rail
   * span to the corresponding content interval, while keeping the active light
   * synced to the section nearest the reading line.
   */
  useLayoutEffect(() => {
    const root = rootRef.current
    const canvas = findNearestSectionCanvas(root)
    if (!root || !canvas) return

    const syncViewportRail = () => {
      const readingLine = canvas.getBoundingClientRect().top
        + Math.min(Math.max(canvas.clientHeight * 0.18, 24), 72)
      const sections = Array.from(
        root.querySelectorAll<HTMLElement>('[data-card-id]'),
      )
      let nearest: { id: StoryFrameCardId; distance: number } | null = null
      for (const section of sections) {
        const id = section.dataset.cardId as StoryFrameCardId | undefined
        if (!id) continue
        const rect = section.getBoundingClientRect()
        const distance = readingLine < rect.top
          ? rect.top - readingLine
          : readingLine > rect.bottom
            ? readingLine - rect.bottom
            : 0
        if (!nearest || distance < nearest.distance) nearest = { id, distance }
      }
      if (nearest) {
        setViewportCardId((current) => current === nearest.id ? current : nearest.id)
      }

      const sectionById = new Map(
        sections.map((section) => [section.dataset.cardId, section] as const),
      )
      const rootRect = root.getBoundingClientRect()
      const conflictTop = sectionById.get('conflict_stakes')?.getBoundingClientRect().top
      const stageTop = sectionById.get('stage_layers')?.getBoundingClientRect().top
      const endingTop = sectionById.get('ending_objective')?.getBoundingClientRect().top
      if (
        conflictTop !== undefined
        && stageTop !== undefined
        && endingTop !== undefined
        && conflictTop > rootRect.top
        && stageTop > conflictTop
        && endingTop > stageTop
      ) {
        root.style.setProperty('--sf-v2-rail-span-theme', `${conflictTop - rootRect.top}px`)
        root.style.setProperty('--sf-v2-rail-span-conflict', `${stageTop - conflictTop}px`)
        root.style.setProperty('--sf-v2-rail-span-stage', `${endingTop - stageTop}px`)
      }
    }

    syncViewportRail()
    canvas.addEventListener('scroll', syncViewportRail, { passive: true })
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(syncViewportRail)
    observer?.observe(canvas)
    observer?.observe(root)
    for (const section of root.querySelectorAll<HTMLElement>('[data-card-id]')) {
      observer?.observe(section)
    }

    return () => {
      canvas.removeEventListener('scroll', syncViewportRail)
      observer?.disconnect()
    }
  }, [])

  const isFieldActive = (cardId: string, field: string) =>
    activeFieldKey === fieldActiveKey(cardId, field)
  const highlightedCardId = activeCardId
    ?? viewportCardId

  return (
    <StoryFrameMarkerContext.Provider value={markerPresentation}>
      <div
        ref={rootRef}
        className="sf-v2-board"
        data-testid="story-frame-v2-board"
        data-scroll-contract="none"
        data-readonly={locked ? 'true' : 'false'}
        data-partial={partial ? 'true' : 'false'}
        data-active-field={activeFieldKey ?? ''}
        data-marker-active={markerPresentation ? 'true' : 'false'}
      >
        <div className="sf-v2-layout">
          {/* Manuscript-linked focus rail: 02–03 form one continuous visual span. */}
          <nav
            className="sf-v2-locator-rail"
            data-testid="sf-v2-locator-rail"
            aria-label="Story Frame 段落坐标"
          >
          {CARD_RAIL_GROUPS.map((group) => {
            const bridge = group.length > 1
            const groupKey = bridge ? 'conflict-stage' : group[0]!
            const groupActive = group.includes(highlightedCardId)
            return (
              <div
                key={groupKey}
                className={[
                  'sf-v2-rail-group',
                  bridge ? 'sf-v2-rail-group-bridge' : '',
                ].filter(Boolean).join(' ')}
                data-card={groupKey}
                data-active={groupActive ? 'true' : 'false'}
                data-active-card={groupActive ? highlightedCardId : undefined}
                data-testid={`sf-rail-group-${groupKey}`}
              >
                {group.map((id) => {
                  const card = resolveViewCard(document, id)
                  const filled = isCardFilled(card)
                  const index = STORY_FRAME_CARD_ORDER.indexOf(id)
                  const [railTitle, railSubtitle] = CARD_RAIL_TITLES[id]
                  return (
                    <button
                      key={id}
                      type="button"
                      className="sf-v2-rail-card"
                      data-status={filled ? 'complete' : 'pending'}
                      data-active={highlightedCardId === id ? 'true' : 'false'}
                      data-testid={`sf-rail-card-${id}`}
                      onClick={() => locateCard(id)}
                      aria-current={highlightedCardId === id ? 'step' : undefined}
                    >
                      <span className="sf-v2-rail-index">{String(index + 1).padStart(2, '0')}</span>
                      <span className="sf-v2-rail-state" aria-hidden="true" />
                      <span className="sf-v2-rail-copy">
                        <span className="sf-v2-rail-title">{CARD_TITLES[id]}</span>
                        <span className="sf-v2-rail-short-title" aria-hidden="true">
                          <span>{railTitle}</span>
                          <span>{railSubtitle}</span>
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
            )
          })}
          </nav>

          <div className="sf-v2-main">
            <div className="sf-v2-cards">
              {orderedCards.map((card) => {
                if (card.id === 'stage_layers') return null

                if (card.id === 'conflict_stakes') {
                  const stageCard = resolveViewCard(document, 'stage_layers')
                  if (stageCard.id !== 'stage_layers') return null
                  const canonicalEntryCount = [
                    card.protagonistEntryId,
                    ...card.opponentEntryIds,
                  ].filter((entryId) => entryId.trim().length > 0).length

                  return (
                    <div
                      key="conflict-stage-cluster"
                      className="sf-v2-conflict-layout"
                      data-testid="sf-conflict-layout"
                      data-layout="variant-c"
                      data-section-bridge="02-03"
                    >
                      <section
                        className="sf-v2-card sf-v2-conflict-main"
                        data-testid="sf-card-conflict_stakes"
                        data-card-id="conflict_stakes"
                        id={`${idPrefix}-sf-card-anchor-conflict_stakes`}
                        aria-labelledby={cardTitleId(idPrefix, 'conflict_stakes')}
                      >
                        <StorySectionHead cardId="conflict_stakes" idPrefix={idPrefix} />
                        <div className="sf-v2-fields" data-testid="sf-conflict-main">
                          <TextAreaField
                            cardId="conflict_stakes"
                            field="coreConflict"
                            value={card.coreConflict}
                            locked={locked}
                            idPrefix={idPrefix}
                            active={isFieldActive('conflict_stakes', 'coreConflict')}
                            onValue={(coreConflict) => patchCard({ ...card, coreConflict })}
                            onFieldFocus={onFieldFocus}
                          />
                        </div>
                      </section>

                      <aside
                        className="sf-v2-conflict-stakes"
                        data-testid="sf-conflict-stakes-companion"
                        aria-label="Canonical Links 与跨区代价"
                      >
                        <section
                          className="sf-v2-canonical-panel"
                          aria-label="Canonical Links"
                        >
                          <header className="sf-v2-conflict-side-head">
                            <span>Canonical Links</span>
                            <span>{canonicalEntryCount} Entries</span>
                          </header>
                          <div
                            className="sf-v2-conflict-links"
                            data-testid="sf-conflict-links"
                            aria-label="角色关联"
                          >
                            <ProtagonistEntryEditor
                              value={card.protagonistEntryId}
                              locked={locked}
                              idPrefix={idPrefix}
                              active={isFieldActive(
                                'conflict_stakes',
                                'protagonistEntryId',
                              )}
                              onValue={(protagonistEntryId) =>
                                patchCard({ ...card, protagonistEntryId })
                              }
                              onFieldFocus={onFieldFocus}
                            />
                            <OpponentListEditor
                              value={card.opponentEntryIds}
                              locked={locked}
                              idPrefix={idPrefix}
                              active={isFieldActive(
                                'conflict_stakes',
                                'opponentEntryIds',
                              )}
                              onChange={(opponentEntryIds) =>
                                patchCard({ ...card, opponentEntryIds })
                              }
                              onFieldFocus={onFieldFocus}
                            />
                          </div>
                        </section>

                        <section className="sf-v2-conflict-ledger">
                          <header className="sf-v2-conflict-side-head">
                            <span>代价 / Stakes</span>
                            <span>Section 02—03</span>
                          </header>
                          <div className="sf-v2-conflict-side-body">
                            <TextAreaField
                              cardId="conflict_stakes"
                              field="stakes"
                              value={card.stakes}
                              locked={locked}
                              idPrefix={idPrefix}
                              active={isFieldActive('conflict_stakes', 'stakes')}
                              onValue={(stakes) => patchCard({ ...card, stakes })}
                              onFieldFocus={onFieldFocus}
                            />
                          </div>
                        </section>
                      </aside>

                      <section
                        className="sf-v2-card sf-v2-stage-main"
                        data-testid="sf-card-stage_layers"
                        data-card-id="stage_layers"
                        id={`${idPrefix}-sf-card-anchor-stage_layers`}
                        aria-labelledby={cardTitleId(idPrefix, 'stage_layers')}
                      >
                        <StorySectionHead cardId="stage_layers" idPrefix={idPrefix} />
                        <div className="sf-v2-fields sf-v2-stage-track">
                          <TextAreaField
                            cardId="stage_layers"
                            field="frontstage"
                            value={stageCard.frontstage}
                            locked={locked}
                            idPrefix={idPrefix}
                            active={isFieldActive('stage_layers', 'frontstage')}
                            onValue={(frontstage) =>
                              patchCard({ ...stageCard, frontstage })
                            }
                            onFieldFocus={onFieldFocus}
                          />
                          <TextAreaField
                            cardId="stage_layers"
                            field="backstage"
                            value={stageCard.backstage}
                            locked={locked}
                            idPrefix={idPrefix}
                            active={isFieldActive('stage_layers', 'backstage')}
                            onValue={(backstage) =>
                              patchCard({ ...stageCard, backstage })
                            }
                            onFieldFocus={onFieldFocus}
                          />
                        </div>
                      </section>
                    </div>
                  )
                }

                return (
                  <section
                    key={card.id}
                    className="sf-v2-card"
                    data-testid={`sf-card-${card.id}`}
                    data-card-id={card.id}
                    id={`${idPrefix}-sf-card-anchor-${card.id}`}
                    aria-labelledby={cardTitleId(idPrefix, card.id)}
                  >
                    <StorySectionHead cardId={card.id} idPrefix={idPrefix} />
                    <div className="sf-v2-fields">
                      {card.id === 'theme_tone' && (
                        <>
                          <TextAreaField
                            cardId="theme_tone"
                            field="theme"
                            value={card.theme}
                            locked={locked}
                            idPrefix={idPrefix}
                            active={isFieldActive('theme_tone', 'theme')}
                            onValue={(theme) => patchCard({ ...card, theme })}
                            onFieldFocus={onFieldFocus}
                          />
                          <TextAreaField
                            cardId="theme_tone"
                            field="tone"
                            value={card.tone}
                            locked={locked}
                            idPrefix={idPrefix}
                            active={isFieldActive('theme_tone', 'tone')}
                            onValue={(tone) => patchCard({ ...card, tone })}
                            onFieldFocus={onFieldFocus}
                          />
                          <TextAreaField
                            cardId="theme_tone"
                            field="emotionalPromise"
                            value={card.emotionalPromise}
                            locked={locked}
                            idPrefix={idPrefix}
                            active={isFieldActive('theme_tone', 'emotionalPromise')}
                            onValue={(emotionalPromise) =>
                              patchCard({ ...card, emotionalPromise })
                            }
                            onFieldFocus={onFieldFocus}
                          />
                          <TextAreaField
                            cardId="theme_tone"
                            field="protagonistDirection"
                            value={card.protagonistDirection}
                            locked={locked}
                            idPrefix={idPrefix}
                            active={isFieldActive(
                              'theme_tone',
                              'protagonistDirection',
                            )}
                            onValue={(protagonistDirection) =>
                              patchCard({ ...card, protagonistDirection })
                            }
                            onFieldFocus={onFieldFocus}
                          />
                        </>
                      )}
                      {card.id === 'ending_objective' && (
                        <>
                          <TextAreaField
                            cardId="ending_objective"
                            field="finalImage"
                            value={card.finalImage}
                            locked={locked}
                            idPrefix={idPrefix}
                            active={isFieldActive('ending_objective', 'finalImage')}
                            onValue={(finalImage) => patchCard({ ...card, finalImage })}
                            onFieldFocus={onFieldFocus}
                          />
                          <TextAreaField
                            cardId="ending_objective"
                            field="objective"
                            value={card.objective}
                            locked={locked}
                            idPrefix={idPrefix}
                            active={isFieldActive('ending_objective', 'objective')}
                            onValue={(objective) => patchCard({ ...card, objective })}
                            onFieldFocus={onFieldFocus}
                          />
                        </>
                      )}
                    </div>
                  </section>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </StoryFrameMarkerContext.Provider>
  )
}
