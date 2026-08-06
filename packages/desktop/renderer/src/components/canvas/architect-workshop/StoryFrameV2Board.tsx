/**
 * Architect-b Story Frame V2 view — controlled board for StoryFrameDocumentV2
 * or StoryFramePartialDocument. Synopsis section 00 plus four fixed narrative
 * sections, full-width natural-height flow; no inner scroll.
 * Missing card/field → deterministic empty.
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
  SynopsisCandidateId,
  SynopsisCandidateSetRead,
  SynopsisCoverageBasis,
  SynopsisSubmission,
  SynopsisWorkset,
  StoryFrameCard,
  StoryFrameCardId,
  StoryFrameDocumentV2,
  StoryFramePartialDocument,
  StoryFrameSemanticTarget,
} from '@muses/writing-contracts'
import {
  countSynopsisVisibleCharacters,
  SYNOPSIS_HARD_MAX_CHARS,
  SYNOPSIS_HARD_MIN_CHARS,
  SYNOPSIS_TARGET_MAX_CHARS,
  SYNOPSIS_TARGET_MIN_CHARS,
  STORY_FRAME_CARD_ORDER,
} from '@muses/writing-contracts'
import { centerElementLocally } from './local-scroll.js'
import { useOptionalCommentOverlay } from './CommentOverlayContext.js'
import { RedactionToolbar } from '../../right-sidebar/RedactionToolbar.js'
import {
  CodeEditor,
  type CodeEditorApi,
} from '../../right-sidebar/CodeEditor.js'
import {
  EditorSelectionOverlay,
  type SelectionRect,
  type SelectionState,
} from '../../right-sidebar/EditorSelectionOverlay.js'
import { EditorPromptPanel } from '../../right-sidebar/EditorPromptPanel.js'
import {
  EditorRewriteOverlay,
  type RewritePhase,
} from '../../right-sidebar/EditorRewriteOverlay.js'
import { useEditorRewrite } from '../../../hooks/use-editor-rewrite.js'
import type { RxView } from '../../right-sidebar/transcript/boards/redaction-lifecycle.js'
import {
  RewriteCoverView,
  useWorkshopRewriteTrace,
} from './SectionAnnotationEditor.js'
import type { SectionRewriteTarget } from './useSectionRewrite.js'
import {
  synopsisCoverageSources,
  synopsisFocusLabels,
} from './synopsis-evidence-presentation.js'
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

type StoryFrameSectionId = 'synopsis' | StoryFrameCardId

const STORY_FRAME_SECTION_ORDER: readonly StoryFrameSectionId[] = [
  'synopsis',
  ...STORY_FRAME_CARD_ORDER,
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
  /** Issue quote (AuditIssue.evidence) — highlighted in the read-only value
   * when it matches verbatim; the anchor degrades to the whole field when not. */
  readonly evidence?: string | undefined
  /** Issue severity — drives the evidence mark tone. */
  readonly severity?: 'block' | 'warn' | 'info' | undefined
}

/**
 * One semantic Story Frame field painted by the shared Workshop redaction
 * lifecycle. The parent owns document projection; this surface owns placement.
 */
export interface StoryFrameRewritePresentation {
  readonly target: StoryFrameSemanticTarget
  readonly originalText: string
  readonly candidateText: string
  readonly rewriteTarget: SectionRewriteTarget
}

const StoryFrameMarkerContext = createContext<StoryFrameMarkerPresentation | null>(null)
const StoryFrameRewriteContext = createContext<StoryFrameRewritePresentation | null>(null)

/**
 * Narrow hover bridge into CommentOverlay. Provided only when the board lives
 * under a CommentOverlayProvider AND a marker is presented — its presence is
 * also the signal that suppresses the inline card slot (floating replaces it).
 */
interface StoryFrameMarkerHandlers {
  readonly enter: (issueId: string, pointerY: number) => void
  readonly leave: (issueId: string) => void
}

const StoryFrameMarkerHandlersContext = createContext<StoryFrameMarkerHandlers | null>(null)

/** The marker presentation only when it targets exactly this card/field. */
function useOwnFieldMarker(
  cardId: StoryFrameCardId,
  field: string,
): StoryFrameMarkerPresentation | null {
  const presentation = useContext(StoryFrameMarkerContext)
  return presentation !== null &&
    presentation.target.cardId === cardId &&
    presentation.target.field === field
    ? presentation
    : null
}

/** The rewrite presentation only when it targets exactly this card/field. */
function useOwnFieldRewrite(
  cardId: StoryFrameCardId,
  field: string,
): StoryFrameRewritePresentation | null {
  const presentation = useContext(StoryFrameRewriteContext)
  return presentation !== null
    && presentation.target.cardId === cardId
    && presentation.target.field === field
    ? presentation
    : null
}

export interface StoryFrameV2BoardProps {
  readonly document: StoryFrameBoardDocument
  readonly bookId?: string
  readonly draftIndex?: number
  readonly draftRevision?: number
  readonly synopsis?: string
  readonly bookTitle?: string
  readonly synopsisSource?: string
  readonly synopsisVersion?: number
  readonly synopsisAgentValidated?: boolean
  readonly synopsisReadOnly?: boolean
  /** Synopsis editing follows the Story Frame Section Edit lifecycle. */
  readonly synopsisEditing?: boolean
  readonly synopsisProposal?: SynopsisReviewCandidate | null
  readonly synopsisCandidateSet?: SynopsisCandidateSetRead | null
  readonly synopsisCandidateWorkset?: SynopsisWorkset | null
  readonly synopsisCandidateId?: SynopsisCandidateId
  readonly synopsisCandidateStale?: boolean
  readonly synopsisPreflightMissingBases?: readonly SynopsisCoverageBasis[]
  readonly synopsisAiBusy?: boolean
  readonly synopsisPromptBusy?: boolean
  readonly synopsisAiError?: string | null
  readonly synopsisSaveStatus?: 'idle' | 'saving' | 'saved' | 'failed'
  readonly synopsisSaveError?: string | null
  readonly bookBibleSaveStatus?: 'idle' | 'saving' | 'saved' | 'failed'
  readonly bookBibleSaveError?: string | null
  /** @deprecated Manual Synopsis editing now enters from the Section title pencil. */
  readonly onSynopsisEdit?: () => void
  readonly onSynopsisChange?: (value: string) => void
  readonly onSynopsisPromptBusyChange?: (busy: boolean) => void
  readonly onSynopsisPromptStopReady?: (
    stop: (() => Promise<void>) | null,
  ) => void
  readonly onSynopsisAiRevise?: () => void
  readonly onSynopsisAiRetry?: () => void
  readonly onSynopsisCandidateRegenerate?: () => void
  readonly onSynopsisPreflightFix?: (basis?: SynopsisCoverageBasis) => void
  readonly onSynopsisProposalAccept?: () => void
  readonly onSynopsisProposalDismiss?: () => void
  readonly onSynopsisCandidateSelect?: (id: SynopsisCandidateId) => void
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
  /** Shared redaction lifecycle anchored to one semantic field. */
  readonly rewritePresentation?: StoryFrameRewritePresentation | null
}

