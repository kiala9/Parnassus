import { useCallback, useEffect, useMemo, useRef, useState, useReducer } from 'react'
import { createPortal } from 'react-dom'
import {
  encodeStoryFrameDocumentV2,
  parseArchitectCodexEntries as parseCodexSectionJson,
  parseStoryFrameDocumentV2,
  type BookBibleFormatReport,
} from '@muses/writing-formats'
import { normalizeSynopsisComparisonText } from '@muses/writing-contracts'
import type {
  ArchitectCodexEntries,
  SynopsisCandidateId,
  SynopsisCandidateSetRead,
  SynopsisCoverageBasis,
  SynopsisPhase,
  SynopsisVersionSource,
  SynopsisWorksetBinding,
  SynopsisWorkset,
  StoryFrameSemanticTarget,
  StoryFrameDocumentV2,
  StoryFramePartialDocument,
} from '@muses/writing-contracts'
import type {
  BookBibleDraftEditableContent,
  BookBibleDraftWithDiff,
  IpcResponse,
  MarkerIssue,
  SynopsisStateView,
  WorkingSidecar,
} from '../../../../../shared/ipc-contract'
import {
  useBookBibleDrafts,
} from '../../../hooks/use-bookbible-drafts'
import { useBookBibleRun } from '../../../hooks/use-bookbible-run'
import { useWorkshopAuditTab } from '../../../hooks/useWorkshopAuditTab'
import {
  IconCheck,
  IconEye,
  IconLock,
  IconRetry,
  IconSparkle,
  IconX,
} from '../../icons'
import { ArchitectRunControl } from './ArchitectRunControl'

import { DraftStrip, nextManualRevisionLabel } from './DraftStrip'
import { SectionDeck, generatingSectionStatus, type SectionDeckMeta } from './SectionDeck'

import {
  SectionPanel,
  type SectionPanelCustomBodyContext,
  type SectionPanelProps,
} from './SectionPanel'
import {
  isStoryFramePartialDocument,
  StoryFrameV2Board,
  type StoryFrameFocusRequest,
  type StoryFrameMarkerPresentation,
  type StoryFrameRewritePresentation,
} from './StoryFrameV2Board'
import {
  ArchitectCodexDraftPanel,
  parseArchitectCodexEntries,
  type ArchitectCodexEntriesParseResult,
  type ArchitectCodexMarkerPresentation,
  type ArchitectCodexSemanticHighlight,
} from './ArchitectCodexDraftPanel'
import {
  deriveSecretFinalizationTasks,
  SECRET_FINALIZATION_REASON_LABEL,
} from './secret-finalization'
import { AuditPanel } from './AuditPanel'
import { AuditPreviewIsland } from './AuditPreviewIsland'
import { WorkshopFooter } from './WorkshopFooter'
import { workshopReducer, initialState } from './workshop-reducer'
import { DraftEditProvider, useDraftEdit } from './DraftEditContext'
import { MarkerRevisionProvider, useMarkerRevision } from './MarkerRevisionContext'
import {
  hasDirtyFields as computeHasDirtyFields,
  type DraftEditState,
  type DraftEditableField,
  type EditableField,
} from './draft-edit-reducer'
import {
  isFoundationV2Content,
  editableWorkshopFieldsFor,
  parseEditableFoundationContent,
  readWorkshopSection,
  replaceWorkshopTextSection,
  sectionFingerprint,
  workshopSectionsFor,
  type WorkshopSectionId,
} from '../../../../../shared/bookbible-draft-content'
import { isLocked as computeMarkerLocked } from './marker-revision-reducer'
import { useDraftAutoSave, getBookBibleClientSessionId } from '../../../hooks/use-draft-autosave'
import { registerWorkshopDirtyGuard } from '../outline-workshop/workshop-dirty-registry'
import {
  checkHarness,
  computeDiffStats,
  type FieldDiffStats,
  type HarnessResult,
} from '../../../../../shared/bookbible-diff'
import {
  describeFormatGateError,
  formatReportTouchesContent,
  isSectionFormatBlocked,
  isStructuredLocalBlocking,
  pickAcceptFormatRepairField,
  seedEditableFromAcceptFormatReport,
  selectMatchingSectionReport,
  sectionOriginalSource,
  type StructuredLocalEditorState,
} from './format-report-ui'
import {
  isV2AnomalousMarkerIssue,
  readSemanticTarget,
  resolveSemanticIssueLocation,
} from './semantic-marker-target'
import { applySectionRevisionChanges } from './section-revision-projection'

type WorkshopDeckSection = Exclude<WorkshopSectionId, 'synopsis'>

interface IndependentSynopsisView {
  readonly text: string
  readonly phase: SynopsisPhase
  readonly version: number
  readonly source: SynopsisVersionSource | undefined
}

function resolveSynopsisCheckpoint(
  independent: IndependentSynopsisView,
  editable: BookBibleDraftEditableContent,
): { text: string; version: number } {
  if (independent.version > 0) {
    return { text: independent.text, version: independent.version }
  }
  return {
    text: isFoundationV2Content(editable) ? editable.synopsis ?? '' : '',
    version: 0,
  }
}

interface SynopsisGenerationContext {
  readonly bookId: string
  readonly draftIndex: number
  readonly draftRevision: number
  readonly synopsisVersion: number
  /** Exact unsaved author text used as this run's intent baseline. */
  readonly intentText: string | null
}

const SYNOPSIS_GENERATION_ERROR_MESSAGE = '简介生成失败，设定稿已保留。请重试。'

const SYNOPSIS_BASIS_LABELS: Readonly<Record<SynopsisCoverageBasis, string>> = {
  titleExplanation: '书名成立',
  crisis: '具体危机',
  cheatMechanism: '能力／核心玩法',
  hook: '追读钩子',
}

function synopsisPreflightBasesFromError(error: unknown): readonly SynopsisCoverageBasis[] {
  const message = error instanceof Error ? error.message : String(error)
  const match = message.match(/missing legal support for:\s*([^\n]+)/i)
  if (!match) return []
  return match[1]!.split(',').map((value) => value.trim()).filter(
    (basis): basis is SynopsisCoverageBasis => basis in SYNOPSIS_BASIS_LABELS,
  )
}

interface FrozenSynopsisCandidateContext extends SynopsisGenerationContext {
  readonly schemaVersion: 2 | 3
  readonly origin: 'persisted' | 'transient'
  readonly worksetBinding?: SynopsisWorksetBinding
}

function synopsisBindingsEqual(
  actual: SynopsisWorksetBinding,
  expected: SynopsisWorksetBinding,
): boolean {
  return actual.compilerVersion === expected.compilerVersion
    && actual.worksetDigest === expected.worksetDigest
    && actual.sourceRevisionRefs.length === expected.sourceRevisionRefs.length
    && actual.sourceRevisionRefs.every(
      (ref, index) => ref === expected.sourceRevisionRefs[index],
    )
}

function synopsisContextsEqual(
  actual: SynopsisGenerationContext,
  expected: SynopsisGenerationContext,
): boolean {
  return actual.bookId === expected.bookId
    && actual.draftIndex === expected.draftIndex
    && actual.draftRevision === expected.draftRevision
    && actual.synopsisVersion === expected.synopsisVersion
    && actual.intentText === expected.intentText
}

function synopsisCandidateBindingMatchesContext(
  bookId: string,
  candidateSet: Extract<SynopsisCandidateSetRead, { readonly schemaVersion: 3 }>,
  draftIndex: number,
  draftRevision: number,
  activeSynopsisVersion: number,
  workset?: SynopsisWorkset,
  intentText?: string | null,
): boolean {
  const refs = candidateSet.worksetBinding.sourceRevisionRefs
  const bookRefs = refs.filter((ref) => ref.startsWith('book:'))
  const draftRefs = refs.filter((ref) => ref.startsWith('draft:'))
  const synopsisRefs = refs.filter((ref) => ref.startsWith('synopsis:'))
  const expectedSynopsisRef = activeSynopsisVersion > 0
    ? `synopsis:${bookId}:version:${activeSynopsisVersion}`
    : null
  const intentItem = workset?.items.find(
    (item) => item.kind === 'current-synopsis' && item.visibility === 'public',
  )
  const expectedIntentPrefix = intentItem
    && workset
    && intentText
    && synopsisBindingsEqual(candidateSet.worksetBinding, {
      compilerVersion: workset.compilerVersion,
      sourceRevisionRefs: [...workset.sourceRevisionRefs],
      worksetDigest: workset.worksetDigest,
    })
    && normalizeSynopsisComparisonText(intentItem.text)
      === normalizeSynopsisComparisonText(intentText)
    ? `synopsis:${bookId}:intent:sha256:`
    : null
  return bookRefs.length === 1
    && bookRefs[0]!.startsWith(`book:${bookId}:metadata:`)
    && draftRefs.length === 1
    && draftRefs[0] === `draft:${draftIndex}:revision:${draftRevision}`
    && (synopsisRefs.length === 0
      ? expectedSynopsisRef === null && expectedIntentPrefix === null
      : synopsisRefs.length === 1
        && (
          synopsisRefs[0] === expectedSynopsisRef
          || (expectedIntentPrefix !== null && synopsisRefs[0]!.startsWith(expectedIntentPrefix))
        ))
}

function freezeSynopsisCandidateContext(
  context: SynopsisGenerationContext,
  candidateSet: SynopsisCandidateSetRead,
  origin: FrozenSynopsisCandidateContext['origin'],
): FrozenSynopsisCandidateContext {
  return candidateSet.schemaVersion === 3
    ? {
        ...context,
        origin,
        schemaVersion: 3,
        worksetBinding: {
          ...candidateSet.worksetBinding,
          sourceRevisionRefs: [...candidateSet.worksetBinding.sourceRevisionRefs],
        },
      }
    : { ...context, origin, schemaVersion: 2 }
}

export function shouldPresentSynopsisCandidateSet(
  bookId: string,
  candidateSet: SynopsisCandidateSetRead,
  activeSynopsisVersion: number,
  draftIndex: number,
  draftRevision: number,
  workset?: SynopsisWorkset,
  intentText?: string | null,
): boolean {
  if (candidateSet.schemaVersion === 2) {
    // V2 has no immutable provenance binding. Once an independent synopsis
    // exists, or the draft has moved beyond its original revision, the old
    // artifact cannot prove it belongs to the active context.
    return activeSynopsisVersion === 0 && draftRevision === 1
  }
  return synopsisCandidateBindingMatchesContext(
    bookId,
    candidateSet,
    draftIndex,
    draftRevision,
    activeSynopsisVersion,
    workset,
    intentText,
  )
}

function synopsisCandidateWasAlreadyAccepted(
  candidateSet: SynopsisCandidateSetRead | undefined,
  synopsisText: string,
): boolean {
  const accepted = synopsisText.trim()
  return accepted.length > 0
    && Boolean(candidateSet?.candidates.some((candidate) => candidate.text.trim() === accepted))
}

function bookBibleOnlyEditState(state: DraftEditState): DraftEditState {
  if (state.mode !== 'working' && state.mode !== 'saving') return state
  if (
    !isFoundationV2Content(state.editDraft)
    || !isFoundationV2Content(state.original)
  ) {
    return state
  }
  return {
    ...state,
    editDraft: replaceWorkshopTextSection(
      state.editDraft,
      'synopsis',
      readWorkshopSection(state.original, 'synopsis'),
    ),
    editingFields: state.editingFields.filter((field) => field !== 'synopsis'),
  }
}

export interface ArchitectWorkshopProps {
  onClose?: () => void
  bookId: string
  bookTitle: string
  /** Missing on old renderer fixtures; live BookSummary is always normalized. */
  foundationVersion?: 1 | 2
  /** Chapter prose makes a foundation migration unsafe. */
  canUpgradeFoundation?: boolean
  currentChapter?: number | null
  canonicalSynopsis?: string
  synopsisPhase?: SynopsisPhase
  synopsisVersion?: number
  synopsisSource?: SynopsisVersionSource
}

export function synopsisPromptBlocksSectionToggle(
  field: DraftEditableField,
  synopsisPromptBusy: boolean,
): boolean {
  return field === 'storyFrame' && synopsisPromptBusy
}

const SECTION_LABELS: Readonly<Record<WorkshopSectionId, string>> = {
  synopsis: '作品简介',
  storyFrame: 'Story Frame',
  volumeMap: '卷纲',
  roles: '角色',
  bookRules: '规则',
  codexEntries: 'Codex 草稿',
  pendingHooks: '初始伏笔',
}

function extractEditable(draft: BookBibleDraftWithDiff): BookBibleDraftEditableContent {
  return parseEditableFoundationContent(draft.architectOutput)
}

interface DraftSyncSnapshot {
  draftIndex: number
  activeRevision: number
  revisionCount: number
  contentFingerprint: string
}

function editableFingerprint(content: BookBibleDraftEditableContent): string {
  return editableWorkshopFieldsFor(content)
    .map((field) => `${field}:${sectionFingerprint(content, field)}`)
    .join('\u001f')
}

type StoryFrameBoardDocument = StoryFrameDocumentV2 | StoryFramePartialDocument

function parseStoryFrameBoardDocument(raw: string): StoryFrameBoardDocument | null {
  try {
    return parseStoryFrameDocumentV2(raw).document
  } catch {
    return null
  }
}

function parseCodexPanelEntries(
  rawBuffer: string | undefined,
  canonical: ArchitectCodexEntries,
): unknown {
  if (rawBuffer === undefined || rawBuffer.trim().length === 0) return canonical
  try {
    return JSON.parse(rawBuffer) as unknown
  } catch {
    return rawBuffer
  }
}

function parseCodexRepairRaw(raw: string): ArchitectCodexEntriesParseResult {
  let decoded: unknown
  try {
    decoded = JSON.parse(raw) as unknown
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'JSON 解析失败',
    }
  }
  return parseArchitectCodexEntries(decoded)
}

function blockedCodexOriginalSource(
  report: BookBibleFormatReport | null | undefined,
): string | null {
  if (!isSectionFormatBlocked(report?.codexEntries)) return null
  return sectionOriginalSource(report?.codexEntries)
}

function storyFrameFocusRequest(
  context: SectionPanelCustomBodyContext,
): StoryFrameFocusRequest | null {
  if (!context.scrollRequest || !context.scrollIssue) return null
  const target = readSemanticTarget(context.scrollIssue)
  if (!target || target.section !== 'story_frame') return null
  const storyTarget: StoryFrameSemanticTarget = target
  return {
    target: storyTarget,
    nonce: context.scrollRequest.nonce,
  }
}

function storyFrameMarkerPresentation(
  context: SectionPanelCustomBodyContext,
): StoryFrameMarkerPresentation | null {
  const issue = context.markerIssue
  if (!issue || !context.renderMarkerIssueCard) return null
  const target = readSemanticTarget(issue)
  if (!target || target.section !== 'story_frame') return null
  return {
    target,
    issueId: issue.id,
    card: context.renderMarkerIssueCard(issue),
    evidence: issue.evidence,
    severity: issue.severity,
  }
}

const SYNOPSIS_SOURCE_LABELS: Readonly<Record<SynopsisVersionSource, string>> = {
  author: '作者',
  synopsis: 'Synopsis',
  architect: 'Architect（旧）',
  legacy: '旧版迁移',
  restore: '历史恢复',
}

const DRAFT_SOURCE_LABELS: Readonly<Record<
  NonNullable<BookBibleDraftWithDiff['revisions']>[number]['source'],
  string
>> = {
  architect: 'Architect 候选',
  manual: '作者修订',
  'ai-revise': 'AI 修订',
  'user-live-edit': '作者修订',
}

function storyFrameSemanticValue(
  document: StoryFrameBoardDocument,
  target: StoryFrameSemanticTarget,
): string | null {
  const card = document.cards.find((candidate) => candidate.id === target.cardId)
  if (!card) return null
  const value = (card as unknown as Record<string, unknown>)[target.field]
  if (Array.isArray(value)) {
    return value.every((entry) => typeof entry === 'string')
      ? value.join(' · ')
      : null
  }
  return typeof value === 'string' ? value : null
}

function storyFrameRewritePresentation(
  context: SectionPanelCustomBodyContext,
  source: string,
  sourceDocument: StoryFrameBoardDocument,
): StoryFrameRewritePresentation | null {
  const { rewriteIssue, rewriteTarget } = context
  if (
    !rewriteTarget
    || !rewriteIssue
    || rewriteIssue.id !== rewriteTarget.slot.issueId
    || rewriteIssue.section !== 'storyFrame'
  ) {
    return null
  }
  const resolved = resolveSemanticIssueLocation(rewriteIssue, source)
  if (resolved.status !== 'available' || resolved.target.section !== 'story_frame') {
    return null
  }
  const candidateSource = applySectionRevisionChanges(
    source,
    rewriteTarget.slot.changes,
  )
  if (candidateSource === null) return null
  const candidateDocument = parseStoryFrameBoardDocument(candidateSource)
  if (!candidateDocument) return null
  const originalText = storyFrameSemanticValue(sourceDocument, resolved.target)
  const candidateText = storyFrameSemanticValue(candidateDocument, resolved.target)
  if (originalText === null || candidateText === null) return null
  return {
    target: resolved.target,
    originalText,
    candidateText,
    rewriteTarget,
  }
}

/** Codex character locate — only when scrollIssue resolves to codex_entries. */
function codexSemanticHighlight(
  context: SectionPanelCustomBodyContext,
): ArchitectCodexSemanticHighlight | null {
  if (!context.scrollRequest || !context.scrollIssue) return null
  const target = readSemanticTarget(context.scrollIssue)
  if (
    !target
    || target.section !== 'codex_entries'
    || target.kind !== 'character'
  ) {
    return null
  }
  return {
    entryId: target.entryId,
    field: target.field,
    nonce: context.scrollRequest.nonce,
  }
}

function codexMarkerPresentation(
  context: SectionPanelCustomBodyContext,
): ArchitectCodexMarkerPresentation | null {
  const issue = context.markerIssue
  if (!issue || !context.renderMarkerIssueCard) return null
  const target = readSemanticTarget(issue)
  if (
    !target
    || target.section !== 'codex_entries'
    || target.kind !== 'character'
  ) {
    return null
  }
  return {
    entryId: target.entryId,
    field: target.field,
    issueId: issue.id,
    card: context.renderMarkerIssueCard(issue),
  }
}

function sameDraftSyncSnapshot(
  a: DraftSyncSnapshot | null,
  b: DraftSyncSnapshot,
): boolean {
  return a !== null &&
    a.draftIndex === b.draftIndex &&
    a.activeRevision === b.activeRevision &&
    a.revisionCount === b.revisionCount &&
    a.contentFingerprint === b.contentFingerprint
}

