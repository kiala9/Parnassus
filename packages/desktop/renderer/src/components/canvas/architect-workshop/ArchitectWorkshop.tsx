import { useCallback, useEffect, useMemo, useRef, useState, useReducer } from 'react'
import { createPortal } from 'react-dom'
import type {
  BookBibleDraftEditableContent,
  BookBibleDraftWithDiff,
  WorkingSidecar,
} from '../../../../../shared/ipc-contract'
import {
  useBookBibleDrafts,
} from '../../../hooks/use-bookbible-drafts'
import { useWorkshopAuditTab } from '../../../hooks/useWorkshopAuditTab'
import {
  IconCheck,
  IconEye,
  IconRetry,
  IconSparkle,
  IconX,
} from '../../icons'

import { DraftStrip } from './DraftStrip'
import { SectionDeck, type SectionDeckMeta } from './SectionDeck'

import { SectionPanel } from './SectionPanel'
import { AuditPanel } from './AuditPanel'
import { AuditPreviewIsland } from './AuditPreviewIsland'
import { WorkshopFooter } from './WorkshopFooter'
import { WorkshopProgress } from './WorkshopProgress'
import { workshopReducer, initialState } from './workshop-reducer'
import { DraftEditProvider, useDraftEdit } from './DraftEditContext'
import { MarkerRevisionProvider, useMarkerRevision } from './MarkerRevisionContext'
import {
  hasDirtyFields as computeHasDirtyFields,
  type DraftEditState,
  type EditableField,
} from './draft-edit-reducer'
import { isLocked as computeMarkerLocked } from './marker-revision-reducer'
import { useDraftAutoSave } from '../../../hooks/use-draft-autosave'
import {
  checkHarness,
  computeDiffStats,
  type FieldDiffStats,
  type HarnessResult,
} from '../../../../../shared/bookbible-diff'

export interface ArchitectWorkshopProps {
  onClose?: () => void
  bookId: string
  bookTitle: string
}

const EDITABLE_FIELDS: readonly EditableField[] = [
  'storyFrame',
  'volumeMap',
  'roles',
  'bookRules',
  'pendingHooks',
]

const SECTION_LABELS: Readonly<Record<EditableField, string>> = {
  storyFrame: '世界设定',
  volumeMap: '卷纲',
  roles: '角色',
  bookRules: '规则',
  pendingHooks: '初始伏笔',
}

function extractEditable(draft: BookBibleDraftWithDiff): BookBibleDraftEditableContent {
  const { storyFrame, volumeMap, roles, bookRules, pendingHooks } = draft.architectOutput
  return { storyFrame, volumeMap, roles, bookRules, pendingHooks }
}

interface DraftSyncSnapshot {
  draftIndex: number
  activeRevision: number
  revisionCount: number
  contentFingerprint: string
}