export interface SynopsisCoverageStatus {
  readonly titleExplanation: boolean
  readonly crisis: boolean
  readonly cheatMechanism: boolean
  readonly hook: boolean
}

type SynopsisReviewCandidate =
  | SynopsisSubmission
  | SynopsisCandidateSetRead['candidates'][number]

export interface SynopsisLengthState {
  readonly count: number
  readonly tone: 'ideal' | 'soft' | 'hard'
  readonly label: string
}

export function synopsisLengthState(text: string): SynopsisLengthState {
  const count = countSynopsisVisibleCharacters(text)
  if (count < SYNOPSIS_HARD_MIN_CHARS || count > SYNOPSIS_HARD_MAX_CHARS) {
    return { count, tone: 'hard', label: `${SYNOPSIS_HARD_MIN_CHARS}–${SYNOPSIS_HARD_MAX_CHARS} 硬边界` }
  }
  if (count >= SYNOPSIS_TARGET_MIN_CHARS && count <= SYNOPSIS_TARGET_MAX_CHARS) {
    return { count, tone: 'ideal', label: `${SYNOPSIS_TARGET_MIN_CHARS}–${SYNOPSIS_TARGET_MAX_CHARS} 理想区间` }
  }
  return {
    count,
    tone: 'soft',
    label: count < SYNOPSIS_TARGET_MIN_CHARS ? '可用，但略短' : '可用，但略长',
  }
}

const SYNOPSIS_COVERAGE_LABELS: ReadonlyArray<{
  key: keyof SynopsisCoverageStatus
  label: string
}> = [
  { key: 'titleExplanation', label: '解释书名' },
  { key: 'crisis', label: '核心危机' },
  { key: 'cheatMechanism', label: '金手指' },
  { key: 'hook', label: '追读钩子' },
]

/**
 * Lightweight author-facing hints only. Agent submissions pass the strict
 * evidence gate before reaching this surface; author prose is never blocked.
 */