function resolveUiActiveRevision(
  editState: DraftEditState,
  activeDraft: BookBibleDraftWithDiff | null,
): number {
  if (editState.mode === 'viewing') return editState.activeRevision
  if (editState.mode === 'working' || editState.mode === 'saving') {
    return editState.baseRevision
  }
  return activeDraft?.activeRevision ?? 1
}

interface SidecarPrompt {
  draftIndex: number
  sidecar: WorkingSidecar
  original: BookBibleDraftEditableContent
}

function formatSidecarAge(updatedAt: string): string {
  const elapsedMs = Date.now() - new Date(updatedAt).getTime()
  if (!Number.isFinite(elapsedMs) || elapsedMs < 60_000) return '刚刚'
  const minutes = Math.floor(elapsedMs / 60_000)
  if (minutes < 60) return `${minutes}分钟前`
  const hours = Math.floor(elapsedMs / 3_600_000)
  if (hours < 24) return `${hours}小时前`
  const days = Math.floor(elapsedMs / 86_400_000)
  return `${days}天前`
}

export function ArchitectWorkshop(props: ArchitectWorkshopProps) {
  return (
    <DraftEditProvider>
      <MarkerRevisionProvider>
        <ArchitectWorkshopBody {...props} />
      </MarkerRevisionProvider>
    </DraftEditProvider>
  )
}