function editableFingerprint(content: BookBibleDraftEditableContent): string {
  return EDITABLE_FIELDS.map((field) => `${field}:${content[field]}`).join('\u001f')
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

function ArchitectWorkshopBody({ bookId, bookTitle, onClose }: ArchitectWorkshopProps) {
  const { drafts, finalIndex, loading, openDraft, refresh, requestRevisionReaudit } =
    useBookBibleDrafts(bookId)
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
      void window.muses?.pipeline.stopBookBibleRevisionStream({ bookId, sessionId })
        .catch((error: unknown) => {
          console.warn('discard detached BookBible revision session failed:', error)
        })
    }
    revisionSessionIdsRef.current = currentIds
  }, [bookId, markerState])

  useEffect(() => () => {
    for (const sessionId of revisionSessionIdsRef.current) {
      void window.muses?.pipeline.stopBookBibleRevisionStream({ bookId, sessionId })
        .catch((error: unknown) => {
          console.warn('discard unmounted BookBible revision session failed:', error)
        })
    }
    revisionSessionIdsRef.current.clear()
  }, [bookId])

  const [activeSection, setActiveSection] = useState<EditableField>('storyFrame')

  const [sectionProgress, setSectionProgress] = useState<
    Record<string, 'empty' | 'partial' | 'complete'> | null
  >(null)
  const [sidecarPending, setSidecarPending] = useState<SidecarPrompt | null>(null)
  const draftSyncSnapshotRef = useRef<DraftSyncSnapshot | null>(null)

  useEffect(() => {
    if (loading) return
    if (state.mode !== 'idle') return
    const newestIndex = drafts.length > 0 ? drafts[drafts.length - 1]!.index : null
    dispatch({ type: 'DRAFTS_LOADED', finalIndex, newestIndex })
  }, [loading, drafts, finalIndex, state.mode])

  useEffect(() => {
    if (state.mode !== 'bootstrapping') return
    let cancelled = false
    window.muses?.pipeline.streamArchitectCycle(bookId)
      .then((r) => {
        if (!cancelled && r && r.draftIndex !== -1) {
          dispatch({ type: 'BOOTSTRAP_OK', draftIndex: r.draftIndex })
          void verifyAndOpenAudit(r.draftIndex)
        }
      })
      .catch((e) => {
        if (!cancelled) {
          const msg = e instanceof Error ? e.message : String(e)
          if (!msg.toLowerCase().includes('aborted') && !msg.startsWith('PipelineAbortError:')) {
            dispatch({ type: 'BOOTSTRAP_FAIL', error: msg })
          } else {
            dispatch({ type: 'BOOTSTRAP_FAIL', error: '' })
          }
        }
      })
    return () => { cancelled = true }
  }, [state.mode, bookId, verifyAndOpenAudit])

  const activeIndex = 'activeIndex' in state ? state.activeIndex : null
  const activeSummary = useMemo(
    () => drafts.find((d) => d.index === activeIndex),
    [drafts, activeIndex],
  )
  const activeStatus = activeSummary?.status
  const activeScore = activeSummary?.auditTotalScore

  useEffect(() => {
    if (activeIndex === null) { setActiveDraft(null); return }
    let cancelled = false
    void openDraft(activeIndex).then((d) => { if (!cancelled) setActiveDraft(d) })
    return () => { cancelled = true }
  }, [activeIndex, activeStatus, activeScore, openDraft])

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

  const handleRestoreSidecar = useCallback(() => {
    if (!sidecarPending) return
    editDispatch({
      type: 'SIDECAR_RESTORED',
      sidecar: sidecarPending.sidecar,
      original: sidecarPending.original,
      draftIndex: sidecarPending.draftIndex,
    })
    setSidecarPending(null)
  }, [sidecarPending, editDispatch])

  const handleDiscardSidecar = useCallback(async () => {
    if (!sidecarPending || !activeDraft) return
    const { draftIndex } = sidecarPending
    await window.muses?.pipeline.discardWorkingSidecar(bookId, draftIndex)
    setSidecarPending(null)
    editDispatch({
      type: 'INIT',
      draftIndex,
      activeRevision: activeDraft.activeRevision ?? 1,
      original: extractEditable(activeDraft),
    })
    void refresh()
  }, [sidecarPending, activeDraft, bookId, editDispatch, refresh])

  // Sync marker context to active draft / revision. Pulls markerResult from
  // the active revision and merges with persisted issue states; clears when
  // no markers available.
  useEffect(() => {
    if (!activeDraft) {
      if (markerState.mode !== 'idle') markerDispatch({ type: 'CLEAR' })
      return
    }
    const activeRev = activeDraft.activeRevision ?? 1
    const revision = activeDraft.revisions?.find((r) => r.version === activeRev)
    const markerResult = revision?.markerResult
    if (!markerResult || markerResult.markerStatus === 'failed') {
      if (markerState.mode !== 'idle') markerDispatch({ type: 'CLEAR' })
      return
    }
    const persistedStates =
      activeDraft.revisionStates?.[activeRev]?.markerIssueStates ?? {}
    const merged: Record<string, 'open' | 'accepted' | 'dismissed'> = {}
    for (const issue of markerResult.issues) {
      merged[issue.id] = persistedStates[issue.id] ?? 'open'
    }
    // Skip dispatch if context already reflects this revision's markers
    // (prevents re-render storms when activeDraft re-fetches).
    if (
      markerState.mode === 'loaded' &&
      markerState.draftIndex === activeDraft.index &&
      markerState.revision === activeRev &&
      markerState.markerResult.runId === markerResult.runId
    ) {
      return
    }
    markerDispatch({
      type: 'MARKERS_LOADED',
      draftIndex: activeDraft.index,
      revision: activeRev,
      markerResult,
      issueStates: merged,
    })
  }, [activeDraft, markerState, markerDispatch])

  const markerScrollRequestNonce = markerState.mode === 'loaded'
    ? markerState.scrollRequest?.nonce ?? null
    : null
  const markerScrollRequestIssueId = markerState.mode === 'loaded'
    ? markerState.scrollRequest?.issueId ?? null
    : null
  const markerScrollTargetSection = markerState.mode === 'loaded' && markerScrollRequestIssueId
    ? markerState.markerResult.issues.find(
        (issue) => issue.id === markerScrollRequestIssueId,
      )?.section ?? null
    : null

  useEffect(() => {
    if (markerScrollRequestNonce === null || markerScrollTargetSection === null) return
    setActiveSection((current) => (
      current === markerScrollTargetSection ? current : markerScrollTargetSection
    ))
  }, [markerScrollRequestNonce, markerScrollRequestIssueId, markerScrollTargetSection])

  useEffect(() => {
    const offEnded = window.muses?.events.onRunEnded((e) => {
      if (
        e.kind === 'bookbible-bootstrap' ||
        e.kind === 'bookbible-retry' ||
        e.kind === 'bookbible-reaudit'
      ) {
        dispatch({ type: 'BACKEND_RUN_ENDED' })
      }
    })
    const offCreated = window.muses?.events.onBookBibleDraftCreated((p) => {
      if (p.bookId !== bookId) return
      if (state.mode === 'running' || state.mode === 'bootstrapping') {
        dispatch({ type: 'SELECT_DRAFT', index: p.index })
      }
    })
    const offSection = window.muses?.events.onBookBibleSectionCompleted((p) => {
      if (p.bookId !== bookId) return
      setSectionProgress((prev) => ({
        ...(prev ?? {}),
        [p.field]: 'complete',
      }))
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
    return () => { offEnded?.(); offCreated?.(); offSection?.(); offOperation?.(); offDone?.() }
  }, [bookId, state.mode, markerDispatch])

  const handleRetry = async () => {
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

  const handleToggleEdit = useCallback((field: EditableField) => {
    if (editState.mode === 'working') {
      editDispatch({ type: 'TOGGLE_FIELD', field })
    } else if (editState.mode === 'viewing' && activeDraft) {
      editDispatch({
        type: 'START_EDIT',
        field,
        original: extractEditable(activeDraft),
      })
    }
  }, [editState.mode, activeDraft, editDispatch])

  const handleAcceptRevision = useCallback((field: EditableField, mergedContent: string) => {
    editDispatch({ type: 'APPLY_AI_REVISION', field, value: mergedContent })
  }, [editDispatch])

  const handleCancelEdit = () => {
    editDispatch({ type: 'CANCEL_EDIT' })
  }

  const commitManualEdit = async (
    label: string,
    kind: 'commit' | 'fork',
  ) => {
    if (editState.mode !== 'working' || !activeDraft) return
    const payload: BookBibleDraftEditableContent = { ...editState.editDraft }
    editDispatch(
      kind === 'fork'
        ? { type: 'START_FORK', label }
        : { type: 'START_COMMIT', label },
    )
    try {
      const r = await window.muses?.pipeline.saveManualBookBibleEdit({
        bookId,
        fromDraftIndex: activeDraft.index,
        edited: payload,
        label,
      })
      editDispatch({
        type: 'SAVE_OK',
        newActiveRevision: r?.revision ?? 1,
        newOriginal: payload,
      })
      if (r) {
        dispatch({ type: 'RUN_OK', newActiveIndex: r.draftIndex })
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      editDispatch({ type: 'SAVE_FAIL', error: msg })
      dispatch({ type: 'RUN_FAIL', error: msg })
    }
  }

  const handleSaveEdit = async () => {
    if (editState.mode !== 'working' || !activeDraft) return
    await commitManualEdit('修改版', 'commit')
  }

  const handleForkEdit = async () => {
    if (editState.mode !== 'working' || !activeDraft) return
    const label = window.prompt('版本名称', '修改版')
    if (label === null) return
    const trimmed = label.trim()
    if (trimmed.length === 0) return
    await commitManualEdit(trimmed, 'fork')
  }

  const handleRequestReaudit = async () => {
    if (activeIndex === null || !activeDraft) return
    const revision = resolveUiActiveRevision(editState, activeDraft)
    dispatch({ type: 'START_RUN', submode: 'reaudit', label: '双 reviewer 审核中（主分 fresh + 修订针对性 ~30-60s）' })
    try {
      if (activeDraft.parentIndex !== undefined) {
        await requestRevisionReaudit(activeIndex)
      } else {
        await window.muses?.pipeline.reauditDraft(bookId, activeIndex, revision)
      }
      if (!mountedRef.current) return
      dispatch({ type: 'RUN_OK' })
      openTab('架构评审')
    } catch (e) {
      if (!mountedRef.current) return
      const msg = e instanceof Error ? e.message : String(e)
      dispatch({ type: 'RUN_FAIL', error: msg })
    }
  }

  const handleReauditDraft = async () => {
    if (activeIndex === null || !activeDraft) return
    const revision = resolveUiActiveRevision(editState, activeDraft)
    dispatch({ type: 'START_RUN', submode: 'reaudit', label: 'Reviewer 审核中（约 30-60s）' })
    try {
      await window.muses?.pipeline.reauditDraft(bookId, activeIndex, revision)
      if (!mountedRef.current) return
      dispatch({ type: 'RUN_OK' })
      openTab('架构评审')
    } catch (e) {
      if (!mountedRef.current) return
      const msg = e instanceof Error ? e.message : String(e)
      if (msg.toLowerCase().includes('aborted') || msg.startsWith('PipelineAbortError:')) {
        dispatch({ type: 'RUN_CANCELLED' })
      } else {
        dispatch({ type: 'RUN_FAIL', error: msg })
      }
    }
  }

  const handleSetFinal = async () => {
    if (activeIndex === null) return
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
      await window.muses?.pipeline.setBookBibleFinal(bookId, activeIndex, revision)
      dispatch({ type: 'RUN_OK' })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      dispatch({ type: 'RUN_FAIL', error: msg })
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

  const isSaving = editState.mode === 'saving'
  const isRunning =
    state.mode === 'running' ||
    state.mode === 'bootstrapping' ||
    state.mode === 'resuming' ||
    isSaving
  const isReauditing = state.mode === 'running' && state.submode === 'reaudit'
  const isEditing = editState.mode === 'working'
  const errorMsg = (state.mode === 'viewing' ? state.error : null)
    ?? (state.mode === 'idle-error' ? state.error : null)
  const runningLabel = state.mode === 'running'
    ? state.label
    : isSaving
      ? '保存'
      : null

  const hasDirtyFields = computeHasDirtyFields(editState)
  const markerLocked = computeMarkerLocked(markerState)
  const hasWorkingSidecar = activeSummary?.hasWorkingDraft ?? false
  const sectionMeta = useMemo<Readonly<Record<EditableField, SectionDeckMeta>>>(() => {
    const issues = markerState.mode === 'loaded'
      ? markerState.markerResult.issues
      : []
    const issueStates = markerState.mode === 'loaded'
      ? markerState.issueStates
      : {}
    const makeMeta = (field: EditableField): SectionDeckMeta => {
      const sectionStatus = sectionProgress?.[field]
      return {
        label: SECTION_LABELS[field],
        issueCount: issues.filter(
          (issue) => issue.section === field &&
            (issueStates[issue.id] ?? 'open') === 'open',
        ).length,
        ...(sectionStatus ? { sectionStatus } : {}),
      }
    }
    return {
      storyFrame: makeMeta('storyFrame'),
      volumeMap: makeMeta('volumeMap'),
      roles: makeMeta('roles'),
      bookRules: makeMeta('bookRules'),
      pendingHooks: makeMeta('pendingHooks'),
    }
  }, [markerState, sectionProgress])

  // Compute a sidecar-vs-baseRevision diff + harness result. Used in two
  // places: WorkshopFooter gates 申请重审 by passed/!passed; AuditPanel
  // surfaces the per-field stats as an "编辑进度" card so the user can see
  // how close they are to the threshold while editing.
  const workingDiffStats: ReadonlyArray<FieldDiffStats> | null = useMemo(() => {
    if (editState.mode !== 'working' && editState.mode !== 'saving') return null
    return computeDiffStats(editState.original, editState.editDraft)
  }, [editState])
  const workingHarnessResult: HarnessResult | null = useMemo(() => {
    if (!workingDiffStats) return null
    return checkHarness(workingDiffStats)
  }, [workingDiffStats])

  useDraftAutoSave(bookId, editState, {
    paused: markerLocked || isSaving || isRunning,
  })

  const stalledDraft = activeDraft?.status === 'generating' && activeDraft.stalled && state.mode === 'viewing'
    ? activeDraft
    : null

  const countCompleteSections = (draft: BookBibleDraftWithDiff) => {
    if (!draft.sectionProgress) return 0
    return Object.values(draft.sectionProgress).filter((s) => s === 'complete').length
  }

  const footerMode: 'editing' | 'viewing' | 'running' =
    isEditing ? 'editing' : isRunning ? 'running' : 'viewing'

  const uiActiveRevision = resolveUiActiveRevision(editState, activeDraft)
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
  const viewerCharacterCount = viewedEditable === null
    ? 0
    : EDITABLE_FIELDS.reduce((total, field) => total + viewedEditable[field].length, 0)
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
  const auditPanel = activeDraft ? (
    <AuditPanel
      draft={activeDraft}
      activeRevision={uiActiveRevision}
      running={isRunning}
      runningLabel={runningLabel}
      bookId={bookId}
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

  return (
    <div className="aw-workshop">
      <header className="aw-header">
        <span className="aw-icon" aria-hidden><IconSparkle size={16} /></span>
        <span className="aw-title">设定稿工作室 · 《{bookTitle}》</span>
        {drafts.length > 0 && (
          <div className="aw-retry-hints">
            <span className="aw-retry-hint aw-retry-hint-count">
              已起草 <span className="aw-retry-hint-num">{drafts.length}</span> 次
            </span>
            <span className={`aw-retry-hint ${drafts.length > 2 ? 'aw-retry-hint-warn' : ''}`}>
              推荐 ≤ 2
            </span>
          </div>
        )}
        {activeDraft && (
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
        )}
      </header>

      {drafts.length > 0 && (
        <div className="aw-drafts-restore-anchor">
          <DraftStrip
          drafts={drafts}
          activeIndex={activeIndex}
          finalIndex={finalIndex}
          onSelect={(index) => {
            if (isEditing) editDispatch({ type: 'CANCEL_EDIT' })
            dispatch({ type: 'SELECT_DRAFT', index })
          }}
          activeDraft={activeDraft}
          {...(draftStripActiveRevision === undefined
            ? {}
            : { activeRevision: draftStripActiveRevision })}
          finalRevisionForActive={activeDraft?.finalRevision}
          hasWorkingDraftForActive={activeSummary?.hasWorkingDraft ?? false}
          onSwitchRevision={(version) => {
            if (!activeDraft) return
            const target = activeDraft.revisions?.find((r) => r.version === version)
            if (!target) return
            editDispatch({
              type: 'SWITCH_REVISION',
              activeRevision: version,
              original: target.content,
            })
          }}
          onCommitFork={(label) => {
            void commitManualEdit(label, 'fork')
          }}
          canFork={editState.mode === 'working' && hasDirtyFields}
          actionsDisabled={isRunning}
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

      {(state.mode === 'bootstrapping' || state.mode === 'resuming' || (state.mode === 'running' && (state.submode === 'retry' || state.submode === 'reaudit'))) && (
        <WorkshopProgress
          fallbackLabel={
            state.mode === 'running' ? state.label
            : state.mode === 'resuming' ? 'Architect 续写中（约 30-60s）'
            : 'Architect 起草中（约 30-60s）'
          }
          sectionProgress={sectionProgress ?? undefined}
        />
      )}

      {state.mode === 'running' && state.submode !== 'retry' && state.submode !== 'reaudit' && (
        <div className="aw-status">
          <span className="aw-spinner" aria-hidden />
          {runningLabel ?? '处理中...'}
        </div>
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
          <button className="aw-error-dismiss" onClick={() => dispatch({ type: 'CLEAR_ERROR' })} aria-label="关闭错误提示">
            <IconX size={12} />
          </button>
        </div>
      )}

      {stalledDraft && (
        <div className="aw-stalled-card">
          <p>草稿 {stalledDraft.index} 生成中断（{countCompleteSections(stalledDraft)}/5 section）</p>
          <div className="aw-stalled-actions">
            <button className="aw-btn aw-btn-primary" onClick={handleResume}>
              继续生成
            </button>
            <button className="aw-btn" onClick={handleDiscard}>
              放弃此稿
            </button>
          </div>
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
                }}
                activeSection={activeSection}
                onSectionChange={setActiveSection}
                sectionMeta={sectionMeta}
                renderSection={(field) => {
                  const fieldIssues = markerState.mode === 'loaded'
                    ? markerState.markerResult.issues.filter((i) => i.section === field)
                    : []
                  const issueStates = markerState.mode === 'loaded'
                    ? markerState.issueStates
                    : {}
                  const viewedValue = viewedEditable?.[field] ?? activeDraft.architectOutput[field]
                  return (
                    <SectionPanel
                      key={field}
                      field={field}
                      value={viewedValue}
                      isActive={field === activeSection}
                      sectionStatus={activeDraft.status === 'generating' ? activeDraft.sectionProgress?.[field] : undefined}
                      isEditing={editState.mode === 'working' && editState.editingFields.includes(field)}
                      editValue={editState.mode === 'working' ? editState.editDraft[field] : null}
                      onEditChange={(f, v) => {
                        if (editState.mode === 'working') {
                          editDispatch({ type: 'UPDATE_FIELD', field: f, value: v })
                        }
                      }}
                      onToggleEdit={handleToggleEdit}
                      collapsible={false}
                      disabled={isRunning}
                      markerIssues={fieldIssues}
                      markerIssueStates={issueStates}
                      bookId={bookId}
                      onAcceptRevision={handleAcceptRevision}
                    />
                  )
                }}
              />
            </div>
          </div>

        </div>
      )}

      {auditSurface}

      {drafts.length > 0 && (
        <WorkshopFooter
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
          onForkEdit={handleForkEdit}
          onRequestReaudit={handleRequestReaudit}
          onSetFinal={handleSetFinal}
          hasDirtyFields={hasDirtyFields}
          isSaving={isSaving}
          hasWorkingSidecar={hasWorkingSidecar}
          {...(workingHarnessResult ? { workingHarnessResult } : {})}
        />
      )}
    </div>
  )
}