export function inspectSynopsisCoverage(
  text: string,
  bookTitle = '',
): SynopsisCoverageStatus {
  const normalized = text.replace(/\s+/g, '')
  const normalizedTitle = bookTitle
    .replace(/[《》「」『』“”\"']/g, '')
    .replace(/\s+/g, '')
  return {
    titleExplanation: normalizedTitle.length >= 2
      ? normalized.includes(normalizedTitle)
        || /(?:书名|题名|得名|所谓|名为|之所以叫)/.test(text)
      : /(?:书名|题名|得名|所谓|名为|之所以叫)/.test(text),
    crisis: /(?:危机|灾难|覆灭|死亡|追杀|失控|倒计时|崩塌|灭亡|代价|困局|绝境|威胁)/.test(text),
    cheatMechanism: /(?:金手指|系统|能力|天赋|异能|外挂|面板|回档|重生|穿越|模拟器|词条|机制)/.test(text),
    hook: /(?:然而|可是|却|直到|但他|但她|能否|究竟|为何|背后|真相|真正|没想到|即将)/.test(text),
  }
}

const EMPTY_EDITOR_SELECTION: SelectionState = {
  selRect: null,
  selText: '',
  selRects: [],
}

function SynopsisEditorSurface(props: {
  bookId?: string
  draftIndex?: number
  draftRevision?: number
  synopsisVersion?: number
  value: string
  onChange?: (value: string) => void
  onPromptBusyChange?: (busy: boolean) => void
  onPromptStopReady?: (stop: (() => Promise<void>) | null) => void
}): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const apiRef = useRef<CodeEditorApi | null>(null)
  const [editorApi, setEditorApi] = useState<CodeEditorApi | null>(null)
  const [selection, setSelection] = useState<{
    from: number
    to: number
    text: string
    rect: SelectionRect
  } | null>(null)
  const [promptOpen, setPromptOpen] = useState(false)
  const [paneRect, setPaneRect] = useState<DOMRect | null>(null)
  const [geometryTick, setGeometryTick] = useState(0)
  const [rewriteModel, setRewriteModel] = useState<string | undefined>()
  const rewrite = useEditorRewrite({
    editorApi,
    bookId: props.bookId ?? null,
    chapter: null,
  })

  useLayoutEffect(() => {
    const update = (): void => {
      setPaneRect(hostRef.current?.getBoundingClientRect() ?? null)
      setGeometryTick((current) => current + 1)
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  useEffect(() => {
    props.onPromptBusyChange?.(rewrite.state !== 'idle')
    return () => props.onPromptBusyChange?.(false)
  }, [props.onPromptBusyChange, rewrite.state])

  useEffect(() => {
    props.onPromptStopReady?.(rewrite.stop)
    return () => props.onPromptStopReady?.(null)
  }, [props.onPromptStopReady, rewrite.stop])

  const activeSelection: SelectionState = selection
    ? {
        selRect: selection.rect,
        selText: selection.text,
        selRects: [selection.rect],
      }
    : EMPTY_EDITOR_SELECTION

  // Keep the selected synopsis visibly parked after focus moves into Prompt or
  // its nested Attach/model menu. The CodeMirror selection range survives the
  // focus move, but its native highlight does not; the active-region decoration
  // is the stable visual contract used by the chapter Editor as well.
  useEffect(() => {
    if (!editorApi) return
    if (rewrite.state === 'streaming' && rewrite.region && rewrite.region.to > rewrite.region.from) {
      editorApi.setActiveRegion(
        rewrite.region.from,
        rewrite.region.to,
        rewrite.revealStarted ? 'revealing' : 'covering',
      )
    } else if (promptOpen && selection && selection.to > selection.from) {
      editorApi.setActiveRegion(selection.from, selection.to, 'selection')
    } else {
      editorApi.setActiveRegion(-1, -1)
    }
  }, [editorApi, promptOpen, rewrite.region, rewrite.revealStarted, rewrite.state, selection])

  const togglePrompt = (): void => {
    const nextOpen = !promptOpen
    if (!nextOpen) {
      apiRef.current?.focus()
    }
    setPromptOpen(nextOpen)
  }

  const regionRect = useMemo<SelectionRect | null>(() => {
    void geometryTick
    if (!rewrite.region || !editorApi) return null
    const from = editorApi.coordsAtPos(rewrite.region.from)
    const to = editorApi.coordsAtPos(rewrite.region.to)
    if (!from || !to) return selection?.rect ?? null
    const top = Math.min(from.top, to.top)
    const left = Math.min(from.left, to.left)
    const right = Math.max(from.left + from.width, to.left + to.width)
    const bottom = Math.max(from.top + from.height, to.top + to.height)
    return {
      top,
      left,
      width: Math.max(1, right - left),
      height: Math.max(from.height, bottom - top),
    }
  }, [editorApi, geometryTick, rewrite.region, selection?.rect])

  return (
    <div ref={hostRef} className="sf-v2-synopsis-editor" aria-label="作品简介正文">
      <CodeEditor
        value={props.value}
        onChange={(next) => props.onChange?.(next)}
        readOnly={rewrite.state !== 'idle'}
        ariaLabel="作品简介正文"
        docId={`synopsis:${props.bookId ?? 'unknown'}:${props.draftIndex ?? 0}`}
        onReady={(api) => {
          apiRef.current = api
          setEditorApi(api)
        }}
        onSelectionChange={setSelection}
        onGeometryChange={() => setGeometryTick((current) => current + 1)}
      />
      {rewrite.state === 'idle' ? (
        <EditorSelectionOverlay
          selection={activeSelection}
          promptOpen={promptOpen}
          onPrompt={togglePrompt}
          onFormat={(action) => {
            const api = apiRef.current
            if (!api) return
            if (action === 'B') api.wrapSelection('**', '**')
            if (action === 'I') api.wrapSelection('*', '*')
            if (action === 'U') api.wrapSelection('<u>', '</u>')
            if (action === 'S') api.wrapSelection('~~', '~~')
          }}
          paintHighlight={false}
        />
      ) : null}
      {promptOpen && activeSelection.selRect && rewrite.state === 'idle' ? (
        <EditorPromptPanel
          surface="synopsis"
          selectedText={activeSelection.selText}
          anchorRect={activeSelection.selRect}
          paneRect={paneRect}
          onSend={(params) => {
            const api = apiRef.current
            const selected = api?.getSelection()
            if (
              !api || !selected || !props.bookId || props.draftIndex === undefined
              || props.draftRevision === undefined || props.synopsisVersion === undefined
            ) return
            setRewriteModel(params.modelLabel)
            void rewrite.start({
              bookId: props.bookId,
              target: 'synopsis',
              draftIndex: props.draftIndex,
              draftRevision: props.draftRevision,
              synopsisVersion: props.synopsisVersion,
              documentText: api.getValue(),
              ...(params.promptId ? { promptId: params.promptId } : {}),
              applyMode: params.applyMode,
              selection: selected.text,
              range: { from: selected.from, to: selected.to },
              ...(params.instruction ? { instruction: params.instruction } : {}),
              ...(params.attach ? { attach: params.attach } : {}),
              ...(params.modelOverride ? { modelOverride: params.modelOverride } : {}),
            })
          }}
          sending={false}
          chapterLocked={false}
          onClose={() => setPromptOpen(false)}
        />
      ) : null}
      {rewrite.state !== 'idle' ? (
        <EditorRewriteOverlay
          rect={regionRect}
          phase={rewrite.state as RewritePhase}
          error={rewrite.error}
          model={rewriteModel}
          charCount={rewrite.region ? Math.max(0, rewrite.region.to - rewrite.region.from) : 0}
          view={rewrite.view}
          onToggleView={rewrite.toggleView}
          onStop={rewrite.stop}
          onAccept={rewrite.accept}
          onReject={rewrite.reject}
          onRetry={() => {
            const params = rewrite.retry()
            if (params) void rewrite.start(params)
          }}
        />
      ) : null}
    </div>
  )
}

function SynopsisPanel(props: {
  idPrefix: string
  bookId?: string
  draftIndex?: number
  draftRevision?: number
  text: string
  bookTitle: string
  source?: string
  version?: number
  agentValidated: boolean
  editing: boolean
  readOnly: boolean
  proposal?: SynopsisReviewCandidate | null
  candidateSet?: SynopsisCandidateSetRead | null
  candidateWorkset?: SynopsisWorkset | null
  candidateId?: SynopsisCandidateId
  candidateStale?: boolean
  preflightMissingBases?: readonly SynopsisCoverageBasis[]
  aiBusy?: boolean
  promptBusy?: boolean
  aiError?: string | null
  synopsisSaveStatus?: 'idle' | 'saving' | 'saved' | 'failed'
  synopsisSaveError?: string | null
  bookBibleSaveStatus?: 'idle' | 'saving' | 'saved' | 'failed'
  bookBibleSaveError?: string | null
  onChange?: (value: string) => void
  onPromptBusyChange?: (busy: boolean) => void
  onPromptStopReady?: (stop: (() => Promise<void>) | null) => void
  onAiRevise?: () => void
  onAiRetry?: () => void
  onCandidateRegenerate?: () => void
  onPreflightFix?: (basis?: SynopsisCoverageBasis) => void
  onProposalAccept?: () => void
  onProposalDismiss?: () => void
  onCandidateSelect?: (id: SynopsisCandidateId) => void
}): JSX.Element {
  const sourceCoverage = props.agentValidated
    ? {
        titleExplanation: true,
        crisis: true,
        cheatMechanism: true,
        hook: true,
      }
    : inspectSynopsisCoverage(props.text, props.bookTitle)
  const coverage = props.proposal
    ? {
        titleExplanation: true,
        crisis: true,
        cheatMechanism: true,
        hook: true,
      }
    : sourceCoverage
  const missing = SYNOPSIS_COVERAGE_LABELS.filter(({ key }) => !coverage[key])

  const hasSynopsis = props.text.trim().length > 0
  const isGeneratingSynopsis = Boolean(props.aiBusy && !props.proposal)
  const synopsisMode = props.proposal
    ? 'review'
    : props.editing && !props.readOnly
      ? 'edit'
      : 'view'
  const titleId = `${props.idPrefix}-sf-card-title-synopsis`
  const [proposalView, setProposalView] = useState<RxView>('new')
  const proposalLength = props.proposal && props.candidateSet?.schemaVersion === 3
    ? synopsisLengthState(props.proposal.text)
    : null
  const selectedV3Candidate = props.candidateSet?.schemaVersion === 3
    ? props.candidateSet.candidates.find((candidate) => candidate.id === props.candidateId)
      ?? props.candidateSet.candidates[0]
    : null
  const proposalCoverageText = useCallback((
    key: keyof SynopsisCoverageStatus,
  ): string => {
    if (!props.proposal) return ''
    const evidence = props.proposal.coverage[key]
    return typeof evidence === 'string' ? evidence : evidence.quote
  }, [props.proposal])

  useEffect(() => {
    setProposalView('new')
  }, [props.candidateId, props.proposal?.text])

  const proposalTarget = useMemo<SectionRewriteTarget | null>(() => {
    if (!props.proposal) return null
    const candidateId = props.candidateId ?? 'A'
    const streamId = [
      'synopsis-candidate',
      candidateId,
      props.proposal.text.length,
      proposalCoverageText('hook').length,
    ].join(':')
    return {
      slot: {
        issueId: streamId,
        sessionId: streamId,
        streamId,
        section: 'synopsis',
        phase: 'done',
        terminalStatus: 'complete',
        changes: [],
        view: proposalView,
        charCount: Math.max(
          countSynopsisVisibleCharacters(props.text),
          countSynopsisVisibleCharacters(props.proposal.text),
        ),
        candidate: props.proposal.text,
        originalText: props.text.trim() || '（原稿为空）',
        anchor: { matchQuality: 'none' },
        anchorResolved: true,
      },
      onToggleView: () => {
        setProposalView((current) => current === 'new' ? 'old' : 'new')
      },
      onAccept: () => props.onProposalAccept?.(),
      onRestore: () => props.onProposalDismiss?.(),
      onStop: () => undefined,
      onRetry: () => props.onAiRevise?.(),
    }
  }, [
    proposalView,
    props.candidateId,
    props.onAiRevise,
    props.onProposalAccept,
    props.onProposalDismiss,
    props.proposal,
    props.text,
    proposalCoverageText,
  ])
  const proposalTrace = useWorkshopRewriteTrace(proposalTarget)
  const legacyCandidate = props.candidateSet?.schemaVersion === 2

  return (
    <section
      className="sf-v2-card sf-v2-synopsis"
      data-testid="sf-section-synopsis"
      data-sf-section-id="synopsis"
      data-empty={hasSynopsis || props.proposal || isGeneratingSynopsis ? 'false' : 'true'}
      data-loading={isGeneratingSynopsis ? 'true' : 'false'}
      data-mode={synopsisMode}
      id={`${props.idPrefix}-sf-card-anchor-synopsis`}
      aria-labelledby={titleId}
    >
      <header className="sf-v2-card-head sf-v2-synopsis-head">
        <span className="sf-v2-card-index">00</span>
        <div className="sf-v2-synopsis-title">
          <h3 id={titleId} className="sf-v2-card-title">作品简介</h3>
          <p className="sf-v2-card-eyebrow">面向读者的成稿 · 与 Story Frame 同批审阅</p>
        </div>
        <div className="sf-v2-synopsis-meta">
          {props.source || props.version !== undefined ? (
            <div className="sf-v2-synopsis-status">
              {props.source ? <span>{props.source}</span> : null}
              {props.version !== undefined ? <span>v{props.version}</span> : null}
            </div>
          ) : null}
          <div className="sf-v2-synopsis-actions">
            {props.onAiRevise && !props.readOnly && !props.proposal ? (
              <button
                type="button"
                className="sf-v2-synopsis-ai"
                onClick={props.onAiRevise}
                disabled={props.aiBusy || props.promptBusy}
              >
                {props.aiBusy
                  ? (props.version ?? 0) > 0 ? 'AI 再生成中…' : 'AI 生成中…'
                  : (props.version ?? 0) > 0 ? 'AI 再生成' : 'AI 生成'}
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {props.proposal && proposalTarget ? (
        <div
          className="sf-v2-synopsis-proposal"
          role="region"
          aria-label="AI 简介润色提案"
          data-stale={props.candidateStale ? 'true' : 'false'}
        >
          {props.candidateStale ? (
            <div className="sf-v2-synopsis-stale" role="status">
              <span><strong>旧候选已过期</strong> · 当前 Architect 材料已经变化，旧稿仅供对照。</span>
              {props.onCandidateRegenerate ? (
                <button type="button" disabled={props.aiBusy} onClick={props.onCandidateRegenerate}>
                  {props.aiBusy ? '生成中…' : '按当前材料重新生成'}
                </button>
              ) : null}
            </div>
          ) : null}
          <div className="sf-v2-synopsis-review-controls">
            {props.candidateSet ? (
              <div
                className="sf-v2-synopsis-candidate-tabs"
                role="tablist"
                aria-label="简介候选"
              >
                {props.candidateSet.candidates.map((candidate) => {
                  const candidateFocus = props.candidateSet?.schemaVersion === 3
                    && 'focusOrder' in candidate
                    ? synopsisFocusLabels(candidate, props.candidateWorkset)
                    : []
                  const candidateDirection = props.candidateSet?.schemaVersion === 3
                    && 'directionTitle' in candidate
                    ? candidate.directionTitle?.trim()
                      || (candidateFocus.length > 0
                        ? `旧候选 · ${candidateFocus.join(' → ')}`
                        : '旧候选 · 未命名')
                    : '旧协议候选'
                  return (
                    <button
                      key={candidate.id}
                      type="button"
                      role="tab"
                      aria-selected={props.candidateId === candidate.id}
                      data-active={props.candidateId === candidate.id ? 'true' : 'false'}
                      onClick={() => props.onCandidateSelect?.(candidate.id)}
                      title={candidateDirection ?? undefined}
                    >
                      <b>{candidate.id}</b>
                      <span>{candidateDirection}</span>
                    </button>
                  )
                })}
              </div>
            ) : null}
            {proposalLength ? (
              <span
                className="sf-v2-synopsis-length"
                data-tone={proposalLength.tone}
                title={`简介目标 ${SYNOPSIS_TARGET_MIN_CHARS}–${SYNOPSIS_TARGET_MAX_CHARS} 字，硬边界 ${SYNOPSIS_HARD_MIN_CHARS}–${SYNOPSIS_HARD_MAX_CHARS} 字`}
              >
                {proposalLength.count} 字 · {proposalLength.label}
              </span>
            ) : null}
            <RedactionToolbar
              phase="done"
              charCount={proposalTarget.slot.charCount}
              view={proposalView}
              onToggleView={proposalTarget.onToggleView}
              onAccept={proposalTarget.onAccept}
              onReject={proposalTarget.onRestore}
              onStop={proposalTarget.onStop}
              onRetry={proposalTarget.onRetry}
              acceptDisabled={Boolean(
                props.aiBusy
                || props.candidateStale
                || props.candidateSet?.schemaVersion === 2
                || proposalLength?.tone === 'hard',
              )}
              retryDisabled={props.aiBusy}
              error={props.candidateStale
                ? '候选已过期，请按当前材料重新生成'
                : legacyCandidate
                  ? '旧协议候选需重新生成后才能采用'
                  : proposalLength?.tone === 'hard'
                    ? `简介必须在 ${SYNOPSIS_HARD_MIN_CHARS}–${SYNOPSIS_HARD_MAX_CHARS} 字之间`
                    : undefined}
              errorDisplay={legacyCandidate ? 'icon' : 'message'}
              ariaLabel="AI 简介候选"
              acceptLabel="采用"
              retryLabel="重生成"
              rejectLabel="放弃"
            />
          </div>
          <div className="sf-v2-synopsis-review-body">
            <p className="sf-v2-synopsis-copy sf-v2-synopsis-proposal-copy">
              {proposalTrace ? (
                <RewriteCoverView target={proposalTarget} trace={proposalTrace} />
              ) : proposalView === 'old' ? (
                proposalTarget.slot.originalText
              ) : (
                proposalTarget.slot.candidate
              )}
            </p>
            <aside
              className="sf-v2-synopsis-evidence"
              aria-label="候选四要素覆盖证据"
            >
              <header>
                <span>四要素覆盖证据</span>
                <strong>Agent 门禁 · 4/4</strong>
              </header>
              <dl>
                {SYNOPSIS_COVERAGE_LABELS.map(({ key, label }) => {
                  const sources = selectedV3Candidate
                    ? synopsisCoverageSources(
                        selectedV3Candidate,
                        key,
                        props.candidateWorkset,
                      )
                    : []
                  return (
                    <div key={key}>
                      <dt><span aria-hidden="true">✓</span>{label}</dt>
                      <dd>
                        <p>{proposalCoverageText(key).trim() || '已覆盖'}</p>
                        {selectedV3Candidate ? (
                          <details className="sf-v2-synopsis-evidence-sources">
                            <summary>
                              {sources.length > 0
                                ? `${sources.length} 项来源证据`
                                : '来源快照不可用'}
                            </summary>
                            {sources.map((source) => (
                              <article key={source.ref}>
                                <header>
                                  <strong>{source.label}</strong>
                                  <span>{source.typeLabel} · {source.sourceLabel}</span>
                                </header>
                                <p>{source.text}</p>
                              </article>
                            ))}
                          </details>
                        ) : null}
                      </dd>
                    </div>
                  )
                })}
              </dl>
            </aside>
          </div>
        </div>
      ) : isGeneratingSynopsis ? (
        <div
          className="sf-v2-synopsis-skeleton"
          role="status"
          aria-label="正在生成作品简介"
        >
          <span data-length="long" aria-hidden="true" />
          <span data-length="medium" aria-hidden="true" />
          <span data-length="full" data-paragraph-start="true" aria-hidden="true" />
          <span data-length="long" aria-hidden="true" />
          <span data-length="short" aria-hidden="true" />
        </div>
      ) : props.editing && !props.readOnly ? (
        <SynopsisEditorSurface
          value={props.text}
          {...(props.bookId ? { bookId: props.bookId } : {})}
          {...(props.draftIndex !== undefined ? { draftIndex: props.draftIndex } : {})}
          {...(props.draftRevision !== undefined ? { draftRevision: props.draftRevision } : {})}
          {...(props.version !== undefined ? { synopsisVersion: props.version } : {})}
          {...(props.onChange ? { onChange: props.onChange } : {})}
          {...(props.onPromptBusyChange
            ? { onPromptBusyChange: props.onPromptBusyChange }
            : {})}
          {...(props.onPromptStopReady
            ? { onPromptStopReady: props.onPromptStopReady }
            : {})}
        />
      ) : (
        <p className="sf-v2-synopsis-copy">
          {props.text.trim() || '尚无简介。可由作者补写，或在 Architect 定稿后交给简介 Agent 生成候选。'}
        </p>
      )}

      {props.aiError ? (
        <div className="sf-v2-synopsis-error" role="alert">
          <span>
            {props.aiError}
            {props.preflightMissingBases && props.preflightMissingBases.length > 0 ? (
              <span className="sf-v2-synopsis-preflight-bases">
                {props.preflightMissingBases.map((basis) => (
                  <button
                    key={basis}
                    type="button"
                    onClick={() => props.onPreflightFix?.(basis)}
                  >
                    {SYNOPSIS_COVERAGE_LABELS.find((item) => item.key === basis)?.label ?? basis}
                  </button>
                ))}
              </span>
            ) : null}
          </span>
          {props.preflightMissingBases && props.preflightMissingBases.length > 0
            && props.onPreflightFix ? (
              <button type="button" onClick={() => props.onPreflightFix?.()}>
                返回 Architect 补充结构
              </button>
            ) : null}
        </div>
      ) : null}

      {props.synopsisSaveStatus && props.bookBibleSaveStatus
        && (
          props.synopsisSaveStatus === 'saved'
          || props.synopsisSaveStatus === 'failed'
          || props.bookBibleSaveStatus === 'saved'
          || props.bookBibleSaveStatus === 'failed'
        ) ? (
          <div className="sf-v2-save-lanes" role="status" aria-label="Section Edit 保存结果">
            <div
              className="sf-v2-save-lane"
              data-status={props.synopsisSaveStatus}
              title={props.synopsisSaveError ?? undefined}
            >
              <span className="sf-v2-save-lane-dot" aria-hidden="true" />
              <div>
                <strong>作品简介</strong>
                <span>
                  {props.synopsisSaveStatus === 'saved'
                    ? 'SynopsisStore · v' + String(props.version ?? 0) + ' · clean'
                    : props.synopsisSaveStatus === 'failed'
                      ? 'working sidecar · dirty'
                      : '无需保存 · clean'}
                </span>
              </div>
              <b>
                {props.synopsisSaveStatus === 'saved'
                  ? '已提交'
                  : props.synopsisSaveStatus === 'failed'
                    ? '保存失败'
                    : props.synopsisSaveStatus === 'saving'
                      ? '保存中'
                      : '无变更'}
              </b>
            </div>
            <div
              className="sf-v2-save-lane"
              data-status={props.bookBibleSaveStatus}
              title={props.bookBibleSaveError ?? undefined}
            >
              <span className="sf-v2-save-lane-dot" aria-hidden="true" />
              <div>
                <strong>Story Frame</strong>
                <span>
                  {props.bookBibleSaveStatus === 'saved'
                    ? 'revision checkpoint · clean'
                    : props.bookBibleSaveStatus === 'failed'
                      ? 'working sidecar · dirty'
                      : '无需保存 · clean'}
                </span>
              </div>
              <b>
                {props.bookBibleSaveStatus === 'saved'
                  ? '已提交'
                  : props.bookBibleSaveStatus === 'failed'
                    ? '保存失败'
                    : props.bookBibleSaveStatus === 'saving'
                      ? '保存中'
                      : '无变更'}
              </b>
            </div>
          </div>
        ) : null}

      {!props.proposal && isGeneratingSynopsis ? (
        <footer
          className="sf-v2-synopsis-checks sf-v2-synopsis-checks-loading"
          aria-label="四要素检查等待简介生成"
        >
          <span>四要素检查</span>
          <em>等待候选生成后校验</em>
        </footer>
      ) : !props.proposal ? (
        <footer className="sf-v2-synopsis-checks">
          <span>四要素检查</span>
          {SYNOPSIS_COVERAGE_LABELS.map(({ key, label }) => (
            <span
              key={key}
              data-covered={coverage[key] ? 'true' : 'false'}
            >
              {coverage[key] ? '✓' : '○'} {label}
            </span>
          ))}
          {!props.agentValidated && missing.length > 0 ? (
            <em>作者文案可继续保存；建议补充 {missing.map((item) => item.label).join('、')}</em>
          ) : props.agentValidated ? <em>已通过 Agent 覆盖证据门禁</em> : null}
        </footer>
      ) : null}
    </section>
  )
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
  const markerPresentation = useOwnFieldMarker(props.cardId, props.field)
  const rewritePresentation = useOwnFieldRewrite(props.cardId, props.field)
  const ownsMarker = markerPresentation !== null
  const ownsRewrite = rewritePresentation !== null
  const markerHandlers = useContext(StoryFrameMarkerHandlersContext)
  // Floating path (provider present): hover the field to float the card.
  // Fallback path (no provider): keep the inline slot so the card never vanishes.
  const floating = ownsMarker && markerHandlers !== null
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
        ownsRewrite ? 'sf-v2-field-rewrite' : '',
      ].filter(Boolean).join(' ')}
      data-sf-card={props.cardId}
      data-sf-field={props.field}
      data-active={props.active ? 'true' : 'false'}
      data-marker-issue-id={ownsMarker ? markerPresentation?.issueId : undefined}
      data-rewrite-active={ownsRewrite ? 'true' : 'false'}
      data-testid={`sf-field-${props.cardId}-${props.field}`}
      onPointerEnter={
        floating
          ? (event) => markerHandlers.enter(markerPresentation.issueId, event.clientY)
          : undefined
      }
      onPointerLeave={
        floating ? () => markerHandlers.leave(markerPresentation.issueId) : undefined
      }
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
      {ownsMarker && !floating ? (
        <div className="sf-v2-marker-card-slot">
          {markerPresentation?.card}
        </div>
      ) : null}
    </div>
  )
}

function StoryFrameFieldRewriteHost({
  presentation,
  interactive = true,
}: {
  presentation: StoryFrameRewritePresentation
  interactive?: boolean
}): JSX.Element {
  const localized = useMemo<SectionRewriteTarget>(() => ({
    ...presentation.rewriteTarget,
    slot: {
      ...presentation.rewriteTarget.slot,
      originalText: presentation.originalText,
      candidate: presentation.candidateText,
    },
  }), [presentation])
  const trace = useWorkshopRewriteTrace(localized)
  if (!trace) {
    return (
      <>
        {localized.slot.view === 'old'
          ? presentation.originalText
          : presentation.candidateText}
      </>
    )
  }
  return (
    <RewriteCoverView
      target={localized}
      trace={trace}
      interactive={interactive}
    />
  )
}

function ReadOnlyTextValue(props: {
  controlId: string
  value: string
  testId: string
  evidence?: string | undefined
  severity?: 'block' | 'warn' | 'info' | undefined
  rewritePresentation?: StoryFrameRewritePresentation | null
}) {
  const visibleValue = props.rewritePresentation
    ? props.rewritePresentation.rewriteTarget.slot.view === 'old'
      ? props.rewritePresentation.originalText
      : props.rewritePresentation.candidateText
    : props.value
  const empty = visibleValue.trim().length === 0
  const needle = (props.evidence ?? '').trim()
  const hit = !empty && needle.length > 0 ? props.value.indexOf(needle) : -1
  return (
    <output
      id={props.controlId}
      className={
        empty ? 'sf-v2-readonly-value sf-v2-readonly-empty' : 'sf-v2-readonly-value'
      }
      data-testid={props.testId}
      data-empty={empty ? 'true' : 'false'}
    >
      {props.rewritePresentation ? (
        <StoryFrameFieldRewriteHost presentation={props.rewritePresentation} />
      ) : empty ? (
        '未填写'
      ) : hit >= 0 ? (
        <>
          {props.value.slice(0, hit)}
          <mark
            className={`sf-v2-mark${props.severity ? ` sf-v2-mark-${props.severity}` : ''}`}
            data-evidence-mark="true"
          >
            {props.value.slice(hit, hit + needle.length)}
          </mark>
          {props.value.slice(hit + needle.length)}
        </>
      ) : (
        props.value
      )}
    </output>
  )
}

/** A visible but low-noise reference to an existing canonical Codex entry. */
function CodexEntryIdPill(props: {
  controlId?: string
  value: string
  testId?: string
  children?: ReactNode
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
      {props.children ?? (empty ? '未关联 Codex 条目' : props.value)}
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
  const marker = useOwnFieldMarker(props.cardId, props.field)
  const rewrite = useOwnFieldRewrite(props.cardId, props.field)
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
          evidence={marker?.evidence}
          severity={marker?.severity}
          rewritePresentation={rewrite}
        />
      ) : (
        <textarea
          id={id}
          className="sf-v2-textarea"
          rows={props.rows ?? 3}
          value={props.value}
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
  const rewrite = useOwnFieldRewrite(cardId, field)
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
          >
            {rewrite ? <StoryFrameFieldRewriteHost presentation={rewrite} /> : undefined}
          </CodexEntryIdPill>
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
  const rewrite = useOwnFieldRewrite(cardId, field)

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
          {rewrite ? (
            <StoryFrameFieldRewriteHost presentation={rewrite} />
          ) : entryIds.length > 0 ? (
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
  bookId,
  draftIndex,
  draftRevision,
  synopsis = '',
  bookTitle = '',
  synopsisSource,
  synopsisVersion,
  synopsisAgentValidated = false,
  synopsisReadOnly = false,
  synopsisEditing,
  synopsisProposal = null,
  synopsisCandidateSet = null,
  synopsisCandidateWorkset = null,
  synopsisCandidateId = 'A',
  synopsisCandidateStale = false,
  synopsisPreflightMissingBases = [],
  synopsisAiBusy = false,
  synopsisPromptBusy = false,
  synopsisAiError = null,
  synopsisSaveStatus = 'idle',
  synopsisSaveError = null,
  bookBibleSaveStatus = 'idle',
  bookBibleSaveError = null,
  onSynopsisChange,
  onSynopsisPromptBusyChange,
  onSynopsisPromptStopReady,
  onSynopsisAiRevise,
  onSynopsisAiRetry,
  onSynopsisCandidateRegenerate,
  onSynopsisPreflightFix,
  onSynopsisProposalAccept,
  onSynopsisProposalDismiss,
  onSynopsisCandidateSelect,
  onChange,
  onFieldFocus,
  activeCardId,
  readOnly = false,
  disabled = false,
  focusRequest = null,
  markerPresentation = null,
  rewritePresentation = null,
}: StoryFrameV2BoardProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  // React useId → instance-unique IDREF prefix (multi-board safe)
  const rawId = useId()
  const idPrefix = rawId.replace(/:/g, '')
  const partial = isStoryFramePartialDocument(document)
  const locked = readOnly || disabled || partial
  const [activeFieldKey, setActiveFieldKey] = useState<string | null>(null)
  const [viewportSectionId, setViewportSectionId] =
    useState<StoryFrameSectionId>('synopsis')
  const handledFocusNonce = useRef<number | null>(null)

  const orderedCards = useMemo(
    () => STORY_FRAME_CARD_ORDER.map((id) => resolveViewCard(document, id)),
    [document],
  )

  // ── CommentOverlay seam ──────────────────────────────────────────────
  // When a CommentOverlayProvider is present (SectionDeck), the presented
  // marker registers one floating anchor; otherwise the FieldShell inline
  // slot stays as the no-provider fallback. Registration deps are kept to
  // stable primitives — the card ReactNode (rebuilt every render upstream)
  // rides a ref so it never triggers re-registration.
  const commentOverlay = useOptionalCommentOverlay()
  const markerCardRef = useRef<ReactNode>(null)
  markerCardRef.current = markerPresentation?.card ?? null
  const markerIssueId = markerPresentation?.issueId ?? null
  const markerCardId = markerPresentation?.target.cardId ?? null
  const markerField = markerPresentation?.target.field ?? null
  const markerEvidence = markerPresentation?.evidence ?? ''
  const markerSeverity = markerPresentation?.severity ?? ''
  const markedFieldValue = useMemo(() => {
    if (!markerCardId || !markerField) return ''
    const card = resolveViewCard(document, markerCardId)
    const value = (card as unknown as Record<string, unknown>)[markerField]
    return Array.isArray(value) ? value.join(' ') : String(value ?? '')
  }, [document, markerCardId, markerField])

  useEffect(() => {
    if (!commentOverlay || !markerIssueId || !markerCardId || !markerField) return
    const issueId = markerIssueId
    const fieldSelector = `[data-testid="sf-field-${markerCardId}-${markerField}"]`
    const findField = (): HTMLElement | null =>
      rootRef.current?.querySelector<HTMLElement>(fieldSelector) ?? null
    return commentOverlay.registerAnchor({
      issueId,
      section: 'storyFrame',
      validityToken: [
        issueId,
        markerCardId,
        markerField,
        markerSeverity,
        markerEvidence,
        markedFieldValue,
      ].join(':'),
      renderCard: () => markerCardRef.current,
      getFragments: () => {
        const field = findField()
        if (!field) return []
        // Evidence hit → the <mark> rects; miss → the whole field container.
        const mark = field.querySelector<HTMLElement>('mark[data-evidence-mark]')
        return Array.from((mark ?? field).getClientRects())
      },
      getScrollOwner: () => findNearestSectionCanvas(rootRef.current),
      scrollLocallyIntoView: () => {
        let attempts = 12
        const run = () => {
          const el = findField()
          const owner = findNearestSectionCanvas(rootRef.current)
          if (el && owner && el.getClientRects().length > 0) {
            centerElementLocally(owner, el, 'vertical')
            return
          }
          attempts -= 1
          if (attempts > 0) requestAnimationFrame(run)
        }
        requestAnimationFrame(run)
      },
    })
  }, [
    commentOverlay,
    markerIssueId,
    markerCardId,
    markerField,
    markerSeverity,
    markerEvidence,
    markedFieldValue,
  ])

  const markerHandlers = useMemo<StoryFrameMarkerHandlers | null>(() => {
    if (!commentOverlay || markerIssueId === null) return null
    return {
      enter: (issueId, pointerY) => commentOverlay.enterAnchor(issueId, pointerY),
      leave: (issueId) => commentOverlay.leaveAnchor(issueId),
    }
  }, [commentOverlay, markerIssueId])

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

  const locateSection = useCallback(
    (sectionId: StoryFrameSectionId) => {
      const section = queryInBoard(
        sectionId === 'synopsis'
          ? '[data-testid="sf-section-synopsis"]'
          : `[data-testid="sf-card-${sectionId}"]`,
      )
      const heading = section?.querySelector<HTMLElement>('.sf-v2-card-head') ?? null
      const target = heading ?? section
      if (!target) return
      setActiveFieldKey(null)
      setViewportSectionId(sectionId)
      scrollStoryFrameSectionIntoCanvas(target)
    },
    [queryInBoard],
  )

  // External focus request seam — root-scoped; re-run when nonce changes
  useEffect(() => {
    if (!focusRequest) {
      // The active-field stroke is navigation feedback owned by the external
      // request. Accept/dismiss clears that request, so release the stroke too
      // instead of leaving revision chrome behind on the settled document.
      setActiveFieldKey((current) => current === null ? current : null)
      return
    }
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
   * Keep a two-section window in the focus rail: the current coordinate and a
   * preview of the next one. The window advances with the manuscript reading
   * line without squeezing all four sections into the viewport.
   */
  useLayoutEffect(() => {
    const root = rootRef.current
    const canvas = findNearestSectionCanvas(root)
    if (!root || !canvas) return

    const syncViewportRail = () => {
      root.style.setProperty(
        '--sf-v2-rail-height',
        `${Math.max(220, canvas.clientHeight)}px`,
      )

      const readingLine = canvas.getBoundingClientRect().top
        + Math.min(Math.max(canvas.clientHeight * 0.18, 24), 72)
      const sections = Array.from(
        root.querySelectorAll<HTMLElement>('[data-sf-section-id]'),
      )
      let nearest: { id: StoryFrameSectionId; distance: number } | null = null
      for (const section of sections) {
        const id = section.dataset.sfSectionId as StoryFrameSectionId | undefined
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
        setViewportSectionId((current) => current === nearest.id ? current : nearest.id)
      }
    }

    syncViewportRail()
    canvas.addEventListener('scroll', syncViewportRail, { passive: true })
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(syncViewportRail)
    observer?.observe(canvas)

    return () => {
      canvas.removeEventListener('scroll', syncViewportRail)
      observer?.disconnect()
    }
  }, [])

  const isFieldActive = (cardId: string, field: string) =>
    activeFieldKey === fieldActiveKey(cardId, field)
  const highlightedSectionId: StoryFrameSectionId = activeCardId
    ?? viewportSectionId
  const highlightedSectionIndex = STORY_FRAME_SECTION_ORDER.indexOf(
    highlightedSectionId,
  )
  const railWindowStart = Math.min(
    Math.max(highlightedSectionIndex, 0),
    STORY_FRAME_SECTION_ORDER.length - 2,
  )

  return (
    <StoryFrameRewriteContext.Provider value={rewritePresentation}>
      <StoryFrameMarkerContext.Provider value={markerPresentation}>
        <StoryFrameMarkerHandlersContext.Provider value={markerHandlers}>
        <div
          ref={rootRef}
          className="sf-v2-board"
          data-testid="story-frame-v2-board"
          data-scroll-contract="none"
          data-readonly={locked ? 'true' : 'false'}
          data-partial={partial ? 'true' : 'false'}
          data-active-field={activeFieldKey ?? ''}
          data-marker-active={markerPresentation ? 'true' : 'false'}
          data-rewrite-active={rewritePresentation ? 'true' : 'false'}
        >
        <div className="sf-v2-layout">
          {/* Two-section focus window: current coordinate plus the next preview. */}
          <nav
            className="sf-v2-locator-rail"
            data-testid="sf-v2-locator-rail"
            data-window-start={railWindowStart}
            data-active-card={highlightedSectionId}
            aria-label="Story Frame 段落坐标"
          >
            <div className="sf-v2-rail-viewport">
              <div className="sf-v2-rail-track">
                {STORY_FRAME_SECTION_ORDER.map((id, index) => {
                  const isSynopsis = id === 'synopsis'
                  const filled = isSynopsis
                    ? synopsis.trim().length > 0
                    : isCardFilled(resolveViewCard(document, id))
                  const [railTitle, railSubtitle] = isSynopsis
                    ? ['作品', '简介'] as const
                    : CARD_RAIL_TITLES[id]
                  const sectionTitle = isSynopsis ? '作品简介' : CARD_TITLES[id]
                  return (
                    <div
                      key={id}
                      className="sf-v2-rail-group"
                      data-card={id}
                      data-active={highlightedSectionId === id ? 'true' : 'false'}
                      data-testid={`sf-rail-group-${id}`}
                    >
                      <button
                        type="button"
                        className="sf-v2-rail-card"
                        data-status={filled ? 'complete' : 'pending'}
                        data-active={highlightedSectionId === id ? 'true' : 'false'}
                        data-testid={`sf-rail-card-${id}`}
                        onClick={() => locateSection(id)}
                        aria-current={highlightedSectionId === id ? 'step' : undefined}
                      >
                        <span className="sf-v2-rail-index">{String(index).padStart(2, '0')}</span>
                        <span className="sf-v2-rail-state" aria-hidden="true" />
                        <span className="sf-v2-rail-copy">
                          <span className="sf-v2-rail-title">{sectionTitle}</span>
                          <span className="sf-v2-rail-short-title" aria-hidden="true">
                            <span>{railTitle}</span>
                            <span>{railSubtitle}</span>
                          </span>
                        </span>
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          </nav>

          <div className="sf-v2-main">
            <div className="sf-v2-cards">
              <SynopsisPanel
                idPrefix={idPrefix}
                text={synopsis}
                bookTitle={bookTitle}
                agentValidated={synopsisAgentValidated}
                editing={synopsisEditing ?? (!locked && !synopsisReadOnly)}
                readOnly={synopsisReadOnly}
                proposal={synopsisProposal}
                candidateSet={synopsisCandidateSet}
                candidateWorkset={synopsisCandidateWorkset}
                candidateId={synopsisCandidateId}
                candidateStale={synopsisCandidateStale}
                preflightMissingBases={synopsisPreflightMissingBases}
                aiBusy={synopsisAiBusy}
                promptBusy={synopsisPromptBusy}
                aiError={synopsisAiError}
                synopsisSaveStatus={synopsisSaveStatus}
                synopsisSaveError={synopsisSaveError}
                bookBibleSaveStatus={bookBibleSaveStatus}
                bookBibleSaveError={bookBibleSaveError}
                {...(bookId ? { bookId } : {})}
                {...(draftIndex !== undefined ? { draftIndex } : {})}
                {...(draftRevision !== undefined ? { draftRevision } : {})}
                {...(synopsisSource ? { source: synopsisSource } : {})}
                {...(synopsisVersion !== undefined ? { version: synopsisVersion } : {})}
                {...(onSynopsisChange ? { onChange: onSynopsisChange } : {})}
                {...(onSynopsisPromptBusyChange
                  ? { onPromptBusyChange: onSynopsisPromptBusyChange }
                  : {})}
                {...(onSynopsisPromptStopReady
                  ? { onPromptStopReady: onSynopsisPromptStopReady }
                  : {})}
                {...(onSynopsisAiRevise ? { onAiRevise: onSynopsisAiRevise } : {})}
                {...(onSynopsisAiRetry ? { onAiRetry: onSynopsisAiRetry } : {})}
                {...(onSynopsisCandidateRegenerate
                  ? { onCandidateRegenerate: onSynopsisCandidateRegenerate }
                  : {})}
                {...(onSynopsisPreflightFix
                  ? { onPreflightFix: onSynopsisPreflightFix }
                  : {})}
                {...(onSynopsisProposalAccept
                  ? { onProposalAccept: onSynopsisProposalAccept }
                  : {})}
                {...(onSynopsisProposalDismiss
                  ? { onProposalDismiss: onSynopsisProposalDismiss }
                  : {})}
                {...(onSynopsisCandidateSelect
                  ? { onCandidateSelect: onSynopsisCandidateSelect }
                  : {})}
              />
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
                        data-sf-section-id="conflict_stakes"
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
                        data-sf-section-id="stage_layers"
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
                    data-sf-section-id={card.id}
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
        </StoryFrameMarkerHandlersContext.Provider>
      </StoryFrameMarkerContext.Provider>
    </StoryFrameRewriteContext.Provider>
  )
}