function ArchitectWorkshopBody({
  bookId,
  bookTitle,
  onClose,
  foundationVersion = 1,
  canUpgradeFoundation = false,
  canonicalSynopsis = '',
  synopsisPhase = 'pre-bible',
  synopsisVersion = 0,
  synopsisSource,
}: ArchitectWorkshopProps) {
  const [independentSynopsis, setIndependentSynopsis] =
    useState<IndependentSynopsisView>({
      text: canonicalSynopsis,
      phase: synopsisPhase,
      version: synopsisVersion,
      source: synopsisSource,
    })

  useEffect(() => {
    setIndependentSynopsis({
      text: canonicalSynopsis,
      phase: synopsisPhase,
      version: synopsisVersion,
      source: synopsisSource,
    })
  }, [bookId, canonicalSynopsis, synopsisPhase, synopsisSource, synopsisVersion])

  const applySavedSynopsis = useCallback((
    saved: SynopsisStateView,
  ): void => {
    const active = saved.versions.find(
      (version) => version.version === saved.activeVersion,
    )
    setIndependentSynopsis({
      text: saved.text,
      phase: saved.phase,
      version: saved.activeVersion,
      source: active?.source,
    })
  }, [])

  const {
    drafts,
    finalIndex,
    loading,
    openDraft,
    refresh,
    invalidateDraft,
    requestRevisionReaudit,
  } = useBookBibleDrafts(bookId)
  const bookbibleRun = useBookBibleRun()
  const activeBookBibleRun =
    bookbibleRun !== null
    && bookbibleRun.status === 'running'
    && bookbibleRun.bookId === bookId
      ? bookbibleRun
      : null
  const [activeDraft, setActiveDraft] = useState<BookBibleDraftWithDiff | null>(null)
  const {
    tab: auditTabEntry,
    active: auditTabActive,
    openTab,
    closeTab: closeAuditTab,
    hostElement: auditHostElement,
  } = useWorkshopAuditTab()

  // Mounted guard: a pending verifyAndOpenAudit can resolve after the Workshop
  // unmounts (Task 3 cleanup closes the tab). Without this gate the late
  // openTab would resurrect a dangling tab with no portal source.
  const mountedRef = useRef(true)

  // D3 transient input-island preview state (hover/focus → read-only island;
  // click / 固定到侧栏 → promote to Transcript tab).
  const auditTriggerRef = useRef<HTMLButtonElement>(null)
  const auditIslandRef = useRef<HTMLDivElement>(null)
  const auditCloseTimerRef = useRef<number | null>(null)
  // One-shot: Escape restores focus to the trigger without re-opening preview.
  // Cleared synchronously after the programmatic focus so genuine keyboard
  // focus on a later turn is not suppressed.
  const suppressPreviewOpenOnFocusRef = useRef(false)
  const [previewAnchor, setPreviewAnchor] = useState<DOMRect | null>(null)

  const cancelPreviewClose = useCallback(() => {
    if (auditCloseTimerRef.current === null) return
    window.clearTimeout(auditCloseTimerRef.current)
    auditCloseTimerRef.current = null
  }, [])
  const closePreview = useCallback(() => {
    cancelPreviewClose()
    setPreviewAnchor(null)
  }, [cancelPreviewClose])
  const schedulePreviewClose = useCallback(() => {
    cancelPreviewClose()
    auditCloseTimerRef.current = window.setTimeout(() => {
      auditCloseTimerRef.current = null
      setPreviewAnchor(null)
    }, 180)
  }, [cancelPreviewClose])
  const openPreview = useCallback(() => {
    if (suppressPreviewOpenOnFocusRef.current) return
    if (auditTabEntry && auditTabActive) return
    cancelPreviewClose()
    setPreviewAnchor((current) => current ?? auditTriggerRef.current?.getBoundingClientRect() ?? null)
  }, [auditTabEntry, auditTabActive, cancelPreviewClose])
  const closePreviewAndRestoreFocus = useCallback(() => {
    // closePreview cancels any island-blur close timer scheduled during Escape.
    closePreview()
    suppressPreviewOpenOnFocusRef.current = true
    window.requestAnimationFrame(() => {
      auditTriggerRef.current?.focus({ preventScroll: true })
      // focus() is sync — onFocus already ran under the suppress flag.
      suppressPreviewOpenOnFocusRef.current = false
    })
  }, [closePreview])
  const promoteAudit = useCallback(() => {
    closePreview()
    openTab('架构评审')
  }, [openTab, closePreview])
  const toggleAudit = useCallback(() => {
    closePreview()
    if (auditTabActive) {
      closeAuditTab()
      return
    }
    openTab('架构评审')
  }, [auditTabActive, closeAuditTab, closePreview, openTab])

  useEffect(() => {
    if (!previewAnchor) return
    const insideIsland = (target: EventTarget | null): boolean =>
      target instanceof Node && auditIslandRef.current?.contains(target) === true
    const onScroll = (event: Event): void => {
      if (!insideIsland(event.target)) closePreview()
    }
    const onPointerDown = (event: PointerEvent): void => {
      if (insideIsland(event.target)) return
      if (event.target instanceof Node && auditTriggerRef.current?.contains(event.target)) return
      closePreview()
    }
    document.addEventListener('scroll', onScroll, true)
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      document.removeEventListener('scroll', onScroll, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [previewAnchor, closePreview])

  useEffect(() => {
    if (auditTabActive) closePreview()
  }, [auditTabActive, closePreview])
  useEffect(() => () => cancelPreviewClose(), [cancelPreviewClose])

  // Audit-completion gate (review fix): streamArchitectCycle and resumeArchitect
  // can resolve with { draftIndex } after an abort while the persisted draft is
  // still generating. Re-read the draft and require status === 'audited' before
  // opening Audit. A read failure or missing API conservatively suppresses the
  // auto-open (does NOT turn a completed run into RUN_FAIL). The mounted guard
  // suppresses openTab if the Workshop has already unmounted.
  const verifyAndOpenAudit = useCallback(async (draftIndex: number): Promise<void> => {
    try {
      const draft = await window.muses?.pipeline.readBookBibleDraft(bookId, draftIndex)
      if (mountedRef.current && draft && draft.status === 'audited') openTab('架构评审')
    } catch {
      // Suppress auto-open on read failure; do not surface as error.
    }
  }, [bookId, openTab])

  // Unmount cleanup (spec §5.4): a dangling tab without a portal source is a
  // contract violation. Flip the mounted guard BEFORE closing so any in-flight
  // verifyAndOpenAudit that resolves after this point sees mounted=false.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      closeAuditTab()
    }
  }, [closeAuditTab])

  const [state, dispatch] = useReducer(workshopReducer, initialState)
  const { state: editState, dispatch: editDispatch } = useDraftEdit()
  const { state: markerState, dispatch: markerDispatch } = useMarkerRevision()
  const clientSaveSeqRef = useRef(0)
  const manualSaveInFlightRef = useRef(false)
  const manualSaveCompletionRef = useRef<Promise<void> | null>(null)
  const beginManualSave = useCallback((): (() => void) => {
    manualSaveInFlightRef.current = true
    let resolveCompletion!: () => void
    const completion = new Promise<void>((resolve) => {
      resolveCompletion = resolve
    })
    manualSaveCompletionRef.current = completion
    return () => {
      resolveCompletion()
      if (manualSaveCompletionRef.current === completion) {
        manualSaveCompletionRef.current = null
        manualSaveInFlightRef.current = false
      }
    }
  }, [])
  const [autoSaveError, setAutoSaveError] = useState<string | null>(null)
  const [foundationUpgradeError, setFoundationUpgradeError] = useState<string | null>(null)
  const [isUpgradingFoundation, setIsUpgradingFoundation] = useState(false)
  const reserveClientSaveSeq = useCallback((floor: number): number => {
    const next = Math.max(clientSaveSeqRef.current, floor) + 1
    clientSaveSeqRef.current = next
    return next
  }, [])
  const revisionSessionIdsRef = useRef<Set<string>>(new Set())

  // Renderer session state is intentionally ephemeral. When a draft/revision
  // switch drops projections (or the Workshop unmounts), discard the matching
  // main-process scratch sessions so a later start cannot revive an invisible
  // reviewing session without replaying its operations.
  useEffect(() => {
    const currentIds = new Set<string>()
    if (markerState.mode === 'loaded') {
      for (const session of Object.values(markerState.revisions)) {
        if (session) currentIds.add(session.sessionId)
      }
    }
    for (const sessionId of revisionSessionIdsRef.current) {
      if (currentIds.has(sessionId)) continue
      void Promise.resolve(
        window.muses?.pipeline.stopBookBibleRevisionStream({ bookId, sessionId }),
      ).catch((error: unknown) => {
        console.warn('discard detached BookBible revision session failed:', error)
      })
    }
    revisionSessionIdsRef.current = currentIds
  }, [bookId, markerState])

  useEffect(() => () => {
    for (const sessionId of revisionSessionIdsRef.current) {
      void Promise.resolve(
        window.muses?.pipeline.stopBookBibleRevisionStream({ bookId, sessionId }),
      ).catch((error: unknown) => {
        console.warn('discard unmounted BookBible revision session failed:', error)
      })
    }
    revisionSessionIdsRef.current.clear()
  }, [bookId])

  const [activeSection, setActiveSection] = useState<WorkshopDeckSection>('storyFrame')
  const [selectedCodexEntryId, setSelectedCodexEntryId] = useState<string | null>(null)
  const [synopsisCandidateContext, setSynopsisCandidateContext] =
    useState<FrozenSynopsisCandidateContext | null>(null)
  const [synopsisCandidateWorkset, setSynopsisCandidateWorkset] =
    useState<SynopsisWorkset | null>(null)
  const synopsisEditState = editState.mode === 'working' || editState.mode === 'saving'
    ? editState.synopsis
    : null
  const synopsisCandidateSet = synopsisEditState?.candidateSet ?? null
  const selectedSynopsisCandidateId = synopsisEditState?.selectedCandidateId ?? 'A'
  const synopsisEdit = synopsisEditState
    ? {
        base: synopsisEditState.checkpointText,
        text: synopsisEditState.workingText,
      }
    : null
  const synopsisProposal = synopsisCandidateSet?.candidates.find(
    (candidate) => candidate.id === selectedSynopsisCandidateId,
  ) ?? null
  const [synopsisAiBusy, setSynopsisAiBusy] = useState(false)
  const [synopsisPromptBusy, setSynopsisPromptBusy] = useState(false)
  const synopsisPromptStopRef = useRef<(() => Promise<void>) | null>(null)
  const handleSynopsisPromptStopReady = useCallback((
    stop: (() => Promise<void>) | null,
  ) => {
    synopsisPromptStopRef.current = stop
  }, [])
  const [synopsisAiError, setSynopsisAiError] = useState<string | null>(null)
  const [synopsisAiPreflightBases, setSynopsisAiPreflightBases] =
    useState<readonly SynopsisCoverageBasis[]>([])

  const editStateRef = useRef(editState)
  editStateRef.current = editState
  const draftAutoSaveCancelRef = useRef<(() => Promise<void>) | null>(null)
  const confirmedDiscardRef = useRef<(() => Promise<boolean>) | null>(null)
  const cancelDraftAutoSaveAndWait = useCallback(async (): Promise<void> => {
    await draftAutoSaveCancelRef.current?.()
  }, [])
  useEffect(() => registerWorkshopDirtyGuard(async () => {
    const current = editStateRef.current
    if (
      current.mode !== 'working'
      || current.synopsis.workingText === current.synopsis.checkpointText
    ) return true
    if (window.confirm('作品简介有未保存编辑，离开工作室将丢弃更改。继续？')) {
      return confirmedDiscardRef.current?.() ?? false
    }
    return false
  }), [])

  const [sectionProgress, setSectionProgress] = useState<
    Record<string, 'empty' | 'partial' | 'complete'> | null
  >(null)
  const [sidecarPending, setSidecarPending] = useState<SidecarPrompt | null>(null)
  const [synopsisCleanupFailed, setSynopsisCleanupFailed] = useState(false)
  const [synopsisSidecarCleanupPending, setSynopsisSidecarCleanupPending] = useState(false)
  /** Format report carried by a restored/failed working sidecar (edit-session scoped). */
  const [workingFormatReport, setWorkingFormatReport] = useState<BookBibleFormatReport | undefined>()
  /**
   * Repair-session origin: entered via needs_input/invalid. Keeps 补全并审核
   * available after local edits make the form valid (section reports no longer
   * match) until successful complete+audit or explicit lifecycle reset.
   */
  const [formatRepairSession, setFormatRepairSession] = useState(false)
  /**
   * Exact revision already saved during this repair session and awaiting
   * foundation audit. Retry 补全并审核 without creating another revision.
   * Cleared when content is edited again (new save required).
   */
  const [repairAuditTarget, setRepairAuditTarget] = useState<{
    readonly draftIndex: number
    readonly revision: number
  } | null>(null)
  /**
   * Per-field local structured-editor state. May be dirty/invalid even when
   * parent editDraft is unchanged (serializer refused onContentChange).
   */
  const [structuredLocalState, setStructuredLocalState] = useState<
    Partial<Record<'pendingHooks' | 'volumeMap' | 'codexEntries', StructuredLocalEditorState>>
  >({})
  /** Invalid codex report source stays renderer-local until strict JSON succeeds. */
  const [codexRepairRaw, setCodexRepairRaw] = useState<string | null>(null)
  const [codexRepairResolved, setCodexRepairResolved] = useState(false)
  const draftSyncSnapshotRef = useRef<DraftSyncSnapshot | null>(null)

  const clearFormatRepairLifecycle = useCallback(() => {
    setFormatRepairSession(false)
    setRepairAuditTarget(null)
  }, [])

  const handleStructuredLocalStateChange = useCallback((
    field: 'pendingHooks' | 'volumeMap' | 'codexEntries',
    state: StructuredLocalEditorState,
  ): void => {
    setStructuredLocalState((prev) => {
      const current = prev[field]
      if (
        current
        && current.unpersisted === state.unpersisted
        && current.serializable === state.serializable
      ) {
        return prev
      }
      return { ...prev, [field]: state }
    })
    // Any local mutation / unserialized form invalidates audit-only target.
    if (state.unpersisted || !state.serializable) {
      setRepairAuditTarget(null)
    }
  }, [])

  const startCodexRepair = useCallback((raw: string): void => {
    setCodexRepairResolved(false)
    setCodexRepairRaw(raw)
    handleStructuredLocalStateChange('codexEntries', {
      unpersisted: true,
      serializable: parseCodexRepairRaw(raw).ok,
    })
  }, [handleStructuredLocalStateChange])

  const clearCodexRepair = useCallback((): void => {
    setCodexRepairRaw(null)
    setCodexRepairResolved(false)
    setStructuredLocalState((prev) => {
      if (!prev.codexEntries) return prev
      const next = { ...prev }
      delete next.codexEntries
      return next
    })
  }, [])

  const finishCodexRepair = useCallback((): void => {
    setCodexRepairRaw(null)
    setCodexRepairResolved(true)
    setStructuredLocalState((prev) => {
      if (!prev.codexEntries) return prev
      const next = { ...prev }
      delete next.codexEntries
      return next
    })
  }, [])

  const handleCodexRepairRawChange = useCallback((raw: string): void => {
    setCodexRepairRaw(raw)
    const parsed = parseCodexRepairRaw(raw)
    if (!parsed.ok || editState.mode !== 'working') {
      handleStructuredLocalStateChange('codexEntries', {
        unpersisted: true,
        serializable: parsed.ok,
      })
      return
    }

    editDispatch({ type: 'UPDATE_CODEX_ENTRIES', entries: parsed.entries })
    finishCodexRepair()
    setRepairAuditTarget(null)
    setAutoSaveError(null)
  }, [editDispatch, editState.mode, finishCodexRepair, handleStructuredLocalStateChange])

  const refreshWorkingFormatReport = useCallback(async (draftIndex: number): Promise<void> => {
    const sidecar = await window.muses?.pipeline.readWorkingSidecar(bookId, draftIndex)
    setWorkingFormatReport(sidecar?.formatReport)
  }, [bookId])

  useEffect(() => {
    if (loading) return
    if (state.mode !== 'idle') return
    const newestIndex = drafts.length > 0 ? drafts[drafts.length - 1]!.index : null
    const newerGeneratingIndex = finalIndex === null
      ? undefined
      : [...drafts].reverse().find(
          (draft) => draft.status === 'generating' && draft.index > finalIndex,
        )?.index
    dispatch({
      type: 'DRAFTS_LOADED',
      finalIndex: newerGeneratingIndex === undefined ? finalIndex : null,
      newestIndex: newerGeneratingIndex ?? newestIndex,
    })
  }, [loading, drafts, finalIndex, state.mode])

  useEffect(() => {
    if (state.mode !== 'bootstrapping') return
    let cancelled = false
    void (async () => {
      try {
        const pipeline = window.muses?.pipeline
        if (!pipeline) throw new Error('Architect 生成通道不可用')
        // Re-check durable state immediately before starting. A previous run may
        // have stalled after the hook's first list snapshot; only a genuinely
        // empty workspace is allowed to create another draft.
        const latest = await pipeline.listBookBibleDrafts(bookId)
        const latestFinalIndex = latest.finalIndex
        const newerGeneratingIndex = latestFinalIndex === null
          ? undefined
          : [...latest.drafts].reverse().find(
              (draft) => draft.status === 'generating' && draft.index > latestFinalIndex,
            )?.index
        const existingIndex = newerGeneratingIndex
          ?? latest.finalIndex
          ?? latest.drafts[latest.drafts.length - 1]?.index
        if (existingIndex !== undefined) {
          if (!cancelled) {
            await refresh()
            dispatch({ type: 'BOOTSTRAP_OK', draftIndex: existingIndex })
          }
          return
        }
        const result = await pipeline.streamArchitectCycle(bookId)
        if (!cancelled && result.draftIndex !== -1) {
          dispatch({ type: 'BOOTSTRAP_OK', draftIndex: result.draftIndex })
          void verifyAndOpenAudit(result.draftIndex)
        }
      } catch (e) {
        if (cancelled) return
        const msg = e instanceof Error ? e.message : String(e)
        if (!msg.toLowerCase().includes('aborted') && !msg.startsWith('PipelineAbortError:')) {
          dispatch({ type: 'BOOTSTRAP_FAIL', error: msg })
        } else {
          dispatch({ type: 'BOOTSTRAP_FAIL', error: '' })
        }
      }
    })()
    return () => { cancelled = true }
  }, [state.mode, bookId, refresh, verifyAndOpenAudit])

  const activeIndex = 'activeIndex' in state ? state.activeIndex : null
  const activeIndexRef = useRef(activeIndex)
  activeIndexRef.current = activeIndex
  const activeSummary = useMemo(
    () => drafts.find((d) => d.index === activeIndex),
    [drafts, activeIndex],
  )
  const activeStatus = activeSummary?.status
  const activeScore = activeSummary?.auditTotalScore

  const applyActiveDraftIfCurrent = useCallback(
    (requestedIndex: number, draft: BookBibleDraftWithDiff | null) => {
      if (!mountedRef.current) return
      if (activeIndexRef.current !== requestedIndex) return
      if (!draft || draft.index !== requestedIndex) return
      setActiveDraft(draft)
    },
    [],
  )

  const refreshActiveDraft = useCallback(async (): Promise<BookBibleDraftWithDiff | null> => {
    if (activeIndex === null) return null
    const requestedIndex = activeIndex
    // Format-gate failures stamp formatReport without audited/final events —
    // bust cache so openDraft force-reads the updated revision body.
    invalidateDraft(requestedIndex)
    await refresh()
    const draft = await openDraft(requestedIndex, { force: true })
    applyActiveDraftIfCurrent(requestedIndex, draft)
    return draft ?? null
  }, [activeIndex, applyActiveDraftIfCurrent, invalidateDraft, openDraft, refresh])

  useEffect(() => {
    if (activeIndex === null) { setActiveDraft(null); return }
    let cancelled = false
    setWorkingFormatReport(undefined)
    clearFormatRepairLifecycle()
    clearCodexRepair()
    // Generating drafts hydrate from a progress sidecar that can fill in after
    // an earlier empty body was cached — always bypass cache on select/mount.
    const force = activeStatus === 'generating'
    void openDraft(activeIndex, force ? { force: true } : undefined).then(
      (d) => {
        // Never replace a live draft with null — section-complete + hydration
        // races used to wipe event-merged sectionBuffers this way.
        if (!cancelled) applyActiveDraftIfCurrent(activeIndex, d)
      },
      (err: unknown) => {
        if (cancelled) return
        // invalidateDraft after section-complete changes openDraft identity and
        // re-runs this effect; hydration may reject. Keep any live/event-merged
        // draft — never clear it, and never leave an unhandled rejection.
        console.warn('[ArchitectWorkshop] active draft refresh failed', err)
      },
    )
    return () => { cancelled = true }
  }, [activeIndex, activeStatus, activeScore, applyActiveDraftIfCurrent, openDraft, clearCodexRepair, clearFormatRepairLifecycle])

  // Sync editState scope to externally changed draft data. Revision
  // navigation inside an already-synced draft is handled by SWITCH_REVISION;
  // this effect should not re-INIT just because editState changed.
  useEffect(() => {
    if (!activeDraft) {
      if (editState.mode !== 'idle') editDispatch({ type: 'CLEAR' })
      setSidecarPending(null)
      draftSyncSnapshotRef.current = null
      return
    }
    const activeRev = activeDraft.activeRevision ?? 1
    const activeRevisionContent =
      activeDraft.revisions?.find((revision) => revision.version === activeRev)?.content
        ?? extractEditable(activeDraft)
    const nextSnapshot: DraftSyncSnapshot = {
      draftIndex: activeDraft.index,
      activeRevision: activeRev,
      revisionCount: activeDraft.revisions?.length ?? 0,
      contentFingerprint: editableFingerprint(activeRevisionContent),
    }
    if (
      editState.mode !== 'idle' &&
      sameDraftSyncSnapshot(draftSyncSnapshotRef.current, nextSnapshot)
    ) {
      return
    }
    if (sidecarPending?.draftIndex === activeDraft.index) return

    let cancelled = false
    void (async () => {
      const sidecar = await window.muses?.pipeline.readWorkingSidecar(
        bookId,
        activeDraft.index,
      )
      if (cancelled) return

      if (sidecar) {
        const currentEdit = editStateRef.current
        if (
          (currentEdit.mode === 'working' || currentEdit.mode === 'saving')
          && currentEdit.draftIndex === activeDraft.index
          && sidecar.baseRevision >= currentEdit.baseRevision
          && sidecar.clientSessionId === getBookBibleClientSessionId()
        ) {
          editDispatch({ type: 'RESERVE_SAVE_SEQ', saveSeq: sidecar.saveSeq })
          setSidecarPending(null)
          draftSyncSnapshotRef.current = nextSnapshot
          return
        }
        const revision = activeDraft.revisions?.find(
          (r) => r.version === sidecar.baseRevision,
        )
        setSidecarPending({
          draftIndex: activeDraft.index,
          sidecar,
          original: revision?.content ?? extractEditable(activeDraft),
        })
        draftSyncSnapshotRef.current = nextSnapshot
        return
      }

      setSidecarPending(null)
      editDispatch({
        type: 'INIT',
        draftIndex: activeDraft.index,
        activeRevision: activeRev,
        original: activeRevisionContent,
      })
      draftSyncSnapshotRef.current = nextSnapshot
    })()

    return () => { cancelled = true }
  }, [activeDraft, bookId, editDispatch, editState.mode, sidecarPending?.draftIndex])

  const handleRestoreSidecar = useCallback(async () => {
    if (!sidecarPending) return
    setSynopsisCleanupFailed(false)
    setSynopsisSidecarCleanupPending(false)
    let restoredSidecar = sidecarPending.sidecar
    const report = sidecarPending.sidecar.formatReport
    setWorkingFormatReport(report)
    if (
      report
      && (
        isSectionFormatBlocked(report.storyFrame)
        || isSectionFormatBlocked(report.codexEntries)
        || isSectionFormatBlocked(report.pendingHooks)
        || isSectionFormatBlocked(report.volumeMap)
      )
    ) {
      setFormatRepairSession(true)
    }
    const codexSource = blockedCodexOriginalSource(report)
    if (codexSource !== null) startCodexRepair(codexSource)
    if (
      isFoundationV2Content(sidecarPending.sidecar.content)
      && isFoundationV2Content(sidecarPending.original)
    ) {
      const restoredText = readWorkshopSection(sidecarPending.sidecar.content, 'synopsis')
      const originalText = readWorkshopSection(sidecarPending.original, 'synopsis')
      if (!restoredSidecar.synopsisLane && restoredText !== originalText) {
        const base = independentSynopsis.version > 0
          ? independentSynopsis.text
          : originalText
        restoredSidecar = {
          ...restoredSidecar,
          schemaVersion: 2,
          synopsisLane: {
            checkpointVersion: independentSynopsis.version,
            checkpointText: base,
            workingText: restoredText,
          },
        }
      }
      const synopsisLaneDirty = restoredSidecar.synopsisLane !== undefined
        && restoredSidecar.synopsisLane.workingText
          !== restoredSidecar.synopsisLane.checkpointText
      restoredSidecar = {
        ...restoredSidecar,
        content: replaceWorkshopTextSection(
          restoredSidecar.content,
          'synopsis',
          originalText,
        ),
        // The Story Frame marker keeps its Section Edit close affordance alive
        // for a restored Synopsis-only lane. Bible dirtiness is derived from
        // content, so this marker must not make the Bible save button active.
        dirtyFields: [
          ...restoredSidecar.dirtyFields.filter((field) => field !== 'synopsis'),
          ...(synopsisLaneDirty && !restoredSidecar.dirtyFields.includes('storyFrame')
            ? ['storyFrame' as const]
            : []),
        ],
      }
    }
    if (
      restoredSidecar.synopsisLane
      && independentSynopsis.version > restoredSidecar.synopsisLane.checkpointVersion
      && normalizeSynopsisComparisonText(independentSynopsis.text)
        === normalizeSynopsisComparisonText(restoredSidecar.synopsisLane.workingText)
    ) {
      restoredSidecar = {
        ...restoredSidecar,
        dirtyFields: (
          isFoundationV2Content(restoredSidecar.content)
          && isFoundationV2Content(sidecarPending.original)
          && readWorkshopSection(restoredSidecar.content, 'storyFrame')
            === readWorkshopSection(sidecarPending.original, 'storyFrame')
        )
          ? restoredSidecar.dirtyFields.filter((field) => field !== 'storyFrame')
          : restoredSidecar.dirtyFields,
        synopsisLane: {
          checkpointVersion: independentSynopsis.version,
          checkpointText: independentSynopsis.text,
          workingText: independentSynopsis.text,
        },
      }
    }
    const synopsisLaneDirty = restoredSidecar.synopsisLane !== undefined
      && restoredSidecar.synopsisLane.workingText
        !== restoredSidecar.synopsisLane.checkpointText
    const sidecarHasWork =
      restoredSidecar.dirtyFields.length > 0
      || synopsisLaneDirty
      || (restoredSidecar.acceptedIssueIds?.length ?? 0) > 0
      || restoredSidecar.formatReport !== undefined
    if (!sidecarHasWork) {
      try {
        await window.muses?.pipeline.discardWorkingSidecar(
          bookId,
          sidecarPending.draftIndex,
        )
      } catch (error) {
        setAutoSaveError(`清理冗余工作状态失败：${error instanceof Error ? error.message : String(error)}`)
        return
      }
      setSidecarPending(null)
      editDispatch({
        type: 'INIT',
        draftIndex: sidecarPending.draftIndex,
        activeRevision: restoredSidecar.baseRevision,
        original: sidecarPending.original,
      })
      invalidateDraft(sidecarPending.draftIndex)
      void refresh()
      return
    }
    editDispatch({
      type: 'SIDECAR_RESTORED',
      sidecar: restoredSidecar,
      original: sidecarPending.original,
      draftIndex: sidecarPending.draftIndex,
    })
    setSidecarPending(null)
  }, [bookId, independentSynopsis, sidecarPending, editDispatch, invalidateDraft, refresh, startCodexRepair])

  const handleDiscardSidecar = useCallback(async () => {
    if (!sidecarPending || !activeDraft) return
    const { draftIndex } = sidecarPending
    await window.muses?.pipeline.discardWorkingSidecar(bookId, draftIndex)
    setSidecarPending(null)
    setSynopsisCleanupFailed(false)
    setSynopsisSidecarCleanupPending(false)
    setWorkingFormatReport(undefined)
    clearFormatRepairLifecycle()
    clearCodexRepair()
    editDispatch({
      type: 'INIT',
      draftIndex,
      activeRevision: activeDraft.activeRevision ?? 1,
      original: extractEditable(activeDraft),
    })
    invalidateDraft(draftIndex)
    void refresh()
  }, [sidecarPending, activeDraft, bookId, editDispatch, invalidateDraft, refresh, clearCodexRepair, clearFormatRepairLifecycle])

  // Sync marker context to the *viewed* revision (drawer selection / working
  // baseRevision), not only activeDraft.activeRevision. AI start uses
  // markerState.revision as baseRevision — must match what the user sees.
  // Historical revisions keep their markers visible but SectionPanel disables
  // mutation; fresh marker runIds also replace stale local revision sessions.
  useEffect(() => {
    if (!activeDraft) {
      if (markerState.mode !== 'idle') markerDispatch({ type: 'CLEAR' })
      return
    }
    const viewedRev = resolveUiActiveRevision(editState, activeDraft)
    const revision = activeDraft.revisions?.find((r) => r.version === viewedRev)
    const markerResult = revision?.markerResult
    if (!markerResult || markerResult.markerStatus === 'failed') {
      if (markerState.mode !== 'idle') markerDispatch({ type: 'CLEAR' })
      return
    }
    const persistedStates =
      activeDraft.revisionStates?.[viewedRev]?.markerIssueStates ?? {}
    const merged: Record<string, 'open' | 'accepted' | 'dismissed'> = {}
    for (const issue of markerResult.issues) {
      merged[issue.id] = persistedStates[issue.id] ?? 'open'
    }
    // Skip dispatch if context already reflects this revision's markers
    // (prevents re-render storms when activeDraft re-fetches).
    if (
      markerState.mode === 'loaded' &&
      markerState.draftIndex === activeDraft.index &&
      markerState.revision === viewedRev &&
      markerState.markerResult.runId === markerResult.runId
    ) {
      return
    }
    markerDispatch({
      type: 'MARKERS_LOADED',
      draftIndex: activeDraft.index,
      revision: viewedRev,
      markerResult,
      issueStates: merged,
    })
  }, [activeDraft, editState, markerState, markerDispatch])

  const markerScrollRequestNonce = markerState.mode === 'loaded'
    ? markerState.scrollRequest?.nonce ?? null
    : null
  const markerScrollRequestIssueId = markerState.mode === 'loaded'
    ? markerState.scrollRequest?.issueId ?? null
    : null
  const markerScrollRequestIssue = markerState.mode === 'loaded' && markerScrollRequestIssueId
    ? markerState.markerResult.issues.find(
        (issue) => issue.id === markerScrollRequestIssueId,
      ) ?? null
    : null
  const markerScrollTargetSection = markerScrollRequestIssue?.section ?? null

  useEffect(() => {
    const offEnded = window.muses?.events.onRunEnded((e) => {
      if (
        e.kind === 'bookbible-bootstrap' ||
        e.kind === 'bookbible-retry' ||
        e.kind === 'bookbible-reaudit'
      ) {
        dispatch({ type: 'BACKEND_RUN_ENDED' })
        // Progress sidecar may have been marked stalled with full section
        // bodies after an empty generating draft was cached — force reread.
        if (activeIndex !== null) {
          const requestedIndex = activeIndex
          invalidateDraft(requestedIndex)
          void openDraft(requestedIndex, { force: true }).then(
            (draft) => {
              applyActiveDraftIfCurrent(requestedIndex, draft)
            },
            (err: unknown) => {
              console.warn('[ArchitectWorkshop] post-run draft refresh failed', err)
            },
          )
        }
      }
    })
    const offCreated = window.muses?.events.onBookBibleDraftCreated((p) => {
      if (p.bookId !== bookId) return
      if (state.mode === 'running' || state.mode === 'bootstrapping') {
        dispatch({ type: 'SELECT_DRAFT', index: p.index })
      }
      void refresh()
      // Stalled rebroadcasts reuse draft-created; force-hydrate the selected
      // generating draft even when the index did not change.
      if (activeIndex === p.index || state.mode === 'running' || state.mode === 'bootstrapping') {
        const index = p.index
        invalidateDraft(index)
        void openDraft(index, { force: true }).then(
          (draft) => {
            if (
              draft
              && (activeIndexRef.current === index
                || state.mode === 'running'
                || state.mode === 'bootstrapping')
            ) {
              setActiveDraft(draft)
            }
          },
          (err: unknown) => {
            console.warn('[ArchitectWorkshop] draft-created refresh failed', err)
          },
        )
      }
    })
    const offSynopsisStatus = window.muses?.events.onBookBibleSynopsisStatus?.((p) => {
      if (p.bookId !== bookId) return
      setActiveDraft((prev) => (
        prev && prev.index === p.index
          ? { ...prev, synopsisGeneration: p.state }
          : prev
      ))
    })
    const offSection = window.muses?.events.onBookBibleSectionCompleted((p) => {
      if (p.bookId !== bookId) return
      // Merge event content by draft index first so openDraft null/races cannot
      // leave Draft Viewer on empty sectionBuffers after the badge flips complete.
      setActiveDraft((prev) => {
        if (!prev || prev.index !== p.index) return prev
        return {
          ...prev,
          sectionBuffers: {
            ...(prev.sectionBuffers ?? {}),
            [p.field]: p.content,
          },
          sectionProgress: {
            ...(prev.sectionProgress ?? {}),
            [p.field]: 'complete',
          },
        }
      })
      setSectionProgress((prev) => ({
        ...(prev ?? {}),
        [p.field]: 'complete',
      }))
      invalidateDraft(p.index)
      if (p.index === activeIndex) {
        const requestedIndex = p.index
        void openDraft(requestedIndex, { force: true }).then(
          (draft) => {
            if (draft) {
              applyActiveDraftIfCurrent(requestedIndex, draft)
              return
            }
            if (!p.content) {
              dispatch({
                type: 'RUN_FAIL',
                error: `设定稿 #${p.index} 刷新失败：章节完成后未能读回内容`,
              })
            }
          },
          (err: unknown) => {
            if (p.content) return
            const msg = err instanceof Error ? err.message : String(err)
            dispatch({
              type: 'RUN_FAIL',
              error: `设定稿 #${p.index} 刷新失败：${msg}`,
            })
          },
        )
      }
    })
    const offProgress = window.muses?.events.onBookBibleSectionProgress((p) => {
      if (p.bookId !== bookId) return
      // Mid-section growth. Never touches sectionProgress beyond 'partial' and
      // never overwrites a section already marked complete: a throttled progress
      // event can land after the completed one, and canonical content must not
      // regress to a partial buffer.
      setActiveDraft((prev) => {
        if (!prev || prev.index !== p.index) return prev
        if (prev.sectionProgress?.[p.field] === 'complete') return prev
        return {
          ...prev,
          sectionBuffers: {
            ...(prev.sectionBuffers ?? {}),
            [p.field]: p.buffer,
          },
          sectionProgress: {
            ...(prev.sectionProgress ?? {}),
            [p.field]: 'partial',
          },
        }
      })
      setSectionProgress((prev) => {
        if (prev?.[p.field] === 'complete') return prev
        return { ...(prev ?? {}), [p.field]: 'partial' }
      })
    })
    const offOperation = window.muses?.events.onBookBibleRevisionOperation((p) => {
      markerDispatch({
        type: 'AI_REVISE_OPERATION',
        sessionId: p.sessionId,
        opIndex: p.opIndex,
        operation: p.operation,
        changes: p.changes,
      })
    })
    const offDone = window.muses?.events.onBookBibleRevisionDone((p) => {
      markerDispatch({
        type: 'AI_REVISE_DONE',
        sessionId: p.sessionId,
        status: p.status,
        ...(p.reason ? { reason: p.reason } : {}),
      })
    })
    return () => {
      offEnded?.(); offCreated?.(); offSection?.(); offProgress?.()
      offSynopsisStatus?.(); offOperation?.(); offDone?.()
    }
  }, [activeIndex, applyActiveDraftIfCurrent, bookId, invalidateDraft, markerDispatch, openDraft, refresh, state.mode])

  const handleRetry = async () => {
    if (synopsisEdit !== null && synopsisEdit.text !== synopsisEdit.base) {
      setAutoSaveError('请先保存简介或取消编辑，再重新起草')
      return
    }
    setSectionProgress(null)
    dispatch({ type: 'START_RUN', submode: 'retry', label: '再次起草中（约 30-60s）' })
    try {
      const r = await window.muses?.pipeline.streamArchitectCycle(bookId)
      if (r && r.draftIndex !== -1) {
        dispatch({ type: 'RUN_OK', newActiveIndex: r.draftIndex })
        void verifyAndOpenAudit(r.draftIndex)
      } else {
        dispatch({ type: 'RUN_OK' })
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (msg.toLowerCase().includes('aborted') || msg.startsWith('PipelineAbortError:')) {
        dispatch({ type: 'RUN_CANCELLED' })
      } else {
        dispatch({ type: 'RUN_FAIL', error: msg })
      }
    }
  }

  const handleToggleEdit = (field: DraftEditableField) => {
    // A Synopsis Prompt owns a temporary working-text transaction until the
    // author accepts or restores it. Do not let the section pencil bypass that
    // review (including error/guard states) and persist provisional text.
    if (synopsisPromptBlocksSectionToggle(field, synopsisPromptBusy)) return
    if (
      field === 'codexEntries'
      && codexRepairRaw === null
      && !codexRepairResolved
      && !(editState.mode === 'working' && editState.editingFields.includes(field))
    ) {
      const revision = activeDraft?.revisions?.find(
        (item) => item.version === resolveUiActiveRevision(editState, activeDraft),
      )
      const source = blockedCodexOriginalSource(workingFormatReport)
        ?? blockedCodexOriginalSource(revision?.formatReport)
      if (source !== null) {
        setFormatRepairSession(true)
        startCodexRepair(source)
      }
    }
    if (editState.mode === 'working') {
      const closingSynopsisSection =
        field === 'storyFrame'
        && editState.editingFields.includes('storyFrame')
        && (
          editState.synopsis.workingText !== editState.synopsis.checkpointText
          || synopsisSidecarCleanupPending
        )
      if (closingSynopsisSection) {
        void saveSynopsisAndCloseSection()
        return
      }
      editDispatch({ type: 'TOGGLE_FIELD', field })
    } else if (editState.mode === 'viewing' && activeDraft) {
      editDispatch({
        type: 'START_EDIT',
        field,
        original: extractEditable(activeDraft),
        synopsisCheckpoint: resolveSynopsisCheckpoint(
          independentSynopsis,
          extractEditable(activeDraft),
        ),
      })
    }
  }

  const handleAcceptRevision = useCallback((
    field: WorkshopSectionId,
    mergedContent: string,
    saveSeq: number,
  ) => {
    // V2 codexEntries accept returns canonical section JSON — never APPLY_AI_REVISION
    // (that path is V1 text-section only and would mis-type / corrupt the array body).
    if (field === 'codexEntries') {
      const { document } = parseCodexSectionJson(mergedContent)
      editDispatch({
        type: 'APPLY_AI_CODEX_REVISION',
        entries: document,
        saveSeq,
      })
      return
    }
    editDispatch({
      type: 'APPLY_AI_REVISION',
      field: field as EditableField,
      value: mergedContent,
      saveSeq,
    })
  }, [editDispatch])

  /**
   * Accept format-gate failure → latch repair UI on the blocked structured
   * section. Same entry sets workingFormatReport + START_EDIT/TOGGLE_FIELD so
   * the working/saving-only cleanup effect does not drop the report.
   * Self-section failures seed editDraft from section.originalSource so report
   * hashes (proposed raw) match the visible editor body.
   */
  const handleAcceptFormatFailure = useCallback((report: BookBibleFormatReport) => {
    const topBlocked = report.status === 'needs_input' || report.status === 'invalid'
    const target = pickAcceptFormatRepairField(report)
      ?? (topBlocked ? 'volumeMap' : null)

    setRepairAuditTarget(null)
    setWorkingFormatReport(report)
    setFormatRepairSession(true)
    if (!target) return

    if (target === 'codexEntries') {
      const source = sectionOriginalSource(report.codexEntries)
      if (source !== null) startCodexRepair(source)
    }

    setActiveSection(target)

    if (editState.mode === 'working') {
      const seeded = seedEditableFromAcceptFormatReport(editState.editDraft, report, target)
      if (
        target !== 'codexEntries'
        && readWorkshopSection(seeded, target)
          !== readWorkshopSection(editState.editDraft, target)
      ) {
        editDispatch({
          type: 'UPDATE_FIELD',
          field: target,
          value: readWorkshopSection(seeded, target),
        })
      }
      if (!editState.editingFields.includes(target)) {
        editDispatch({ type: 'TOGGLE_FIELD', field: target })
      }
      return
    }
    if (editState.mode === 'viewing' && activeDraft) {
      const base = extractEditable(activeDraft)
      const seeded = seedEditableFromAcceptFormatReport(base, report, target)
      editDispatch({
        type: 'START_EDIT',
        field: target,
        original: base,
        synopsisCheckpoint: resolveSynopsisCheckpoint(independentSynopsis, base),
      })
      if (
        target !== 'codexEntries'
        && readWorkshopSection(seeded, target) !== readWorkshopSection(base, target)
      ) {
        editDispatch({
          type: 'UPDATE_FIELD',
          field: target,
          value: readWorkshopSection(seeded, target),
        })
      }
    }
  }, [activeDraft, editDispatch, editState, independentSynopsis, startCodexRepair])

  const handleCancelEdit = async (): Promise<boolean> => {
    const current = editStateRef.current
    if (current.mode !== 'working' || !activeDraft) return false
    const pipeline = window.muses?.pipeline
    if (!pipeline) {
      setAutoSaveError('取消编辑失败：preload bridge missing')
      return false
    }
    try {
      await synopsisPromptStopRef.current?.()
      await cancelDraftAutoSaveAndWait()
      await manualSaveCompletionRef.current
      // The formal save can schedule a fresh sidecar write while it settles.
      // Close that second gate before the final persistent discard.
      await cancelDraftAutoSaveAndWait()
      if (
        synopsisCandidateSet
        && typeof pipeline.discardBookSynopsisCandidates === 'function'
      ) {
        await pipeline.discardBookSynopsisCandidates({
          bookId,
          draftIndex: activeDraft.index,
          draftRevision: synopsisCandidateContext?.draftRevision
            ?? (activeDraft.activeRevision ?? 1),
          guard: synopsisCandidateSet.schemaVersion === 3
            ? {
                schemaVersion: 3,
                worksetBinding: synopsisCandidateSet.worksetBinding,
              }
            : { schemaVersion: 2 },
        })
      }
      await pipeline.discardWorkingSidecar(bookId, activeDraft.index)
    } catch (error) {
      setAutoSaveError(`取消编辑失败：${error instanceof Error ? error.message : String(error)}`)
      return false
    }
    setSynopsisCandidateContext(null)
    setSynopsisCandidateWorkset(null)
    setActiveDraft((previous) => {
      if (!previous || previous.index !== activeDraft.index) return previous
      const {
        synopsisCandidates: _discardedCandidates,
        synopsisWorkset: _discardedWorkset,
        ...rest
      } = previous
      return { ...rest, synopsisGeneration: { status: 'pending' } }
    })
    setSynopsisCleanupFailed(false)
    setSynopsisSidecarCleanupPending(false)
    setWorkingFormatReport(undefined)
    clearFormatRepairLifecycle()
    clearCodexRepair()
    editDispatch({ type: 'CANCEL_EDIT' })
    return true
  }
  confirmedDiscardRef.current = handleCancelEdit

  async function rebaseSynopsisAfterOcc(
    error: unknown,
    current: Extract<DraftEditState, { mode: 'working' }>,
  ): Promise<void> {
    const message = error instanceof Error ? error.message : String(error)
    const foundVersion =
      /Synopsis OCC conflict:[^\n]*found v(\d+)/i.exec(message)?.[1]
      ?? /Synopsis version conflict:[^\n]*current (\d+)/i.exec(message)?.[1]
    if (!foundVersion) return

    let version = Number(foundVersion)
    let text = current.synopsis.checkpointText
    const getCurrent = window.muses?.book?.getCurrent
    if (typeof getCurrent === 'function') {
      try {
        const summary = await getCurrent()
        if (
          summary?.bookId === bookId
          && typeof summary.synopsisVersion === 'number'
          && summary.synopsisVersion >= version
        ) {
          version = summary.synopsisVersion
          text = summary.synopsis ?? text
          setIndependentSynopsis({
            text,
            phase: summary.synopsisPhase ?? independentSynopsis.phase,
            version,
            source: summary.synopsisSource,
          })
        }
      } catch {
        // The OCC message still provides a usable version floor. Preserve the
        // author's working text and let the explicit retry target that floor.
      }
    }
    editDispatch({ type: 'REBASE_SYNOPSIS_CHECKPOINT', text, version })
  }

  async function persistSynopsisCheckpointSidecar(
    current: Extract<DraftEditState, { mode: 'working' }>,
    checkpoint: { readonly text: string; readonly version: number },
  ): Promise<void> {
    const pipeline = window.muses?.pipeline
    if (!pipeline) throw new Error('preload bridge missing')
    const bibleState = bookBibleOnlyEditState(current)
    if (bibleState.mode !== 'working') return
    const bookBibleChanged = computeHasDirtyFields(bibleState)
    if (!bookBibleChanged) {
      await pipeline.discardWorkingSidecar(bookId, current.draftIndex)
      await refresh()
      return
    }

    const saveSeq = reserveClientSaveSeq(Math.max(
      current.saveSeq,
      activeDraft?.committedSeq ?? 0,
    ))
    editDispatch({ type: 'RESERVE_SAVE_SEQ', saveSeq })
    await pipeline.saveManualBookBibleEdit({
      bookId,
      draftIndex: current.draftIndex,
      baseRevision: current.baseRevision,
      edited: bibleState.editDraft,
      isAutoSave: true,
      clientSessionId: getBookBibleClientSessionId(),
      saveSeq,
      synopsisLane: {
        checkpointVersion: checkpoint.version,
        checkpointText: checkpoint.text,
        workingText: checkpoint.text,
      },
    })
  }

  async function saveSynopsisAndCloseSection(): Promise<void> {
    const current = editStateRef.current
    if (
      current.mode !== 'working'
      || !activeDraft
      || current.draftIndex !== activeDraft.index
      || !current.editingFields.includes('storyFrame')
      || manualSaveInFlightRef.current
    ) return

    const pipeline = window.muses?.pipeline
    if (!pipeline) {
      const message = '简介自动保存失败：preload bridge missing'
      editDispatch({
        type: 'SET_LANE_SAVE_STATUS',
        lane: 'synopsis',
        status: 'failed',
        error: message,
      })
      setAutoSaveError(message)
      return
    }

    const finishManualSave = beginManualSave()
    setAutoSaveError(null)
    editDispatch({ type: 'SET_LANE_SAVE_STATUS', lane: 'synopsis', status: 'saving' })
    const synopsisChanged =
      current.synopsis.workingText !== current.synopsis.checkpointText
    try {
      await cancelDraftAutoSaveAndWait()
      let checkpoint = {
        text: current.synopsis.checkpointText,
        version: current.synopsis.checkpointVersion,
      }
      if (synopsisChanged) {
        let savedSynopsis: Awaited<ReturnType<typeof pipeline.saveAuthorSynopsis>>
        try {
          savedSynopsis = await pipeline.saveAuthorSynopsis({
            bookId,
            text: current.synopsis.workingText,
            expectedVersion: current.synopsis.checkpointVersion,
            source: 'author',
          })
        } catch (error) {
          await rebaseSynopsisAfterOcc(error, current)
          const message = `简介自动保存失败：${error instanceof Error ? error.message : String(error)}`
          editDispatch({
            type: 'SET_LANE_SAVE_STATUS',
            lane: 'synopsis',
            status: 'failed',
            error: message,
          })
          setAutoSaveError(message)
          return
        }
        applySavedSynopsis(savedSynopsis.synopsis)
        editDispatch({
          type: 'SET_SYNOPSIS_CHECKPOINT',
          text: savedSynopsis.synopsis.text,
          version: savedSynopsis.synopsis.activeVersion,
        })
        checkpoint = {
          text: savedSynopsis.synopsis.text,
          version: savedSynopsis.synopsis.activeVersion,
        }
      }

      try {
        await persistSynopsisCheckpointSidecar(current, checkpoint)
        setSynopsisSidecarCleanupPending(false)
      } catch (error) {
        const message = `简介已保存，但更新工作状态失败：${error instanceof Error ? error.message : String(error)}`
        setSynopsisSidecarCleanupPending(true)
        editDispatch({
          type: 'SET_LANE_SAVE_STATUS',
          lane: 'synopsis',
          status: 'failed',
          error: message,
        })
        setAutoSaveError(message)
        return
      }

      editDispatch({ type: 'TOGGLE_FIELD', field: 'storyFrame' })
    } finally {
      finishManualSave()
    }
  }

  type ManualSaveResult = {
    readonly draftIndex: number
    readonly revision: number
    readonly bookBibleChanged: boolean
  }

  const commitManualEdit = async (
    label: string,
    kind: 'commit' | 'fork',
  ): Promise<ManualSaveResult | null> => {
    if (editState.mode !== 'working' || !activeDraft || markerLocked) return null
    const localBlocking =
      isStructuredLocalBlocking(structuredLocalState.pendingHooks)
      || isStructuredLocalBlocking(structuredLocalState.volumeMap)
      || isStructuredLocalBlocking(structuredLocalState.codexEntries)
      || unresolvedCodexRepairSource !== null
    if (localBlocking) {
      setAutoSaveError('结构化编辑尚未可序列化写入，请先修复当前原始内容。')
      setRepairAuditTarget(null)
      return null
    }
    if (manualSaveInFlightRef.current) return null
    const synopsisChanged = editState.synopsis.workingText !== editState.synopsis.checkpointText
    const bibleState = bookBibleOnlyEditState(editState)
    if (bibleState.mode !== 'working') {
      return null
    }
    const payload: BookBibleDraftEditableContent = { ...bibleState.editDraft }
    const bookBibleChanged = computeHasDirtyFields(bibleState)
    if (!bookBibleChanged) {
      return null
    }
    const finishManualSave = beginManualSave()
    const draftIndex = activeDraft.index
    editDispatch(
      kind === 'fork'
        ? { type: 'START_FORK', label }
        : { type: 'START_COMMIT', label },
    )
    try {
      const pipeline = window.muses?.pipeline
      if (!pipeline) throw new Error('保存通道不可用：preload bridge missing')

      const synopsisLane = {
        checkpointVersion: editState.synopsis.checkpointVersion,
        checkpointText: editState.synopsis.checkpointText,
        workingText: editState.synopsis.workingText,
        ...(editState.synopsis.generationOriginText !== null
          ? { generationOriginText: editState.synopsis.generationOriginText }
          : {}),
      }
      let bookBibleError: string | null = null
      let revision = editState.baseRevision
      let retainedSidecarSaveSeq: number | undefined

      editDispatch({ type: 'SET_LANE_SAVE_STATUS', lane: 'bookBible', status: 'saving' })
      try {
        await cancelDraftAutoSaveAndWait()
        const result = await pipeline.saveManualBookBibleEdit({
          bookId,
          fromDraftIndex: draftIndex,
          draftIndex,
          baseRevision: editState.baseRevision,
          edited: payload,
          label,
          clientSessionId: getBookBibleClientSessionId(),
          saveSeq: reserveClientSaveSeq(Math.max(
            editState.saveSeq,
            activeDraft.committedSeq ?? 0,
          )),
          synopsisLane,
        })
        revision = result.revision
        retainedSidecarSaveSeq = result.retainedSidecarSaveSeq
        editDispatch({ type: 'SET_LANE_SAVE_STATUS', lane: 'bookBible', status: 'saved' })
      } catch (error) {
        bookBibleError = describeFormatGateError(error)
        editDispatch({
          type: 'SET_LANE_SAVE_STATUS',
          lane: 'bookBible',
          status: 'failed',
          error: bookBibleError,
        })
        await refreshWorkingFormatReport(draftIndex)
      }

      if (bookBibleError !== null) {
        editDispatch({ type: 'SAVE_FAIL', error: bookBibleError })
        return null
      }

      const saved: ManualSaveResult = { draftIndex, revision, bookBibleChanged }
      setWorkingFormatReport(undefined)
      if (codexRepairResolved) finishCodexRepair()
      else clearCodexRepair()
      if (formatRepairSession && bookBibleChanged) setRepairAuditTarget(saved)
      editDispatch(synopsisChanged
        ? {
            type: 'SAVE_BOOK_BIBLE_OK_KEEP_WORKING',
            newActiveRevision: revision,
            newOriginal: payload,
            ...(retainedSidecarSaveSeq !== undefined
              ? { saveSeq: retainedSidecarSaveSeq }
              : {}),
          }
        : {
            type: 'SAVE_OK',
            newActiveRevision: revision,
            newOriginal: payload,
          })
      setSynopsisCleanupFailed(false)
      dispatch({ type: 'RUN_OK', newActiveIndex: draftIndex })
      await refreshActiveDraft()
      return saved
    } catch (error) {
      const message = describeFormatGateError(error)
      editDispatch({ type: 'SAVE_FAIL', error: message })
      return null
    } finally {
      finishManualSave()
    }
  }

  const handleSaveEdit = async () => {
    if (editState.mode !== 'working' || !activeDraft) return
    await commitManualEdit(
      nextManualRevisionLabel(activeDraft.revisions ?? []),
      'commit',
    )
  }

  /**
   * Shared reaudit invoke with exact revision targeting.
   * Omit mode (or pass `auto`) so main can inspect baseRevision and run
   * relevance+foundation for ordinary in-draft revisions.
   * Pass `foundation` only for 补全并审核 over an unaudited invalid base.
   */
  const runReauditDraft = async (
    draftIndex: number,
    revision: number,
    mode?: 'foundation' | 'auto',
  ): Promise<boolean> => {
    dispatch({ type: 'START_RUN', submode: 'reaudit', label: 'Reviewer 审核中（约 30-60s）' })
    try {
      await window.muses?.pipeline.reauditDraft(bookId, draftIndex, revision, mode)
      if (!mountedRef.current) return false
      setWorkingFormatReport(undefined)
      clearCodexRepair()
      dispatch({ type: 'RUN_OK' })
      openTab('架构评审')
      await refreshActiveDraft()
      return true
    } catch (e) {
      if (!mountedRef.current) return false
      const msg = describeFormatGateError(e)
      if (msg.toLowerCase().includes('aborted') || msg.startsWith('PipelineAbortError:')) {
        dispatch({ type: 'RUN_CANCELLED' })
      } else {
        dispatch({ type: 'RUN_FAIL', error: msg })
        await refreshActiveDraft()
      }
      return false
    }
  }

  const handleRequestReaudit = async (): Promise<boolean> => {
    if (activeIndex === null || !activeDraft) return false
    const revision = resolveUiActiveRevision(editState, activeDraft)
    // Legacy child drafts keep the dedicated revision-relevance IPC.
    if (activeDraft.parentIndex !== undefined) {
      dispatch({ type: 'START_RUN', submode: 'reaudit', label: '双 reviewer 审核中（主分 fresh + 修订针对性 ~30-60s）' })
      try {
        await requestRevisionReaudit(activeIndex)
        if (!mountedRef.current) return false
        setWorkingFormatReport(undefined)
        dispatch({ type: 'RUN_OK' })
        openTab('架构评审')
        await refreshActiveDraft()
        return true
      } catch (e) {
        if (!mountedRef.current) return false
        const msg = describeFormatGateError(e)
        dispatch({ type: 'RUN_FAIL', error: msg })
        await refreshActiveDraft()
        return false
      }
    }
    // Modern in-draft revisions: omit mode so main auto-routes via baseRevision.
    return runReauditDraft(activeIndex, revision)
  }

  const handleCompleteAndAudit = async () => {
    if (activeIndex === null || !activeDraft || markerLocked) return

    if (!codexRepairResolved && codexRepairRaw === null) {
      const revision = activeDraft.revisions?.find(
        (item) => item.version === resolveUiActiveRevision(editState, activeDraft),
      )
      const source = blockedCodexOriginalSource(workingFormatReport)
        ?? blockedCodexOriginalSource(revision?.formatReport)
      if (source !== null) {
        setFormatRepairSession(true)
        setActiveSection('codexEntries')
        startCodexRepair(source)
        if (editState.mode === 'viewing') {
          editDispatch({
            type: 'START_EDIT',
            field: 'codexEntries',
            original: editState.original,
            synopsisCheckpoint: resolveSynopsisCheckpoint(
              independentSynopsis,
              editState.original,
            ),
          })
        } else if (
          editState.mode === 'working'
          && !editState.editingFields.includes('codexEntries')
        ) {
          editDispatch({ type: 'TOGGLE_FIELD', field: 'codexEntries' })
        }
        return
      }
    }

    const localBlocking =
      isStructuredLocalBlocking(structuredLocalState.pendingHooks)
      || isStructuredLocalBlocking(structuredLocalState.volumeMap)
      || isStructuredLocalBlocking(structuredLocalState.codexEntries)

    // Visible local form is dirty or serializer-invalid: never audit/save the
    // stale parent revision while ignoring what the user sees.
    if (localBlocking) {
      dispatch({
        type: 'RUN_FAIL',
        error: '结构化编辑尚未可序列化写入。请补全必填字段后再点「补全并审核」。',
      })
      setRepairAuditTarget(null)
      return
    }

    const workingDirty = editState.mode === 'working' && (
      computeHasDirtyFields(editState)
      || (synopsisEdit !== null && synopsisEdit.text !== synopsisEdit.base)
    )

    // Already saved in this repair session and content unchanged → audit only.
    if (repairAuditTarget && !workingDirty) {
      const audited = await runReauditDraft(
        repairAuditTarget.draftIndex,
        repairAuditTarget.revision,
        'foundation',
      )
      if (audited) clearFormatRepairLifecycle()
      return
    }

    // Explicit structured save → foundation reaudit of the exact new revision.
    let saved: ManualSaveResult | null = null
    if (editState.mode === 'working') {
      saved = await commitManualEdit('补全版', 'commit')
      if (!saved) return
    } else {
      const draftIndex = activeDraft.index
      const payload =
        editState.mode === 'viewing'
          ? editState.original
          : extractEditable(activeDraft)
      try {
        const pipeline = window.muses?.pipeline
        if (!pipeline) throw new Error('保存通道不可用：preload bridge missing')
        const baseRevision = editState.mode === 'viewing'
          ? editState.activeRevision
          : activeDraft.activeRevision ?? 1
        const sidecar = await pipeline.readWorkingSidecar(bookId, draftIndex)
        const saveSeq = reserveClientSaveSeq(Math.max(
          activeDraft.committedSeq ?? 0,
          sidecar?.saveSeq ?? 0,
        ))
        const r = await pipeline.saveManualBookBibleEdit({
          bookId,
          fromDraftIndex: draftIndex,
          draftIndex,
          baseRevision,
          edited: payload,
          label: '补全版',
          clientSessionId: getBookBibleClientSessionId(),
          saveSeq,
        })
        saved = {
          draftIndex: r.draftIndex,
          revision: r.revision,
          bookBibleChanged: true,
        }
        setWorkingFormatReport(undefined)
        setRepairAuditTarget(saved)
        await refreshActiveDraft()
      } catch (e) {
        const msg = describeFormatGateError(e)
        dispatch({ type: 'RUN_FAIL', error: msg })
        await refreshWorkingFormatReport(draftIndex)
        await refreshActiveDraft()
        return
      }
    }

    // commitManualEdit already stamped repairAuditTarget when in repair session.
    if (!saved) return
    if (!saved.bookBibleChanged) {
      clearFormatRepairLifecycle()
      return
    }
    setRepairAuditTarget(saved)
    const audited = await runReauditDraft(saved.draftIndex, saved.revision, 'foundation')
    if (audited) clearFormatRepairLifecycle()
  }

  const handleReauditDraft = async () => {
    if (activeIndex === null || !activeDraft) return
    const revision = resolveUiActiveRevision(editState, activeDraft)
    // Ordinary AuditPanel re-audit: let main auto-route (relevance + foundation).
    await runReauditDraft(activeIndex, revision)
  }

  const handleSetFinal = async () => {
    if (activeIndex === null) return
    if (synopsisEdit !== null && synopsisEdit.text !== synopsisEdit.base) {
      setAutoSaveError('请先保存简介或取消编辑，再设为最终稿')
      return
    }
    const revision =
      editState.mode === 'viewing'
        ? editState.activeRevision
        : editState.mode === 'working' || editState.mode === 'saving'
          ? editState.baseRevision
          : activeDraft?.activeRevision ?? 1
    if (finalIndex !== null && finalIndex !== activeIndex) {
      if (!window.confirm('确认换稿？bookBible 会被新内容覆盖。')) return
    }
    dispatch({ type: 'START_RUN', submode: 'setFinal', label: '应用设定稿' })
    try {
      await window.muses?.pipeline.setBookBibleFinal(
        bookId,
        activeIndex,
        revision,
        independentSynopsis.version,
      )
      setWorkingFormatReport(undefined)
      dispatch({ type: 'RUN_OK' })
      await refreshActiveDraft()
    } catch (e) {
      const msg = describeFormatGateError(e)
      dispatch({ type: 'RUN_FAIL', error: msg })
      await refreshActiveDraft()
    }
  }

  const handleResume = async () => {
    if (!activeIndex) return
    if (activeDraft?.sectionProgress) {
      setSectionProgress(activeDraft.sectionProgress as Record<string, 'empty' | 'partial' | 'complete'>)
    }
    dispatch({ type: 'RESUME_ARCHITECT', draftIndex: activeIndex })
    try {
      const r = await window.muses?.pipeline.resumeArchitect(bookId, activeIndex)
      if (r) { dispatch({ type: 'RESUME_OK', draftIndex: r.draftIndex }); void verifyAndOpenAudit(r.draftIndex) }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (msg.toLowerCase().includes('aborted') || msg.startsWith('PipelineAbortError:')) {
        dispatch({ type: 'RESUME_FAIL', error: '' })
      } else {
        dispatch({ type: 'RESUME_FAIL', error: msg })
      }
    }
  }

  const handleDiscard = async () => {
    if (!activeIndex) return
    await window.muses?.pipeline.discardGeneratingDraft(bookId, activeIndex)
  }

  const handleUpgradeFoundation = async () => {
    if (!activeDraft || foundationVersion !== 1 || !canUpgradeFoundation) return
    const source = extractEditable(activeDraft)
    if (isFoundationV2Content(source)) return
    if (
      activeDraft.status === 'final'
      || activeDraft.status === 'superseded'
      || (activeDraft.status === 'generating' && activeDraft.stalled !== true)
    ) {
      setFoundationUpgradeError('当前草稿仍在运行、已定稿或已归档，不能直接升级。')
      return
    }
    const confirmed = window.confirm(
      `将草稿 ${activeDraft.index} 归档为 V1 历史，并创建一个空白的 V2 Codex checkpoint。\n\n不会自动发起模型请求；你可以在新稿中确认后再继续生成。`,
    )
    if (!confirmed) return

    setFoundationUpgradeError(null)
    setIsUpgradingFoundation(true)
    try {
      const result = await window.muses?.book?.upgradeFoundationV2(bookId, activeDraft.index)
      if (!result) throw new Error('V2 foundation upgrade did not return a checkpoint')
      invalidateDraft(activeDraft.index)
      invalidateDraft(result.draftIndex)
      await refresh()
      setActiveDraft(null)
      setActiveSection('storyFrame')
      dispatch({ type: 'SELECT_DRAFT', index: result.draftIndex })
    } catch (error) {
      setFoundationUpgradeError(
        error instanceof Error ? error.message : String(error),
      )
    } finally {
      if (mountedRef.current) setIsUpgradingFoundation(false)
    }
  }

  const isSaving = editState.mode === 'saving'
  const isRunning =
    state.mode === 'running' ||
    state.mode === 'bootstrapping' ||
    state.mode === 'resuming' ||
    isSaving
  const isReauditing = state.mode === 'running' && state.submode === 'reaudit'
  const isEditing = editState.mode === 'working'
  const errorMsg = foundationUpgradeError
    ?? (state.mode === 'viewing' ? state.error : null)
    ?? (state.mode === 'idle-error' ? state.error : null)
    ?? (editState.mode === 'working' ? editState.error : null)
    ?? autoSaveError
  const runningLabel = state.mode === 'running'
    ? state.label
    : isSaving
      ? '保存'
      : null

  const synopsisSectionEditing = (editState.mode === 'working' || editState.mode === 'saving')
    && editState.editingFields.includes('storyFrame')
  const synopsisEditDirty = synopsisEditState !== null
    && synopsisEditState.workingText !== synopsisEditState.checkpointText
  const bookBibleEditState = useMemo(
    () => bookBibleOnlyEditState(editState),
    [editState],
  )
  const hasDirtyFields = computeHasDirtyFields(bookBibleEditState)
  const markerLocked = computeMarkerLocked(markerState)
  const uiActiveRevision = resolveUiActiveRevision(editState, activeDraft)
  const revisionFormatReport = activeDraft?.revisions?.find(
    (revision) => revision.version === uiActiveRevision,
  )?.formatReport
  const unresolvedCodexRepairSource = codexRepairResolved
    ? null
    : codexRepairRaw
      ?? blockedCodexOriginalSource(workingFormatReport)
      ?? blockedCodexOriginalSource(revisionFormatReport)
  const structuredLocalBlocking =
    isStructuredLocalBlocking(structuredLocalState.pendingHooks)
    || isStructuredLocalBlocking(structuredLocalState.volumeMap)
    || isStructuredLocalBlocking(structuredLocalState.codexEntries)
    || unresolvedCodexRepairSource !== null
  const hasWorkingSidecar = activeSummary?.hasWorkingDraft ?? false
  const canOfferFoundationUpgrade =
    foundationVersion === 1
    && canUpgradeFoundation
    && activeDraft !== null
    && !isFoundationV2Content(extractEditable(activeDraft))
    && activeDraft.status !== 'final'
    && activeDraft.status !== 'superseded'
    && (activeDraft.status !== 'generating' || activeDraft.stalled === true)
    && !hasWorkingSidecar
    && activeBookBibleRun === null
  const editStateMatchesViewer =
    activeDraft !== null &&
    (editState.mode === 'idle' || editState.draftIndex === activeDraft.index)
  const viewerRevision = activeDraft === null
    ? 1
    : editStateMatchesViewer
      ? uiActiveRevision
      : activeDraft.activeRevision ?? 1
  const viewedEditable = activeDraft === null
    ? null
    : editStateMatchesViewer &&
        (editState.mode === 'working' || editState.mode === 'saving')
      ? editState.editDraft
      : editState.mode === 'viewing' && editStateMatchesViewer
        ? editState.original
        : extractEditable(activeDraft)
  const viewedRevision = activeDraft?.revisions?.find(
    (revision) => revision.version === viewerRevision,
  )
  // Secret 待确认通知 model：deck tab / Comment Rail 任务卡共用同一派生
  const secretFinalizationTasks = useMemo(() => {
    if (!viewedEditable || !isFoundationV2Content(viewedEditable)) return []
    return deriveSecretFinalizationTasks(viewedEditable.codex_entries)
  }, [viewedEditable])
  const independentSynopsisPresent = independentSynopsis.version > 0
  const viewedDraftSynopsis =
    viewedEditable && isFoundationV2Content(viewedEditable)
      ? viewedEditable.synopsis ?? ''
      : ''
  const persistedSynopsis = independentSynopsisPresent
    ? independentSynopsis.text
    : viewedDraftSynopsis
  const displayedSynopsis = synopsisEditState
    ? synopsisEditState.workingText
    : persistedSynopsis
  const currentSynopsisDraftIndex = finalIndex
    ?? [...drafts]
      .reverse()
      .find((draft) => draft.status !== 'superseded')
      ?.index
  const synopsisDraftIsCurrent =
    activeDraft !== null
    && activeDraft.status !== 'superseded'
    && currentSynopsisDraftIndex !== undefined
    && activeDraft.index === currentSynopsisDraftIndex
  const synopsisHistorical =
    activeDraft !== null
    && (
      !synopsisDraftIsCurrent
      || viewerRevision !== (activeDraft.activeRevision ?? 1)
    )
  const synopsisReadOnly =
    isRunning
    || isSaving
    || synopsisHistorical
    || viewedEditable === null
    || !isFoundationV2Content(viewedEditable)
  const synopsisSourceLabel = independentSynopsisPresent
    ? independentSynopsis.source
      ? `${SYNOPSIS_SOURCE_LABELS[independentSynopsis.source]} · ${independentSynopsis.phase}`
      : independentSynopsis.phase
    : viewedRevision
      ? DRAFT_SOURCE_LABELS[viewedRevision.source]
      : 'Bible 候选'
  const synopsisAgentValidated =
    !independentSynopsisPresent
    && viewedEditable !== null
    && isFoundationV2Content(viewedEditable)
    && viewedDraftSynopsis.trim().length > 0
    && viewedRevision?.source === 'architect'
    && !synopsisSectionEditing

  const currentSynopsisGenerationContext: SynopsisGenerationContext | null = activeDraft
    ? {
        bookId,
        draftIndex: activeDraft.index,
        draftRevision: viewerRevision,
        synopsisVersion: independentSynopsis.version,
        intentText: synopsisEditDirty ? displayedSynopsis : null,
      }
    : null
  const currentSynopsisGenerationContextRef = useRef(currentSynopsisGenerationContext)
  currentSynopsisGenerationContextRef.current = currentSynopsisGenerationContext
  const synopsisGenerationBusy =
    synopsisAiBusy
    || activeBookBibleRun?.stage === 'synopsis'
    || activeDraft?.synopsisGeneration?.status === 'generating'
  const synopsisHasLocalAttempt = synopsisAiBusy
    || synopsisAiError !== null
    || synopsisEditState?.generationOriginText !== null
  const synopsisGenerationError = synopsisAiError
    ?? (!synopsisHasLocalAttempt && activeDraft?.synopsisGeneration?.status === 'error'
      ? activeDraft.synopsisGeneration.message
      : null)
  const synopsisPreflightMissingBases = synopsisAiPreflightBases.length > 0
    ? synopsisAiPreflightBases
    : activeDraft?.synopsisGeneration?.status === 'error'
      && activeDraft.synopsisGeneration.code === 'preflight-missing-bases'
      ? activeDraft.synopsisGeneration.missingBases ?? []
      : []
  const synopsisCandidateStale = Boolean(
    synopsisCandidateSet
      && currentSynopsisGenerationContext
      && (
        !synopsisCandidateContext
        || !synopsisContextsEqual(
          currentSynopsisGenerationContext,
          synopsisCandidateContext,
        )
        || (synopsisCandidateContext.origin === 'persisted'
          && !shouldPresentSynopsisCandidateSet(
            bookId,
            synopsisCandidateSet,
            independentSynopsis.version,
            currentSynopsisGenerationContext.draftIndex,
            currentSynopsisGenerationContext.draftRevision,
            synopsisCandidateWorkset ?? undefined,
            synopsisEditDirty ? displayedSynopsis : null,
          ))
      ),
  )

  useEffect(() => {
    const persistedCandidates = activeDraft?.synopsisCandidates
    const persistedWorkset = activeDraft?.synopsisWorkset
    const currentBindingValid = Boolean(
      persistedCandidates
      && currentSynopsisGenerationContext
      && shouldPresentSynopsisCandidateSet(
        bookId,
        persistedCandidates,
        independentSynopsis.version,
        currentSynopsisGenerationContext.draftIndex,
        currentSynopsisGenerationContext.draftRevision,
        persistedWorkset,
        synopsisEditDirty ? displayedSynopsis : null,
      ),
    )
    const alreadyAccepted = Boolean(
      persistedCandidates
      && synopsisCandidateWasAlreadyAccepted(persistedCandidates, independentSynopsis.text),
    )
    const available = Boolean(
      persistedCandidates
      && currentSynopsisGenerationContext
      && currentBindingValid
      && !alreadyAccepted,
    )
    if (available && persistedCandidates) {
      if (editState.mode === 'viewing' && activeDraft) {
        editDispatch({
          type: 'START_EDIT',
          field: 'storyFrame',
          original: extractEditable(activeDraft),
          synopsisCheckpoint: resolveSynopsisCheckpoint(
            independentSynopsis,
            extractEditable(activeDraft),
          ),
        })
      } else if (
        editState.mode === 'working'
        && !editState.editingFields.includes('storyFrame')
      ) {
        editDispatch({ type: 'TOGGLE_FIELD', field: 'storyFrame' })
      }
      editDispatch({ type: 'SET_SYNOPSIS_REVIEW', candidateSet: persistedCandidates })
    } else if (editState.mode === 'working' && editState.synopsis.candidateSet) {
      editDispatch({ type: 'DISCARD_SYNOPSIS_REVIEW' })
    }
    if (
      persistedCandidates
      && activeDraft
      && (!currentBindingValid || alreadyAccepted)
      && window.muses?.pipeline?.discardBookSynopsisCandidates
    ) {
      const activeRevision = activeDraft.activeRevision ?? 1
      void window.muses.pipeline.discardBookSynopsisCandidates({
        bookId,
        draftIndex: activeDraft.index,
        draftRevision: activeRevision,
        guard: persistedCandidates.schemaVersion === 3
          ? {
              schemaVersion: 3,
              worksetBinding: persistedCandidates.worksetBinding,
            }
          : { schemaVersion: 2 },
      }).then(() => {
        setActiveDraft((previous) => {
          if (!previous || previous.index !== activeDraft.index) return previous
          const {
            synopsisCandidates: _discardedCandidates,
            synopsisWorkset: _discardedWorkset,
            ...rest
          } = previous
          return {
            ...rest,
            synopsisGeneration: { status: 'pending' },
          }
        })
        setSynopsisCleanupFailed(false)
      }).catch(() => {
        setSynopsisCleanupFailed(true)
      })
    }
    setSynopsisCandidateWorkset(
      available
        && persistedCandidates?.schemaVersion === 3
        && persistedWorkset
        && synopsisBindingsEqual(
          persistedCandidates.worksetBinding,
          {
            compilerVersion: persistedWorkset.compilerVersion,
            sourceRevisionRefs: [...persistedWorkset.sourceRevisionRefs],
            worksetDigest: persistedWorkset.worksetDigest,
          },
        )
        ? persistedWorkset
        : null,
    )
    setSynopsisCandidateContext(
      available && persistedCandidates && currentSynopsisGenerationContext
          ? freezeSynopsisCandidateContext(
              currentSynopsisGenerationContext,
              persistedCandidates,
              'persisted',
            )
        : null,
    )
    setSynopsisAiError(null)
    setSynopsisAiPreflightBases([])
  }, [
    activeDraft?.index,
    activeDraft?.synopsisCandidates,
    activeDraft?.synopsisWorkset,
    activeDraft,
    bookId,
    editDispatch,
    editState.mode,
    independentSynopsis.text,
    independentSynopsis.version,
    displayedSynopsis,
    synopsisEditDirty,
    viewerRevision,
  ])

  useEffect(() => {
    if (editState.mode !== 'working') return
    editDispatch({
      type: 'HYDRATE_SYNOPSIS_CHECKPOINT',
      text: persistedSynopsis,
      version: independentSynopsis.version,
    })
  }, [editDispatch, editState.mode, independentSynopsis.version, persistedSynopsis])

  const canReviseSynopsisWithAi =
    !synopsisReadOnly
    && activeDraft !== null
    && activeDraft.status !== 'generating'

  const handleReviseSynopsisWithAi = useCallback(async () => {
    if (
      !activeDraft
      || !canReviseSynopsisWithAi
      || synopsisAiBusy
      || synopsisPromptBusy
    ) return
    const pipeline = window.muses?.pipeline
    if (!pipeline) {
      setSynopsisAiError('AI 生成通道不可用：preload bridge missing')
      return
    }
    if (editState.mode === 'viewing') {
      editDispatch({
        type: 'START_EDIT',
        field: 'storyFrame',
        original: extractEditable(activeDraft),
        synopsisCheckpoint: resolveSynopsisCheckpoint(
          independentSynopsis,
          extractEditable(activeDraft),
        ),
      })
    } else if (
      editState.mode === 'working'
      && !editState.editingFields.includes('storyFrame')
    ) {
      editDispatch({ type: 'TOGGLE_FIELD', field: 'storyFrame' })
    }
    editDispatch({ type: 'START_SYNOPSIS_GENERATION' })
    const requestContext: SynopsisGenerationContext = {
      bookId,
      draftIndex: activeDraft.index,
      draftRevision: viewerRevision,
      synopsisVersion: independentSynopsis.version,
      intentText: synopsisEditDirty ? displayedSynopsis : null,
    }
    setSynopsisAiBusy(true)
    setSynopsisAiError(null)
    setSynopsisAiPreflightBases([])
    try {
      const result = await pipeline.reviseBookSynopsis({
        bookId: requestContext.bookId,
        draftIndex: requestContext.draftIndex,
        baseRevision: requestContext.draftRevision,
        ...(requestContext.intentText !== null
          ? { intentText: requestContext.intentText }
          : {}),
      })
      const candidates = result.candidateSet
      const currentContext = currentSynopsisGenerationContextRef.current
      if (
        !currentContext
        || !synopsisContextsEqual(currentContext, requestContext)
        || !synopsisBindingsEqual(candidates.worksetBinding, {
          compilerVersion: result.workset.compilerVersion,
          sourceRevisionRefs: [...result.workset.sourceRevisionRefs],
          worksetDigest: result.workset.worksetDigest,
        })
      ) {
        setSynopsisAiError('简介候选生成期间上下文已变化，请在当前版本重试。')
        return
      }
      editDispatch({ type: 'SET_SYNOPSIS_REVIEW', candidateSet: candidates })
      setSynopsisCandidateWorkset(result.workset)
      setSynopsisCandidateContext(freezeSynopsisCandidateContext(
        requestContext,
        candidates,
        'transient',
      ))
    } catch (error) {
      const missingBases = synopsisPreflightBasesFromError(error)
      setSynopsisAiPreflightBases(missingBases)
      setSynopsisAiError(missingBases.length > 0
        ? `生成前缺少依据：${missingBases.map((basis) => SYNOPSIS_BASIS_LABELS[basis]).join('、')}。`
        : SYNOPSIS_GENERATION_ERROR_MESSAGE)
    } finally {
      setSynopsisAiBusy(false)
    }
  }, [
    activeDraft,
    bookId,
    canReviseSynopsisWithAi,
    displayedSynopsis,
    synopsisEditDirty,
    independentSynopsis.version,
    synopsisAiBusy,
    synopsisPromptBusy,
    viewerRevision,
    editDispatch,
    editState,
  ])

  const handleAcceptSynopsisProposal = useCallback(async () => {
    if (
      !synopsisProposal
      || !synopsisCandidateSet
      || !synopsisCandidateContext
      || !activeDraft
      || !viewedEditable
      || synopsisReadOnly
      || synopsisAiBusy
      || manualSaveInFlightRef.current
    ) {
      return
    }
    const currentContext = currentSynopsisGenerationContextRef.current
    const candidateMatchesFrozenContext =
      synopsisCandidateSet.schemaVersion === synopsisCandidateContext.schemaVersion
      && (synopsisCandidateSet.schemaVersion === 2
        || (synopsisCandidateContext.schemaVersion === 3
          && synopsisCandidateContext.worksetBinding !== undefined
          && synopsisBindingsEqual(
            synopsisCandidateSet.worksetBinding,
            synopsisCandidateContext.worksetBinding,
          )))
    const candidateMatchesCurrentContext = currentContext !== null
      && synopsisContextsEqual(currentContext, synopsisCandidateContext)
      && (synopsisCandidateContext.origin === 'transient'
        || shouldPresentSynopsisCandidateSet(
          synopsisCandidateContext.bookId,
          synopsisCandidateSet,
          currentContext.synopsisVersion,
          currentContext.draftIndex,
          currentContext.draftRevision,
        ))
    if (!candidateMatchesFrozenContext || !candidateMatchesCurrentContext) {
      setSynopsisAiError('简介候选已过期，请在当前草稿版本重新生成。')
      return
    }
    const pipeline = window.muses?.pipeline
    if (!pipeline) {
      setSynopsisAiError('保存通道不可用：preload bridge missing')
      return
    }
    setSynopsisAiBusy(true)
    setSynopsisAiError(null)
    setSynopsisAiPreflightBases([])
    const finishManualSave = beginManualSave()
    try {
      await cancelDraftAutoSaveAndWait()
      const saved = await pipeline.saveAuthorSynopsis({
        bookId: synopsisCandidateContext.bookId,
        text: synopsisProposal.text,
        expectedVersion: synopsisCandidateContext.synopsisVersion,
        source: 'synopsis',
        draftIndex: synopsisCandidateContext.draftIndex,
        draftRevision: synopsisCandidateContext.draftRevision,
        candidateProvenance: synopsisCandidateSet.schemaVersion === 3
          ? {
              schemaVersion: 3,
              candidateId: synopsisProposal.id,
              worksetBinding: synopsisCandidateSet.worksetBinding,
            }
          : {
              schemaVersion: 2,
              candidateId: synopsisProposal.id,
            },
      })
      applySavedSynopsis(saved.synopsis)
      editDispatch({
        type: 'SET_SYNOPSIS_CHECKPOINT',
        text: saved.synopsis.text,
        version: saved.synopsis.activeVersion,
      })
      const current = editStateRef.current
      if (current.mode === 'working') {
        try {
          await persistSynopsisCheckpointSidecar(current, {
            text: saved.synopsis.text,
            version: saved.synopsis.activeVersion,
          })
          setSynopsisSidecarCleanupPending(false)
        } catch (error) {
          const message = `候选已采用，但更新工作状态失败：${error instanceof Error ? error.message : String(error)}`
          setSynopsisSidecarCleanupPending(true)
          editDispatch({
            type: 'SET_LANE_SAVE_STATUS',
            lane: 'synopsis',
            status: 'failed',
            error: message,
          })
          setAutoSaveError(message)
          setSynopsisAiError(message)
        }
      }
      setSynopsisCandidateContext(null)
      setSynopsisCandidateWorkset(null)
      setSynopsisCleanupFailed(saved.candidateCleanupPending === true)
      setActiveDraft((previous) => {
        if (!previous || previous.index !== activeDraft.index) return previous
        const {
          synopsisCandidates: _acceptedCandidates,
          synopsisWorkset: _acceptedWorkset,
          ...rest
        } = previous
        return {
          ...rest,
          synopsisGeneration: saved.generation ?? { status: 'ready' },
        }
      })
    } catch (error) {
      setSynopsisAiError(error instanceof Error ? error.message : String(error))
    } finally {
      finishManualSave()
      setSynopsisAiBusy(false)
    }
  }, [
    activeDraft,
    applySavedSynopsis,
    bookId,
    independentSynopsis.version,
    synopsisAiBusy,
    synopsisCandidateContext,
    synopsisCandidateSet,
    synopsisProposal,
    synopsisReadOnly,
    viewerRevision,
    viewedEditable,
    cancelDraftAutoSaveAndWait,
    beginManualSave,
    editDispatch,
  ])

  const handleDismissSynopsisProposal = useCallback(async () => {
    if (!activeDraft || !synopsisCandidateSet || synopsisAiBusy) return
    const pipeline = window.muses?.pipeline
    if (!pipeline) {
      setSynopsisAiError('放弃候选失败：preload bridge missing')
      return
    }
    try {
      if (typeof pipeline.discardBookSynopsisCandidates === 'function') {
        await pipeline.discardBookSynopsisCandidates({
          bookId,
          draftIndex: activeDraft.index,
          draftRevision: synopsisCandidateContext?.draftRevision
            ?? (activeDraft.activeRevision ?? 1),
          guard: synopsisCandidateSet.schemaVersion === 3
            ? {
                schemaVersion: 3,
                worksetBinding: synopsisCandidateSet.worksetBinding,
              }
            : { schemaVersion: 2 },
        })
      }
      editDispatch({ type: 'DISCARD_SYNOPSIS_REVIEW' })
      setSynopsisCandidateContext(null)
      setSynopsisCandidateWorkset(null)
      setSynopsisAiError(null)
      setActiveDraft((previous) => {
        if (!previous || previous.index !== activeDraft.index) return previous
        const {
          synopsisCandidates: _discardedCandidates,
          synopsisWorkset: _discardedWorkset,
          ...rest
        } = previous
        return { ...rest, synopsisGeneration: { status: 'pending' } }
      })
    } catch (error) {
      setSynopsisAiError(`放弃候选失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }, [
    activeDraft,
    bookId,
    editDispatch,
    synopsisAiBusy,
    synopsisPromptBusy,
    synopsisCandidateContext,
    synopsisCandidateSet,
  ])

  const handleRetrySynopsis = useCallback(async () => {
    if (!activeDraft || synopsisGenerationBusy) return
    if (editState.mode === 'viewing') {
      editDispatch({
        type: 'START_EDIT',
        field: 'storyFrame',
        original: extractEditable(activeDraft),
        synopsisCheckpoint: resolveSynopsisCheckpoint(
          independentSynopsis,
          extractEditable(activeDraft),
        ),
      })
    }
    editDispatch({ type: 'START_SYNOPSIS_GENERATION' })
    const pipeline = window.muses?.pipeline
    if (!pipeline) {
      setSynopsisAiError('简介重试通道不可用：preload bridge missing')
      return
    }
    const requestContext: SynopsisGenerationContext = {
      bookId,
      draftIndex: activeDraft.index,
      draftRevision: viewerRevision,
      synopsisVersion: independentSynopsis.version,
      intentText: null,
    }
    setSynopsisAiBusy(true)
    setSynopsisAiError(null)
    setSynopsisAiPreflightBases([])
    setActiveDraft((prev) => prev && prev.index === requestContext.draftIndex
      ? { ...prev, synopsisGeneration: { status: 'generating' } }
      : prev)
    try {
      const result = await pipeline.retryBookSynopsis({
        bookId: requestContext.bookId,
        draftIndex: requestContext.draftIndex,
      })
      const candidates = result.candidateSet
      const currentContext = currentSynopsisGenerationContextRef.current
      if (
        !currentContext
        || !synopsisContextsEqual(currentContext, requestContext)
        || !synopsisCandidateBindingMatchesContext(
          requestContext.bookId,
          candidates,
          requestContext.draftIndex,
          requestContext.draftRevision,
          requestContext.synopsisVersion,
        )
      ) {
        setSynopsisAiError('简介候选生成期间上下文已变化，请在当前版本重试。')
        return
      }
      editDispatch({ type: 'SET_SYNOPSIS_REVIEW', candidateSet: candidates })
      setSynopsisCandidateWorkset(result.workset)
      setSynopsisCandidateContext(freezeSynopsisCandidateContext(
        requestContext,
        candidates,
        'transient',
      ))
      setActiveDraft((prev) => prev && prev.index === requestContext.draftIndex
        ? {
            ...prev,
            synopsisGeneration: { status: 'ready' },
            synopsisCandidates: candidates,
            synopsisWorkset: result.workset,
          }
        : prev)
    } catch (error) {
      const missingBases = synopsisPreflightBasesFromError(error)
      setSynopsisAiPreflightBases(missingBases)
      setSynopsisAiError(missingBases.length > 0
        ? `生成前缺少依据：${missingBases.map((basis) => SYNOPSIS_BASIS_LABELS[basis]).join('、')}。`
        : SYNOPSIS_GENERATION_ERROR_MESSAGE)
      setActiveDraft((prev) => prev && prev.index === requestContext.draftIndex
        ? {
            ...prev,
            synopsisGeneration: missingBases.length > 0
              ? {
                  status: 'error',
                  code: 'preflight-missing-bases',
                  missingBases: [...missingBases],
                  message: `生成前缺少依据：${missingBases.map((basis) => SYNOPSIS_BASIS_LABELS[basis]).join('、')}。`,
                }
              : {
                  status: 'error',
                  code: 'generation-failed',
                  message: SYNOPSIS_GENERATION_ERROR_MESSAGE,
                },
          }
        : prev)
    } finally {
      setSynopsisAiBusy(false)
    }
  }, [
    activeDraft,
    bookId,
    independentSynopsis.version,
    synopsisGenerationBusy,
    viewerRevision,
    editDispatch,
    editState.mode,
  ])
  const handleSynopsisPreflightFix = useCallback((basis?: SynopsisCoverageBasis) => {
    setActiveSection(
      basis === 'cheatMechanism'
        ? 'codexEntries'
        : basis === 'hook'
          ? 'pendingHooks'
          : 'storyFrame',
    )
  }, [])
  // V2 anomaly axis: roles/bookRules have no slide on V2 drafts. They are
  // bypass-selected into the Codex rail diagnostics slot (never railIssues),
  // and every scroll/locate path must fail closed on them.
  //
  // Mirror AuditPanel's first-available discriminator: viewedEditable already
  // prefers the live working/current edit, then the viewed revision; the
  // base architectOutput is only the final fallback. The FIRST present
  // content decides — a V1 shape (no schemaVersion) yields false and is
  // never overridden by a later V2 snapshot.
  const isV2Foundation = useMemo(() => {
    const candidates = [viewedEditable, activeDraft?.architectOutput]
    for (const content of candidates) {
      if (!content || typeof content !== 'object') continue
      if ('schemaVersion' in content) return content.schemaVersion === 2
      return false
    }
    return false
  }, [viewedEditable, activeDraft?.architectOutput])
  const diagnosticIssues = useMemo<readonly MarkerIssue[]>(() => {
    if (markerState.mode !== 'loaded') return []
    return markerState.markerResult.issues.filter((issue) =>
      isV2AnomalousMarkerIssue(issue, isV2Foundation),
    )
  }, [markerState, isV2Foundation])

  useEffect(() => {
    if (markerScrollRequestNonce === null || markerScrollTargetSection === null) return
    if (markerScrollTargetSection === 'synopsis') return
    // Fail closed: an anomalous roles/bookRules target has no slide to open.
    if (
      markerScrollRequestIssue
      && isV2AnomalousMarkerIssue(markerScrollRequestIssue, isV2Foundation)
    ) {
      return
    }
    setActiveSection((current) => (
      current === markerScrollTargetSection ? current : markerScrollTargetSection
    ))
  }, [markerScrollRequestNonce, markerScrollRequestIssueId, markerScrollTargetSection, markerScrollRequestIssue, isV2Foundation])

  const workshopFields = useMemo<readonly WorkshopDeckSection[]>(
    () => viewedEditable ? workshopSectionsFor(viewedEditable) : [],
    [viewedEditable],
  )
  const displayedActiveSection = workshopFields.includes(activeSection)
    ? activeSection
    : 'storyFrame'

  useEffect(() => {
    if (workshopFields.length === 0 || workshopFields.includes(activeSection)) return
    setActiveSection('storyFrame')
  }, [activeSection, workshopFields])

  useEffect(() => {
    setSelectedCodexEntryId(null)
  }, [activeDraft?.index, viewerRevision])

  const sectionMeta = useMemo<Readonly<Record<WorkshopSectionId, SectionDeckMeta>>>(() => {
    const issues = markerState.mode === 'loaded'
      ? markerState.markerResult.issues
      : []
    const issueStates = markerState.mode === 'loaded'
      ? markerState.issueStates
      : {}
    // While generating, project per-section state for the deck: the first
    // not-yet-complete section (display order) is actively streaming, later
    // ones are future/empty. Merge the draft DTO with the event-accumulated
    // local map so a stalled-then-hydrated draft keeps its completes.
    const generating = activeDraft?.status === 'generating'
    const mergedProgress = generating
      ? {
          ...(activeDraft.sectionProgress ?? {}),
          ...(sectionProgress ?? {}),
        }
      : null
    const makeMeta = (field: WorkshopSectionId): SectionDeckMeta => {
      const sectionStatus = mergedProgress !== null
        ? generatingSectionStatus(field, workshopFields, mergedProgress)
        : sectionProgress?.[field]
      const commentCount = issues.filter(
        (issue) => issue.section === field &&
          (issueStates[issue.id] ?? 'open') === 'open',
      ).length
      // codexEntries：评论 + 秘密待确认合算总数，issueNote 分类型进 aria-label
      const secretTaskCount =
        field === 'codexEntries' ? secretFinalizationTasks.length : 0
      return {
        label: SECTION_LABELS[field],
        issueCount: commentCount + secretTaskCount,
        ...(secretTaskCount > 0
          ? { issueNote: `${commentCount} 评论 + ${secretTaskCount} 秘密待确认` }
          : {}),
        ...(sectionStatus ? { sectionStatus } : {}),
      }
    }
    return {
      synopsis: makeMeta('synopsis'),
      storyFrame: makeMeta('storyFrame'),
      volumeMap: makeMeta('volumeMap'),
      roles: makeMeta('roles'),
      bookRules: makeMeta('bookRules'),
      codexEntries: makeMeta('codexEntries'),
      pendingHooks: makeMeta('pendingHooks'),
    }
  }, [markerState, sectionProgress, activeDraft, workshopFields, secretFinalizationTasks])

  // Compute a sidecar-vs-baseRevision diff + harness result. Used in two
  // places: WorkshopFooter gates 申请重审 by passed/!passed; AuditPanel
  // surfaces the per-field stats as an "编辑进度" card so the user can see
  // how close they are to the threshold while editing.
  const bookBibleHasDirtyFields = hasDirtyFields
  const workingSynopsisLane = useMemo(() => {
    if (editState.mode !== 'working') return undefined
    return {
      checkpointVersion: editState.synopsis.checkpointVersion,
      checkpointText: editState.synopsis.checkpointText,
      workingText: editState.synopsis.workingText,
      ...(editState.synopsis.generationOriginText !== null
        ? { generationOriginText: editState.synopsis.generationOriginText }
        : {}),
    }
  }, [editState])
  const synopsisHasDirtyFields = workingSynopsisLane !== undefined
    && workingSynopsisLane.workingText !== workingSynopsisLane.checkpointText
  const workingDiffStats: ReadonlyArray<FieldDiffStats> | null = useMemo(() => {
    if (bookBibleEditState.mode !== 'working' && bookBibleEditState.mode !== 'saving') {
      return null
    }
    return computeDiffStats(bookBibleEditState.original, bookBibleEditState.editDraft)
  }, [bookBibleEditState])
  const workingHarnessResult: HarnessResult | null = useMemo(() => {
    if (!workingDiffStats) return null
    return checkHarness(workingDiffStats)
  }, [workingDiffStats])

  const draftAutoSave = useDraftAutoSave(bookId, bookBibleEditState, {
    paused:
      markerLocked
      || isSaving
      || isRunning
      || synopsisAiBusy
      || synopsisPromptBusy
      || synopsisEditState?.saveStatus === 'saving'
      || structuredLocalBlocking
      || (!bookBibleHasDirtyFields && !synopsisHasDirtyFields),
    ...(workingSynopsisLane ? { synopsisLane: workingSynopsisLane } : {}),
    saveSeqFloor: activeDraft?.committedSeq ?? 0,
    reserveSaveSeq: reserveClientSaveSeq,
    onSaveSeqReserved: (saveSeq) => {
      editDispatch({ type: 'RESERVE_SAVE_SEQ', saveSeq })
    },
    onWriteOk: () => setAutoSaveError(null),
    onStale: (reason) => setAutoSaveError(`自动保存已停止：${reason}`),
    onError: (reason) => setAutoSaveError(`自动保存失败：${reason}`),
  })
  draftAutoSaveCancelRef.current = draftAutoSave.cancelPendingAndWait

  // Live-over-stalled priority: a running run for THIS draft outranks a
  // stale sidecar stalled:true (resume can keep the flag until progress
  // persists). The hook's draftIndex stays null on paths without a
  // draft-created event (resume), so the null case falls back narrowly to
  // the active generating draft only.
  const liveForActiveDraft = activeBookBibleRun !== null
    && activeDraft !== null
    && (
      activeBookBibleRun.draftIndex !== null
        ? activeBookBibleRun.draftIndex === activeDraft.index
        : activeDraft.status === 'generating'
    )

  const stalledDraft = activeDraft?.status === 'generating' && activeDraft.stalled && state.mode === 'viewing'
    && !liveForActiveDraft
    ? activeDraft
    : null

  const countCompleteSections = (draft: BookBibleDraftWithDiff) => {
    if (!draft.sectionProgress) return 0
    return Object.values(draft.sectionProgress).filter((s) => s === 'complete').length
  }

  const footerMode: 'editing' | 'viewing' | 'running' =
    isEditing ? 'editing' : isRunning ? 'running' : 'viewing'

  // Section-local ownership: Hook and volume reports match independently
  // against their own raw. Editing one section must not drop the other.
  // Never annotate from an unrestored sidecarPending report.
  const hooksFormatSection = viewedEditable
    ? selectMatchingSectionReport(
      workingFormatReport?.pendingHooks,
      revisionFormatReport?.pendingHooks,
      readWorkshopSection(viewedEditable, 'pendingHooks'),
    )
    : undefined
  const volumeFormatSection = viewedEditable
    ? selectMatchingSectionReport(
      workingFormatReport?.volumeMap,
      revisionFormatReport?.volumeMap,
      readWorkshopSection(viewedEditable, 'volumeMap'),
    )
    : undefined
  const storyFormatSection = viewedEditable
    ? selectMatchingSectionReport(
      workingFormatReport?.storyFrame,
      revisionFormatReport?.storyFrame,
      readWorkshopSection(viewedEditable, 'storyFrame'),
    )
    : undefined
  const codexFormatSection = viewedEditable && isFoundationV2Content(viewedEditable)
    ? selectMatchingSectionReport(
      workingFormatReport?.codexEntries,
      revisionFormatReport?.codexEntries,
      readWorkshopSection(viewedEditable, 'codexEntries'),
    )
    : undefined
  const visibleCodexRepairRaw = unresolvedCodexRepairSource
  const formatBlocked =
    isSectionFormatBlocked(storyFormatSection)
    || isSectionFormatBlocked(codexFormatSection)
    || visibleCodexRepairRaw !== null
    || isSectionFormatBlocked(hooksFormatSection)
    || isSectionFormatBlocked(volumeFormatSection)

  // Latch repair-session origin when a blocked report is present; do not clear
  // here when local edits make formatBlocked false (completion action must stay).
  useEffect(() => {
    if (formatBlocked) setFormatRepairSession(true)
  }, [formatBlocked])

  // Further edits after a repair save invalidate the audit-only target.
  useEffect(() => {
    if (!repairAuditTarget) return
    if (editState.mode === 'working' && computeHasDirtyFields(editState)) {
      setRepairAuditTarget(null)
      return
    }
    if (
      isStructuredLocalBlocking(structuredLocalState.pendingHooks)
      || isStructuredLocalBlocking(structuredLocalState.volumeMap)
      || isStructuredLocalBlocking(structuredLocalState.codexEntries)
    ) {
      setRepairAuditTarget(null)
    }
  }, [repairAuditTarget, editState, structuredLocalState])

  // Drop local structured signals when leaving a working edit session.
  useEffect(() => {
    if (editState.mode === 'working' || editState.mode === 'saving') return
    setStructuredLocalState({})
    setCodexRepairRaw(null)
    setCodexRepairResolved(false)
  }, [editState.mode])

  // Drop a working report only when neither gated section still matches.
  useEffect(() => {
    if (!workingFormatReport) return
    if (editState.mode !== 'working' && editState.mode !== 'saving') {
      setWorkingFormatReport(undefined)
      return
    }
    if (!formatReportTouchesContent(workingFormatReport, editState.editDraft)) {
      setWorkingFormatReport(undefined)
    }
  }, [workingFormatReport, editState])
  const viewerCharacterCount = viewedEditable === null
    ? 0
    : workshopFields.reduce((total, field) => {
        const canonical = readWorkshopSection(viewedEditable, field).length
        const buffered = activeDraft?.status === 'generating'
          ? (activeDraft.sectionBuffers?.[field]?.length ?? 0)
          : 0
        return total + Math.max(canonical, buffered)
      }, 0)
  const viewerAuditReport =
    activeDraft?.revisions?.find((revision) => revision.version === viewerRevision)?.auditReport
      ?? activeDraft?.auditReport
      ?? null
  const draftStripActiveRevision =
    activeDraft?.index === activeIndex &&
    (editState.mode === 'idle' || editState.draftIndex === activeIndex)
      ? uiActiveRevision
      : undefined
  const viewedRevisionAudit =
    activeDraft?.revisions?.find((revision) => revision.version === uiActiveRevision)
      ?.auditReport ?? activeDraft?.auditReport ?? null

  // Single source-owned AuditPanel expression: either the transient preview
  // island or the Transcript host — never both.
  const markerSourceEditable =
    editState.mode === 'working' || editState.mode === 'saving'
      ? editState.original
      : viewedEditable
  const auditPanel = activeDraft ? (
    <AuditPanel
      draft={activeDraft}
      activeRevision={uiActiveRevision}
      running={isRunning}
      runningLabel={runningLabel}
      bookId={bookId}
      liveEditable={viewedEditable}
      markerSourceEditable={markerSourceEditable}
      presentation={previewAnchor ? 'preview' : 'full'}
      {...(workingDiffStats ? { workingDiffStats } : {})}
      {...(workingHarnessResult ? { workingHarnessResult } : {})}
      onReauditDraft={
        viewedRevisionAudit === null && !isRunning && activeIndex !== null
          ? () => { void handleReauditDraft() }
          : undefined
      }
    />
  ) : null
  const auditSurface = previewAnchor && auditPanel ? (
    <AuditPreviewIsland
      anchorRect={previewAnchor}
      shellRef={auditIslandRef}
      onRequestClose={closePreviewAndRestoreFocus}
      onPin={promoteAudit}
      onKeepOpen={cancelPreviewClose}
      onScheduleClose={schedulePreviewClose}
    >
      {auditPanel}
    </AuditPreviewIsland>
  ) : auditPanel && auditHostElement ? createPortal(auditPanel, auditHostElement) : null
  const auditTrigger = activeDraft ? (
    <button
      ref={auditTriggerRef}
      type="button"
      className="util-btn aw-header-audit-btn"
      title={auditTabActive
        ? '关闭右侧 Transcript 架构评审'
        : '在右侧 Transcript 打开架构评审'}
      aria-haspopup="dialog"
      aria-pressed={auditTabActive}
      aria-expanded={previewAnchor !== null}
      {...(previewAnchor ? { 'aria-controls': 'aw-audit-preview' } : {})}
      onPointerEnter={openPreview}
      onPointerLeave={schedulePreviewClose}
      onFocus={openPreview}
      onBlur={(event) => {
        const next = event.relatedTarget
        if (
          next instanceof Node
          && (
            auditIslandRef.current?.contains(next)
            || auditTriggerRef.current?.contains(next)
          )
        ) {
          return
        }
        schedulePreviewClose()
      }}
      onClick={toggleAudit}
    >
      <IconEye size={12} />
      <span>查看评审</span>
    </button>
  ) : null
  const workshopHeading = (
    <div className="aw-header-identity">
      <span className="aw-title">{bookTitle}</span>
      <span className="aw-header-kind">设定稿</span>
    </div>
  )

  return (
    <div className="aw-workshop">
      {drafts.length > 0 ? (
        <WorkshopFooter
          placement="header"
          heading={workshopHeading}
          supplementaryActions={auditTrigger}
          mode={footerMode}
          running={isRunning}
          activeDraft={activeDraft}
          activeIndex={activeIndex}
          activeRevision={uiActiveRevision}
          finalIndex={finalIndex}
          onRetry={handleRetry}
          {...(onClose ? { onClose } : {})}
          onCancelEdit={handleCancelEdit}
          onSaveEdit={handleSaveEdit}
          onRequestReaudit={handleRequestReaudit}
          onCompleteAndAudit={handleCompleteAndAudit}
          onSetFinal={handleSetFinal}
          {...(canOfferFoundationUpgrade
            ? { onUpgradeFoundation: () => { void handleUpgradeFoundation() } }
            : {})}
          hasDirtyFields={hasDirtyFields}
          isSaving={isSaving}
          isUpgradingFoundation={isUpgradingFoundation}
          revisionLocked={markerLocked}
          hasWorkingSidecar={hasWorkingSidecar}
          formatBlocked={formatBlocked}
          formatRepairSession={formatRepairSession}
          {...(workingHarnessResult ? { workingHarnessResult } : {})}
        />
      ) : (
        <header className="aw-header">
          <div className="aw-actions aw-actions-header">
            {workshopHeading}
          </div>
        </header>
      )}

      {drafts.length > 0 && (
        <div className="aw-drafts-restore-anchor">
          <DraftStrip
            drafts={drafts}
            activeIndex={activeIndex}
            finalIndex={finalIndex}
            onSelect={(index) => {
              if (synopsisEditDirty) {
                setAutoSaveError('请先保存简介或取消编辑，再切换稿件')
                return
              }
              if (isEditing) {
                clearCodexRepair()
                editDispatch({ type: 'CANCEL_EDIT' })
              }
              dispatch({ type: 'SELECT_DRAFT', index })
            }}
            activeDraft={activeDraft}
            liveGeneratingForActive={liveForActiveDraft}
            {...(draftStripActiveRevision === undefined
              ? {}
              : { activeRevision: draftStripActiveRevision })}
            finalRevisionForActive={activeDraft?.finalRevision}
            hasWorkingDraftForActive={activeSummary?.hasWorkingDraft ?? false}
            onSwitchRevision={(version) => {
              if (!activeDraft) return
              if (synopsisEditDirty) {
                setAutoSaveError('请先保存简介或取消编辑，再切换版本')
                return
              }
              const target = activeDraft.revisions?.find((r) => r.version === version)
              if (!target) return
              setWorkingFormatReport(undefined)
              clearFormatRepairLifecycle()
              clearCodexRepair()
              editDispatch({
                type: 'SWITCH_REVISION',
                activeRevision: version,
                original: target.content,
              })
            }}
            onCommitFork={(label) => {
              void commitManualEdit(label, 'fork')
            }}
            onRenameRevision={(version, label) => {
              if (activeIndex === null) return
              void (async () => {
                try {
                  await window.muses?.pipeline.renameBookBibleRevision({
                    bookId,
                    draftIndex: activeIndex,
                    revision: version,
                    label,
                  })
                  invalidateDraft(activeIndex)
                  const next = await openDraft(activeIndex, { force: true })
                  applyActiveDraftIfCurrent(activeIndex, next)
                } catch (error) {
                  console.warn('renameBookBibleRevision failed:', error)
                }
              })()
            }}
            onPurgeRevision={(version) => {
              if (activeIndex === null) return
              void (async () => {
                try {
                  await window.muses?.pipeline.purgeBookBibleRevision({
                    bookId,
                    draftIndex: activeIndex,
                    revision: version,
                  })
                  invalidateDraft(activeIndex)
                  const next = await openDraft(activeIndex, { force: true })
                  applyActiveDraftIfCurrent(activeIndex, next)
                } catch (error) {
                  // Store guards (last revision / final / stranded sidecar)
                  // surface here — the user must be told why nothing happened.
                  const message = error instanceof Error ? error.message : String(error)
                  dispatch({ type: 'RUN_FAIL', error: `清除版本失败：${message}` })
                }
              })()
            }}
            onSetFinalRevision={(version) => {
              if (activeIndex === null) return
              if (markerLocked) {
                dispatch({ type: 'RUN_FAIL', error: '请先完成或取消当前 AI 修改，再设为终稿' })
                return
              }
              if (synopsisEditDirty) {
                setAutoSaveError('请先保存简介或取消编辑，再设为最终稿')
                return
              }
              void (async () => {
                try {
                  await window.muses?.pipeline.setBookBibleFinal(
                    bookId,
                    activeIndex,
                    version,
                    independentSynopsis.version,
                  )
                  invalidateDraft(activeIndex)
                  const next = await openDraft(activeIndex, { force: true })
                  applyActiveDraftIfCurrent(activeIndex, next)
                } catch (error) {
                  const message = error instanceof Error ? error.message : String(error)
                  dispatch({ type: 'RUN_FAIL', error: `设为终稿失败：${message}` })
                }
              })()
            }}
            canFork={editState.mode === 'working' && bookBibleHasDirtyFields}
            actionsDisabled={isRunning && !isSaving}
            finalizationDisabled={markerLocked}
            saveInFlight={isSaving}
            savePausedReason={
              markerLocked
                ? 'AI 修改进行中，保存已暂停'
                : structuredLocalBlocking
                  ? '结构化内容尚未可保存'
                  : null
            }
            formatBlockedForActive={formatBlocked}
          />
          {sidecarPending && sidecarPending.draftIndex === activeIndex && (
            <div
              className="aw-restore-overlay aw-restore-overlay-prompt"
              role="dialog"
              aria-labelledby="aw-restore-prompt-title"
            >
              <p id="aw-restore-prompt-title" className="aw-restore-overlay-text">
                发现 {formatSidecarAge(sidecarPending.sidecar.updatedAt)} 的未保存编辑
              </p>
              <div className="aw-restore-overlay-actions">
                <button
                  type="button"
                  className="aw-btn"
                  onClick={() => { void handleDiscardSidecar() }}
                >
                  丢弃
                </button>
                <button
                  type="button"
                  className="aw-btn aw-btn-primary"
                  onClick={handleRestoreSidecar}
                >
                  恢复编辑
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {state.mode === 'idle-error' && (
        <div className="aw-bootstrap-error">
          <div className="aw-error" role="alert">
            {state.error}
            <button className="aw-error-dismiss" onClick={() => dispatch({ type: 'CLEAR_ERROR' })} aria-label="关闭错误提示">
              <IconX size={12} />
            </button>
          </div>
          <div className="aw-bootstrap-retry">
            <p>设定稿生成失败，可以重试</p>
            <button className="aw-btn aw-btn-primary" onClick={() => dispatch({ type: 'RETRY_BOOTSTRAP' })}>
              <IconRetry size={13} /> 重新生成
            </button>
          </div>
        </div>
      )}

      {state.mode === 'bootstrapping' && activeDraft === null && (
        <main
          className="aw-bootstrap-shell"
          role="status"
          aria-live="polite"
          aria-label={activeIndex === null ? '正在创建第一份设定稿' : `正在载入设定稿 ${activeIndex}`}
        >
          <div className="aw-bootstrap-shell-head">
            <div>
              <strong>{activeIndex === null ? '正在搭建设定稿' : `正在载入设定稿 #${activeIndex}`}</strong>
              <span>结构会在生成过程中逐段出现</span>
            </div>
            {activeBookBibleRun
              ? <ArchitectRunControl state={activeBookBibleRun} />
              : <span className="aw-spinner" aria-hidden="true" />}
          </div>
          <div className="aw-bootstrap-shell-lines" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        </main>
      )}

      {isSaving && state.mode !== 'running' && (
        <div className="aw-status">
          <span className="aw-spinner" aria-hidden />
          {runningLabel ?? '保存中...'}
        </div>
      )}

      {errorMsg && state.mode !== 'idle-error' && (
        <div className="aw-error" role="alert">
          {errorMsg}
          <button
            className="aw-error-dismiss"
            onClick={() => {
              dispatch({ type: 'CLEAR_ERROR' })
              editDispatch({ type: 'CLEAR_ERROR' })
              setAutoSaveError(null)
              setFoundationUpgradeError(null)
            }}
            aria-label="关闭错误提示"
          >
            <IconX size={12} />
          </button>
        </div>
      )}

      {activeDraft && (
        <div className="aw-body">
          <div className="aw-draft-viewer">
            <div className="aw-draft-viewer-scroll">
              <SectionDeck
                viewerMeta={{
                  draftIndex: activeDraft.index,
                  revision: viewerRevision,
                  characterCount: viewerCharacterCount,
                  status: activeDraft.status,
                  score: viewerAuditReport?.totalScore ?? null,
                  reviewRunning: isReauditing,
                  ...(activeDraft.status === 'generating' && activeDraft.stalled
                    && !liveForActiveDraft
                    ? { stalled: true }
                    : {}),
                }}
                runControl={
                  activeBookBibleRun
                    ? <ArchitectRunControl state={activeBookBibleRun} />
                    : null
                }
                activeSection={displayedActiveSection}
                onSectionChange={setActiveSection}
                sectionMeta={sectionMeta}
                fields={workshopFields}
                renderSection={(field) => {
                  const fieldIssues = markerState.mode === 'loaded'
                    ? markerState.markerResult.issues.filter((i) => i.section === field)
                    : []
                  const issueStates = markerState.mode === 'loaded'
                    ? markerState.issueStates
                    : {}
                  if (!viewedEditable) return null
                  const isV2 = isFoundationV2Content(viewedEditable)
                  const fieldEditing =
                    editState.mode === 'working' && editState.editingFields.includes(field)
                  const finalizedBookBibleLocked = activeDraft.status === 'final'
                  const sectionDisabled =
                    isRunning
                    || finalizedBookBibleLocked
                    || viewerRevision !== (activeDraft.activeRevision ?? 1)
                    || synopsisPromptBlocksSectionToggle(field, synopsisPromptBusy)
                    || (
                      field === 'storyFrame'
                      && synopsisEditState?.saveStatus === 'saving'
                    )
                  const canonicalValue = readWorkshopSection(viewedEditable, field)
                  const partialBuffer = activeDraft.status === 'generating'
                    ? activeDraft.sectionBuffers?.[field]
                    : undefined
                  const viewedValue = partialBuffer ?? canonicalValue
                  const baseMarkerSource =
                    editState.mode === 'working' || editState.mode === 'saving'
                      ? readWorkshopSection(editState.original, field)
                      : canonicalValue
                  let customBody: SectionPanelProps['customBody']
                  if (isV2 && field === 'storyFrame') {
                    const storyDocument = parseStoryFrameBoardDocument(viewedValue)
                    const storyDocumentIsPartial = storyDocument !== null
                      && isStoryFramePartialDocument(storyDocument)
                    customBody = storyDocument && (!storyDocumentIsPartial || !fieldEditing || sectionDisabled)
                      ? (context) => {
                          const displayDocument =
                            parseStoryFrameBoardDocument(context.displayValue)
                            ?? storyDocument
                          return (
                            <StoryFrameV2Board
                              document={displayDocument}
                              bookId={bookId}
                              draftIndex={activeDraft.index}
                              draftRevision={activeDraft.activeRevision ?? 1}
                              synopsis={displayedSynopsis}
                              bookTitle={bookTitle}
                              synopsisSource={synopsisSourceLabel}
                              synopsisVersion={independentSynopsis.version}
                              synopsisAgentValidated={synopsisAgentValidated}
                              synopsisReadOnly={
                                synopsisReadOnly
                                || synopsisEditState?.saveStatus === 'saving'
                              }
                              synopsisEditing={synopsisEdit !== null && !synopsisReadOnly}
                              synopsisProposal={synopsisProposal}
                              synopsisCandidateSet={synopsisCandidateSet}
                              synopsisCandidateWorkset={synopsisCandidateWorkset}
                              synopsisCandidateId={selectedSynopsisCandidateId}
                              synopsisCandidateStale={synopsisCandidateStale}
                              synopsisPreflightMissingBases={synopsisPreflightMissingBases}
                              onSynopsisCandidateSelect={(candidateId) => {
                                editDispatch({
                                  type: 'SELECT_SYNOPSIS_CANDIDATE',
                                  candidateId,
                                })
                              }}
                              synopsisAiBusy={synopsisGenerationBusy}
                              synopsisPromptBusy={synopsisPromptBusy}
                              synopsisAiError={synopsisGenerationError}
                              synopsisSaveStatus={synopsisEditState?.saveStatus ?? 'idle'}
                              synopsisSaveError={synopsisEditState?.saveError ?? null}
                              bookBibleSaveStatus={
                                editState.mode === 'working' || editState.mode === 'saving'
                                  ? editState.bookBibleSaveStatus
                                  : 'idle'
                              }
                              bookBibleSaveError={
                                editState.mode === 'working' || editState.mode === 'saving'
                                  ? editState.bookBibleSaveError
                                  : null
                              }
                              onSynopsisPromptBusyChange={setSynopsisPromptBusy}
                              onSynopsisPromptStopReady={handleSynopsisPromptStopReady}
                              {...(canReviseSynopsisWithAi
                                ? { onSynopsisAiRevise: handleReviseSynopsisWithAi }
                                : {})}
                              {...(canReviseSynopsisWithAi
                                ? { onSynopsisCandidateRegenerate: handleReviseSynopsisWithAi }
                                : {})}
                              onSynopsisPreflightFix={handleSynopsisPreflightFix}
                              onSynopsisProposalAccept={handleAcceptSynopsisProposal}
                              {...(activeDraft.synopsisGeneration?.status === 'error'
                                ? {
                                    onSynopsisAiRetry: canReviseSynopsisWithAi
                                      && synopsisEditDirty
                                      ? handleReviseSynopsisWithAi
                                      : handleRetrySynopsis,
                                  }
                                : {})}
                              onSynopsisProposalDismiss={handleDismissSynopsisProposal}
                              onSynopsisChange={(value) => {
                                if (
                                  synopsisEdit === null
                                  || synopsisReadOnly
                                  || synopsisEditState?.saveStatus === 'saving'
                                ) {
                                  return
                                }
                                setSynopsisCandidateContext(null)
                                setSynopsisCandidateWorkset(null)
                                editDispatch({ type: 'UPDATE_SYNOPSIS', value })
                              }}
                              readOnly={
                                !fieldEditing
                                || sectionDisabled
                                || context.revisionLocked
                                || finalizedBookBibleLocked
                              }
                              focusRequest={storyFrameFocusRequest(context)}
                              markerPresentation={storyFrameMarkerPresentation(context)}
                              rewritePresentation={storyFrameRewritePresentation(
                                context,
                                viewedValue,
                                storyDocument,
                              )}
                              onChange={(next) => {
                                if (
                                  editState.mode !== 'working'
                                  || sectionDisabled
                                  || context.revisionLocked
                                  || finalizedBookBibleLocked
                                ) {
                                  return
                                }
                                if (repairAuditTarget) setRepairAuditTarget(null)
                                editDispatch({
                                  type: 'UPDATE_FIELD',
                                  field: 'storyFrame',
                                  value: encodeStoryFrameDocumentV2(next),
                                })
                              }}
                            />
                          )
                        }
                      : fieldEditing && !sectionDisabled
                        ? (
                            <div
                              className="aw-structured-invalid aw-structured-repair"
                              role="group"
                              data-testid="story-frame-v2-invalid"
                            >
                              <strong>
                                {storyDocumentIsPartial
                                  ? 'Story Frame 原始片段尚未完成'
                                  : 'Story Frame 原始片段尚不可解析'}
                              </strong>
                              <textarea
                                className="aw-structured-raw-editor"
                                aria-label="修复 Story Frame 原始文本"
                                value={viewedValue}
                                onChange={(event) => {
                                  if (editState.mode !== 'working' || sectionDisabled) return
                                  if (repairAuditTarget) setRepairAuditTarget(null)
                                  editDispatch({
                                    type: 'UPDATE_FIELD',
                                    field: 'storyFrame',
                                    value: event.currentTarget.value,
                                  })
                                }}
                              />
                            </div>
                          )
                        : (
                            <div className="aw-structured-invalid" role="alert" data-testid="story-frame-v2-invalid">
                              <strong>Story Frame 原始片段尚不可解析</strong>
                              <pre>{viewedValue}</pre>
                            </div>
                          )
                  } else if (isV2 && field === 'codexEntries') {
                    if (visibleCodexRepairRaw !== null) {
                      const repairResult = parseCodexRepairRaw(visibleCodexRepairRaw)
                      // Context renderer so revisionLocked freezes raw repair
                      // the same way it freezes ArchitectCodexDraftPanel.
                      customBody = (context) => {
                        const repairEditing = fieldEditing && !sectionDisabled
                        if (!repairEditing) {
                          return (
                            <div
                              className="aw-structured-invalid"
                              role="alert"
                              data-testid="codex-raw-invalid-preview"
                            >
                              <strong>Codex 原始 JSON 尚未通过严格校验</strong>
                              <pre>{visibleCodexRepairRaw}</pre>
                            </div>
                          )
                        }
                        const repairLocked = context.revisionLocked
                        return (
                          <div
                            className="aw-structured-invalid aw-structured-repair"
                            role="group"
                            data-testid="codex-raw-repair"
                            data-save-blocked={
                              repairLocked || !repairResult.ok ? 'true' : 'false'
                            }
                            data-revision-locked={repairLocked ? 'true' : 'false'}
                          >
                            <strong>修复 Codex 原始 JSON</strong>
                            <textarea
                              className="aw-structured-raw-editor"
                              aria-label="修复 Codex 原始 JSON"
                              value={visibleCodexRepairRaw}
                              readOnly={repairLocked}
                              disabled={repairLocked}
                              onChange={(event) => {
                                if (context.revisionLocked) return
                                handleCodexRepairRawChange(event.currentTarget.value)
                              }}
                            />
                            {!repairResult.ok ? (
                              <pre className="aw-structured-repair-error" role="alert">
                                {repairResult.error}
                              </pre>
                            ) : null}
                          </div>
                        )
                      }
                    } else {
                      customBody = (context) => {
                        const codexEntries = parseCodexPanelEntries(
                          context.displayValue,
                          viewedEditable.codex_entries,
                        )
                        return (
                          <ArchitectCodexDraftPanel
                            entries={codexEntries}
                            selectedId={selectedCodexEntryId}
                            readOnly={
                              !fieldEditing
                              || sectionDisabled
                              || context.revisionLocked
                            }
                            {...(sectionDisabled
                              ? {}
                              : {
                                  // 作者确认是签署动作：就地签署 IPC，
                                  // 不进编辑态、不 fork 新版本
                                  onSecretApprove: (entryId, approved) => {
                                    if (context.revisionLocked) return
                                    if (activeIndex === null) return
                                    const draftIndex = activeIndex
                                    void (async () => {
                                      try {
                                        await window.muses?.pipeline.approveBookBibleSecret({
                                          bookId,
                                          draftIndex,
                                          revision: viewerRevision,
                                          entryId,
                                          approved,
                                        })
                                        invalidateDraft(draftIndex)
                                        const next = await openDraft(draftIndex, {
                                          force: true,
                                        })
                                        applyActiveDraftIfCurrent(draftIndex, next)
                                      } catch (error) {
                                        console.warn(
                                          'approveBookBibleSecret failed:',
                                          error,
                                        )
                                      }
                                    })()
                                  },
                                })}
                            semanticHighlight={codexSemanticHighlight(context)}
                            markerPresentation={codexMarkerPresentation(context)}
                            revisionLocked={context.revisionLocked}
                            onSelect={setSelectedCodexEntryId}
                            onLocalEditorStateChange={(localState) => {
                              handleStructuredLocalStateChange('codexEntries', localState)
                            }}
                            onChange={(entries) => {
                              if (
                                editState.mode !== 'working'
                                || sectionDisabled
                                || context.revisionLocked
                              ) {
                                return
                              }
                              if (repairAuditTarget) setRepairAuditTarget(null)
                              editDispatch({ type: 'UPDATE_CODEX_ENTRIES', entries })
                            }}
                          />
                        )
                      }
                    }
                  }
                  return (
                    <SectionPanel
                      key={field}
                      field={field}
                      value={viewedValue}
                      {...(customBody ? { customBody } : {})}
                      markerSourceText={baseMarkerSource}
                      isActive={field === displayedActiveSection}
                      sectionStatus={activeDraft.status === 'generating' ? activeDraft.sectionProgress?.[field] : undefined}
                      isEditing={fieldEditing}
                      editValue={editState.mode === 'working'
                        ? readWorkshopSection(editState.editDraft, field)
                        : null}
                      onEditChange={(f, v) => {
                        if (editState.mode === 'working') {
                          if (repairAuditTarget) setRepairAuditTarget(null)
                          editDispatch({ type: 'UPDATE_FIELD', field: f, value: v })
                        }
                      }}
                      onToggleEdit={handleToggleEdit}
                      collapsible={false}
                      disabled={sectionDisabled}
                      sectionIndex={workshopFields.indexOf(field) + 1}
                      sectionCount={workshopFields.length}
                      markerIssues={fieldIssues}
                      markerIssueStates={issueStates}
                      bookId={bookId}
                      onAcceptRevision={handleAcceptRevision}
                      onAcceptFormatFailure={handleAcceptFormatFailure}
                      {...(field === 'pendingHooks' || field === 'volumeMap'
                        ? {
                            onLocalEditorStateChange: (state: StructuredLocalEditorState) => {
                              handleStructuredLocalStateChange(field, state)
                            },
                          }
                        : {})}
                      {...(field === 'pendingHooks' && hooksFormatSection
                        ? { formatSection: hooksFormatSection }
                        : {})}
                      {...(field === 'volumeMap' && volumeFormatSection
                        ? { formatSection: volumeFormatSection }
                        : {})}
                      {...(field === 'codexEntries' && diagnosticIssues.length > 0
                        ? {
                            diagnosticIssues,
                            onReauditDraft: () => {
                              void handleReauditDraft()
                            },
                          }
                        : {})}
                      {...(field === 'codexEntries' && secretFinalizationTasks.length > 0
                        ? {
                            railTasks: (
                              <>
                                {secretFinalizationTasks.map((task) => (
                                  <div
                                    key={task.entryId}
                                    className="aw-secret-task"
                                    data-kind="secret-finalization"
                                    data-testid={`secret-task-${task.entryId}`}
                                  >
                                    <span className="aw-secret-task-ic" aria-hidden>
                                      <IconLock size={12} />
                                    </span>
                                    <div className="aw-secret-task-body">
                                      <b>秘密待确认：{task.entryName}</b>
                                      <p>
                                        {task.reasons
                                          .map((reason) => SECRET_FINALIZATION_REASON_LABEL[reason])
                                          .join('；')}
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      className="aw-secret-task-cta"
                                      onClick={() => {
                                        setActiveSection('codexEntries')
                                        setSelectedCodexEntryId(task.entryId)
                                      }}
                                    >
                                      前往处理
                                    </button>
                                  </div>
                                ))}
                              </>
                            ),
                          }
                        : {})}
                    />
                  )
                }}
              />
            </div>
            {stalledDraft && (
              <div
                className="aw-stalled-overlay"
                role="dialog"
                aria-modal="true"
                aria-label={`草稿 ${stalledDraft.index} 待继续`}
                onKeyDownCapture={(event) => {
                  // Swallow dismissal at capture: Escape must never read as
                  // discarding the draft, nor leak to outer close handlers.
                  if (event.key !== 'Escape') return
                  event.preventDefault()
                  event.stopPropagation()
                }}
              >
                <div className="aw-stalled-focus">
                  <p>
                    草稿 {stalledDraft.index} 待继续（已完成 {countCompleteSections(stalledDraft)}/
                    {workshopSectionsFor(extractEditable(stalledDraft)).length} section）
                  </p>
                  <div className="aw-stalled-actions">
                    <button
                      className="aw-btn aw-btn-primary"
                      onClick={handleResume}
                      autoFocus
                    >
                      继续生成
                    </button>
                    <button className="aw-btn" onClick={handleDiscard}>
                      放弃此稿
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

        </div>
      )}

      {auditSurface}
    </div>
  )
}
