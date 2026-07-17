import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  parseHookDocument,
  repairHookDocument,
  serializeHookDocument,
  stableContentHash,
  type BookBibleSectionFormatReport,
  type FormatDiagnostic,
  type HookDocumentField,
  type HookDocumentStatus,
  type HookDocumentV1,
  type HookPayoffTiming,
} from '@muses/writing-formats'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import {
  IconArrowDown,
  IconArrowUp,
  IconChevronRight,
  IconPlus,
  IconTrash,
} from '../../icons'
import {
  diagnosticMessages,
  hydratePartialHooks,
  isSectionFormatBlocked,
  sectionOriginalSource,
  sectionPartialDocument,
  type StructuredLocalEditorState,
} from './format-report-ui'
import { centerElementLocally } from './local-scroll'
import {
  resolveSemanticIssueLocation,
  semanticTargetSelector,
} from './semantic-marker-target'
import {
  useOptionalCommentOverlay,
  type FloatingCommentSection,
} from './CommentOverlayContext'
import {
  RewriteCoverView,
  useWorkshopRewriteTrace,
} from './SectionAnnotationEditor'
import type { SectionRewriteTarget } from './useSectionRewrite'
import { applySectionRevisionChanges } from './section-revision-projection'

const HOOK_STATUSES: readonly HookDocumentStatus[] = [
  'planted',
  'progressing',
  'pressured',
  'near_payoff',
  'resolved',
  'deferred',
]

const PAYOFF_TIMINGS: readonly HookPayoffTiming[] = [
  'immediate',
  'near-term',
  'mid-arc',
  'slow-burn',
  'endgame',
]

const HOOK_MARK_CLASSES = [
  'aw-hook-mark',
  'aw-hook-mark-block',
  'aw-hook-mark-warn',
  'aw-hook-mark-info',
  'is-issue-selected',
  'is-semantic-target',
] as const

const SEVERITY_RANK: Record<MarkerIssue['severity'], number> = {
  block: 3,
  warn: 2,
  info: 1,
}

function clearHookMarkClasses(element: HTMLElement): void {
  element.classList.remove(...HOOK_MARK_CLASSES)
  delete element.dataset.commentIssueIds
}

function requestCommentFrame(callback: FrameRequestCallback): number {
  if (typeof window.requestAnimationFrame === 'function') {
    return window.requestAnimationFrame(callback)
  }
  return window.setTimeout(() => callback(performance.now()), 0)
}

function cancelCommentFrame(id: number | null): void {
  if (id === null) return
  if (typeof window.cancelAnimationFrame === 'function') {
    window.cancelAnimationFrame(id)
  } else {
    window.clearTimeout(id)
  }
}

interface HookWorkshopEditorProps {
  raw: string
  onContentChange: (next: string) => void
  disabled: boolean
  /** Optional content-aligned format gate section report from main. */
  formatSection?: BookBibleSectionFormatReport<readonly HookDocumentV1[]>
  /**
   * Local mutation/validity even when serialization fails (no malformed raw write).
   * Parent uses this to invalidate audit-only repair targets.
   */
  onLocalEditorStateChange?: (state: StructuredLocalEditorState) => void
  /** Marker scroll/locate requests — resolved via semanticTarget only. */
  scrollRequest?: { issueId: string; nonce: number } | null
  markerIssues?: readonly MarkerIssue[]
  commentPresentation?: 'inline' | 'floating'
  floatingSection?: FloatingCommentSection
  renderIssueCard?: (issue: MarkerIssue) => ReactNode
  selectedIssueId?: string | null
  /** Authoritative owner for an active rewrite; never participates in marks/hover anchors. */
  rewriteIssue?: MarkerIssue
  /** Active semantic rewrite — projects a strictly parsed candidate into the field host. */
  rewriteTarget?: SectionRewriteTarget
}

type HookSemanticTarget = Extract<
  NonNullable<MarkerIssue['semanticTarget']>,
  { section: 'pending_hooks' }
>

function hookSemanticValue(
  hooks: readonly HookDocumentV1[],
  target: HookSemanticTarget,
): string | null {
  const hook = hooks.find((candidate) => candidate.id === target.recordId)
  if (!hook) return null
  const value = hook[target.field]
  if (target.field === 'coreHook' && typeof value === 'boolean') {
    return value ? 'CORE' : 'NON-CORE'
  }
  return (
    typeof value === 'string'
    || typeof value === 'number'
    || typeof value === 'boolean'
  ) ? String(value) : null
}

function semanticTargetMatchesHookField(
  target: HookSemanticTarget,
  hookId: string,
  field: HookDocumentField,
): boolean {
  return target.recordId === hookId && target.field === field
}

function HookFieldRewriteHost({
  rewriteTarget,
  originalText,
  candidateText,
  interactive,
}: {
  rewriteTarget: SectionRewriteTarget
  originalText: string
  candidateText: string
  interactive: boolean
}): JSX.Element {
  const localized = useMemo<SectionRewriteTarget>(() => ({
    ...rewriteTarget,
    slot: {
      ...rewriteTarget.slot,
      originalText,
      candidate: candidateText,
    },
  }), [rewriteTarget, originalText, candidateText])
  const trace = useWorkshopRewriteTrace(localized)
  if (!trace) {
    return <>{localized.slot.view === 'old' ? originalText : candidateText}</>
  }
  return (
    <RewriteCoverView
      target={localized}
      trace={trace}
      interactive={interactive}
    />
  )
}

type HookRewritePaint = {
  semanticTarget: HookSemanticTarget
  originalText: string
  candidateText: string
  rewriteTarget: SectionRewriteTarget
}

function paintHookValue(
  paint: HookRewritePaint | null | undefined,
  matches: boolean,
  text: string,
  interactive = true,
): ReactNode {
  if (!paint || !matches) return text
  return (
    <HookFieldRewriteHost
      rewriteTarget={paint.rewriteTarget}
      originalText={paint.originalText}
      candidateText={paint.candidateText}
      interactive={interactive}
    />
  )
}

interface ParsedEditorHooks {
  hooks: HookDocumentV1[]
  diagnostics: FormatDiagnostic[]
  originalSource: string | null
  incomplete: boolean
  canProject: boolean
}

function trySerializeHooks(hooks: readonly HookDocumentV1[]): string | null {
  try {
    return serializeHookDocument(hooks)
  } catch {
    return null
  }
}

export function allocateNextHookId(hooks: readonly Pick<HookDocumentV1, 'id'>[]): string {
  const max = hooks.reduce((highest, hook) => {
    const match = /^H(\d+)$/u.exec(hook.id)
    if (!match) return highest
    const value = Number.parseInt(match[1]!, 10)
    return Number.isSafeInteger(value) ? Math.max(highest, value) : highest
  }, 0)
  return `H${String(max + 1).padStart(3, '0')}`
}

function parseEditorHooks(
  raw: string,
  formatSection?: BookBibleSectionFormatReport<readonly HookDocumentV1[]>,
): ParsedEditorHooks {
  const repaired = repairHookDocument(raw)
  const sectionBlocked = isSectionFormatBlocked(formatSection)
  const gateDiagnostics = formatSection?.diagnostics ?? []
  const gateSource = sectionOriginalSource(formatSection)

  // Live raw wins once it projects; gate report is fallback + diagnostics/source.
  if ((repaired.status === 'valid' || repaired.status === 'repaired') && repaired.document) {
    return {
      hooks: repaired.document.map((hook) => ({ ...hook })),
      diagnostics: sectionBlocked ? [...gateDiagnostics] : [],
      originalSource: sectionBlocked ? (gateSource ?? raw) : null,
      incomplete: sectionBlocked,
      canProject: true,
    }
  }

  const localHydrated = hydratePartialHooks(
    sectionPartialDocument(repaired),
    allocateNextHookId,
  )
  if (localHydrated.length > 0) {
    return {
      hooks: localHydrated,
      diagnostics: [
        ...gateDiagnostics,
        ...repaired.diagnostics,
      ],
      originalSource: gateSource ?? sectionOriginalSource(repaired) ?? raw,
      incomplete: true,
      canProject: true,
    }
  }

  if (sectionBlocked && formatSection) {
    if (formatSection.document && formatSection.document.length > 0) {
      return {
        hooks: formatSection.document.map((hook) => ({ ...hook })),
        diagnostics: [...gateDiagnostics],
        originalSource: gateSource ?? raw,
        incomplete: true,
        canProject: true,
      }
    }
    const reportHydrated = hydratePartialHooks(
      sectionPartialDocument(formatSection),
      allocateNextHookId,
    )
    if (reportHydrated.length > 0) {
      return {
        hooks: reportHydrated,
        diagnostics: [...gateDiagnostics],
        originalSource: gateSource ?? raw,
        incomplete: true,
        canProject: true,
      }
    }
    return {
      hooks: [],
      diagnostics: gateDiagnostics.length > 0
        ? [...gateDiagnostics]
        : [{ code: 'hooks.unparseable', message: '伏笔格式无法解析' }],
      originalSource: gateSource ?? raw,
      incomplete: true,
      canProject: false,
    }
  }

  return {
    hooks: [],
    diagnostics: repaired.diagnostics.length > 0
      ? [...repaired.diagnostics]
      : [{ code: 'hooks.unparseable', message: '伏笔格式无法解析' }],
    originalSource: sectionOriginalSource(repaired) ?? raw,
    incomplete: true,
    canProject: false,
  }
}

interface NewHookDraft {
  description: string
  type: string
  expectedPayoff: string
}

function newHook(id: string, draft: NewHookDraft): HookDocumentV1 {
  return {
    id,
    description: draft.description,
    type: draft.type,
    status: 'planted',
    startChapter: 0,
    lastAdvancedChapter: 0,
    expectedPayoff: draft.expectedPayoff,
    payoffTiming: 'mid-arc',
    coreHook: false,
    notes: '',
  }
}

function FormatDiagnostics({ items }: { items: readonly string[] }) {
  if (items.length === 0) return null
  return (
    <ul className="aw-format-diagnostics" aria-label="格式诊断">
      {items.map((message) => (
        <li key={message}>{message}</li>
      ))}
    </ul>
  )
}

function OriginalSourcePanel({ source }: { source: string }) {
  if (!source.trim()) return null
  return (
    <details className="aw-format-source-ref">
      <summary>原始伏笔源文本（只读参考）</summary>
      <pre className="aw-format-source-pre">{source}</pre>
    </details>
  )
}

export function HookWorkshopEditor({
  raw,
  onContentChange,
  disabled,
  formatSection,
  onLocalEditorStateChange,
  scrollRequest = null,
  markerIssues = [],
  commentPresentation = 'inline',
  floatingSection,
  renderIssueCard,
  selectedIssueId,
  rewriteIssue,
  rewriteTarget,
}: HookWorkshopEditorProps) {
  const initial = parseEditorHooks(raw, formatSection)
  const [hooks, setHooks] = useState<HookDocumentV1[]>(initial.hooks)
  const [diagnostics, setDiagnostics] = useState<FormatDiagnostic[]>(initial.diagnostics)
  const [originalSource, setOriginalSource] = useState<string | null>(initial.originalSource)
  const [incomplete, setIncomplete] = useState(initial.incomplete)
  const [canProject, setCanProject] = useState(initial.canProject)
  const [rebuildMode, setRebuildMode] = useState(!initial.canProject && initial.incomplete)
  const [expandedId, setExpandedId] = useState<string | null>(initial.hooks[0]?.id ?? null)
  const [newHookDraft, setNewHookDraft] = useState<NewHookDraft | null>(null)
  const observedRawRef = useRef(raw)
  const observedReportRef = useRef(formatSection)
  const rootRef = useRef<HTMLDivElement>(null)
  const handledScrollNonce = useRef<number | null>(null)
  const commentOverlay = useOptionalCommentOverlay()
  const floatingEnabled =
    commentPresentation === 'floating'
    && floatingSection !== undefined
    && commentOverlay !== null
    && typeof renderIssueCard === 'function'
  const issuesRef = useRef(markerIssues)
  const renderIssueCardRef = useRef(renderIssueCard)
  const rawRef = useRef(raw)
  const hoveredIssueIdsRef = useRef<string[]>([])
  const pointerPointRef = useRef<{ x: number; y: number } | null>(null)
  const pointerFrameRef = useRef<number | null>(null)
  issuesRef.current = markerIssues
  renderIssueCardRef.current = renderIssueCard
  rawRef.current = raw
  const localStateRef = useRef<StructuredLocalEditorState>({
    unpersisted: false,
    serializable: trySerializeHooks(initial.hooks) !== null,
  })
  const newHookDraftRef = useRef<NewHookDraft | null>(null)
  newHookDraftRef.current = newHookDraft

  const emitLocalState = (next: StructuredLocalEditorState): void => {
    const prev = localStateRef.current
    if (prev.unpersisted === next.unpersisted && prev.serializable === next.serializable) {
      return
    }
    localStateRef.current = next
    onLocalEditorStateChange?.(next)
  }

  const localStateFor = (
    nextHooks: readonly HookDocumentV1[],
    draft: NewHookDraft | null,
  ): StructuredLocalEditorState => {
    const serializable = trySerializeHooks(nextHooks) !== null
    return {
      unpersisted: draft !== null || !serializable,
      serializable,
    }
  }

  useEffect(() => {
    if (observedRawRef.current === raw) {
      // Same content: refresh gate chrome only; keep in-progress local form.
      if (observedReportRef.current !== formatSection) {
        observedReportRef.current = formatSection
        if (isSectionFormatBlocked(formatSection)) {
          setDiagnostics([...(formatSection?.diagnostics ?? [])])
          const source = sectionOriginalSource(formatSection)
          if (source) setOriginalSource(source)
          setIncomplete(true)
        } else if (formatSection) {
          // Explicit valid/repaired report — drop blocked chrome.
          setDiagnostics([])
          setOriginalSource(null)
          setIncomplete(false)
        } else {
          // Report disappeared while raw unchanged (sibling section edited).
          // Reparse local raw so invalid/incomplete chrome survives.
          const parsed = parseEditorHooks(raw, undefined)
          setDiagnostics(parsed.diagnostics)
          setOriginalSource(parsed.originalSource)
          setIncomplete(parsed.incomplete)
          setCanProject(parsed.canProject)
        }
      }
      return
    }
    observedRawRef.current = raw
    observedReportRef.current = formatSection
    const parsed = parseEditorHooks(raw, formatSection)
    setHooks(parsed.hooks)
    setDiagnostics(parsed.diagnostics)
    setOriginalSource(parsed.originalSource)
    setIncomplete(parsed.incomplete)
    setCanProject(parsed.canProject)
    setRebuildMode(!parsed.canProject && parsed.incomplete)
    setNewHookDraft(null)
    newHookDraftRef.current = null
    setExpandedId((current) => (
      current && parsed.hooks.some((hook) => hook.id === current)
        ? current
        : parsed.hooks[0]?.id ?? null
    ))
    emitLocalState(localStateFor(parsed.hooks, null))
  }, [raw, formatSection])

  /**
   * Persist only when serializer-valid.
   * `closeDraft` applies only after success — emit then sees the create form closed.
   * A successful edit must not clear unpersisted while newHookDraft remains open.
   */
  const flushHooks = (
    next: HookDocumentV1[],
    options?: { readonly closeDraft?: boolean },
  ): boolean => {
    setHooks(next)
    const serialized = trySerializeHooks(next)
    if (serialized === null) {
      setIncomplete(true)
      emitLocalState(localStateFor(next, newHookDraftRef.current))
      return false
    }
    setIncomplete(false)
    setDiagnostics([])
    const draft = options?.closeDraft ? null : newHookDraftRef.current
    if (options?.closeDraft) {
      setNewHookDraft(null)
      newHookDraftRef.current = null
    }
    // Stamp before parent callback so the raw-sync effect treats this as self-originated
    // and does not clear an in-progress newHookDraft (mirror VolumeWorkshopEditor).
    observedRawRef.current = serialized
    emitLocalState(localStateFor(next, draft))
    onContentChange(serialized)
    return true
  }

  const updateHook = <Field extends keyof HookDocumentV1>(
    index: number,
    field: Field,
    value: HookDocumentV1[Field],
  ): void => {
    const next = hooks.map((hook, candidate) => (
      candidate === index ? { ...hook, [field]: value } : hook
    ))
    flushHooks(next)
  }

  const moveHook = (index: number, offset: -1 | 1): void => {
    const target = index + offset
    if (target < 0 || target >= hooks.length) return
    const next = [...hooks]
    const [moved] = next.splice(index, 1)
    if (!moved) return
    next.splice(target, 0, moved)
    flushHooks(next)
  }

  const removeHook = (index: number): void => {
    const next = hooks.filter((_, candidate) => candidate !== index)
    const removed = hooks[index]
    flushHooks(next)
    if (removed?.id === expandedId) {
      setExpandedId(next[Math.min(index, next.length - 1)]?.id ?? null)
    }
  }

  const addHook = (): void => {
    if (!newHookDraft) return
    const id = allocateNextHookId(hooks)
    const next = [...hooks, newHook(id, newHookDraft)]
    if (!flushHooks(next, { closeDraft: true })) return
    setExpandedId(id)
    setRebuildMode(false)
    setCanProject(true)
  }

  const startRebuild = (): void => {
    setHooks([])
    const draft: NewHookDraft = {
      description: '',
      type: 'mystery',
      expectedPayoff: '',
    }
    setNewHookDraft(draft)
    newHookDraftRef.current = draft
    setRebuildMode(true)
    setCanProject(true)
    setExpandedId(null)
    emitLocalState(localStateFor([], draft))
  }

  const openNewHookDraft = (): void => {
    const draft: NewHookDraft = {
      description: '',
      type: 'mystery',
      expectedPayoff: '',
    }
    setNewHookDraft(draft)
    newHookDraftRef.current = draft
    emitLocalState(localStateFor(hooks, draft))
  }

  const cancelNewHookDraft = (): void => {
    setNewHookDraft(null)
    newHookDraftRef.current = null
    if (hooks.length === 0 && incomplete) setRebuildMode(false)
    emitLocalState(localStateFor(hooks, null))
  }

  const touchNewHookDraft = (next: NewHookDraft): void => {
    setNewHookDraft(next)
    newHookDraftRef.current = next
    emitLocalState(localStateFor(hooks, next))
  }

  const activateRecord = useCallback((recordId: string): void => {
    setExpandedId(recordId)
  }, [])

  const rewriteProjection = useMemo(() => {
    if (!rewriteTarget) {
      return {
        displayHooks: hooks,
        paint: null as HookRewritePaint | null,
      }
    }
    const revisedSource = applySectionRevisionChanges(raw, rewriteTarget.slot.changes)
    if (revisedSource === null) {
      return { displayHooks: hooks, paint: null }
    }
    let revisedHooks: HookDocumentV1[]
    try {
      // Candidate projection is strict: tolerant repair would manufacture a false preview.
      revisedHooks = parseHookDocument(revisedSource).document.map((hook) => ({ ...hook }))
    } catch {
      return { displayHooks: hooks, paint: null }
    }
    const issue = rewriteIssue?.id === rewriteTarget.slot.issueId
      ? rewriteIssue
      : markerIssues.find((entry) => entry.id === rewriteTarget.slot.issueId)
    if (!issue || issue.section !== 'pendingHooks') {
      return { displayHooks: hooks, paint: null }
    }
    const resolved = resolveSemanticIssueLocation(issue, raw)
    if (resolved.status !== 'available' || resolved.target.section !== 'pending_hooks') {
      return { displayHooks: hooks, paint: null }
    }
    const originalText = hookSemanticValue(hooks, resolved.target)
    const candidateText = hookSemanticValue(revisedHooks, resolved.target)
    if (originalText === null || candidateText === null) {
      return { displayHooks: hooks, paint: null }
    }
    return {
      displayHooks: rewriteTarget.slot.view === 'old' ? hooks : revisedHooks,
      paint: {
        semanticTarget: resolved.target,
        originalText,
        candidateText,
        rewriteTarget,
      },
    }
  }, [hooks, markerIssues, raw, rewriteIssue, rewriteTarget])

  const displayHooks = rewriteProjection.displayHooks
  const rewritePaint = rewriteProjection.paint
  const renderedHooks = disabled ? displayHooks : hooks
  const visibleRewritePaint = disabled ? rewritePaint : null
  const rewriteRecordId = rewritePaint?.semanticTarget.recordId ?? null

  useEffect(() => {
    if (rewriteRecordId) activateRecord(rewriteRecordId)
  }, [activateRecord, rewriteRecordId])

  const messages = diagnosticMessages(diagnostics)
  const showSource = Boolean(originalSource && (incomplete || isSectionFormatBlocked(formatSection)))

  // Semantic locate only — activate the owning record, then center inside the
  // Workshop-owned canvas. Never fall back to source ranges or scrollIntoView.
  useEffect(() => {
    if (!scrollRequest || scrollRequest.nonce === handledScrollNonce.current) return
    handledScrollNonce.current = scrollRequest.nonce
    const issue = issuesRef.current.find((entry) => entry.id === scrollRequest.issueId)
    if (!issue || issue.section !== 'pendingHooks') {
      return
    }
    const resolved = resolveSemanticIssueLocation(issue, raw)
    if (resolved.status !== 'available' || resolved.target.section !== 'pending_hooks') {
      return
    }
    const selector = semanticTargetSelector(resolved.target)
    if (!selector) {
      return
    }
    activateRecord(resolved.target.recordId)

    let attempts = 12
    let frame: number | null = null
    const locate = () => {
      frame = null
      const root = rootRef.current
      const el = root?.querySelector<HTMLElement>(selector) ?? null
      const owner = root?.closest<HTMLElement>('.aw-section-canvas') ?? null
      if (el && owner && el.getClientRects().length > 0) {
        if (selectedIssueId === undefined) el.classList.add('is-semantic-target')
        centerElementLocally(owner, el, 'vertical')
        return
      }
      if (attempts > 0) {
        attempts -= 1
        frame = requestCommentFrame(locate)
      }
    }
    frame = requestCommentFrame(locate)
    return () => {
      cancelCommentFrame(frame)
      rootRef.current
        ?.querySelector<HTMLElement>(selector)
        ?.classList.remove('is-semantic-target')
    }
  }, [activateRecord, raw, scrollRequest?.issueId, scrollRequest?.nonce, selectedIssueId])

  // Floating severity marks + controlled selection, bucketed by exact field host.
  useEffect(() => {
    if (!floatingEnabled) return
    const root = rootRef.current
    if (!root) return
    const marked = Array.from(
      root.querySelectorAll<HTMLElement>(
        '.aw-hook-mark, .is-issue-selected, .is-semantic-target',
      ),
    )
    for (const element of marked) clearHookMarkClasses(element)

    type MarkBucket = {
      severity: MarkerIssue['severity']
      issueIds: string[]
    }
    const buckets = new Map<string, MarkBucket>()
    for (const issue of markerIssues) {
      if (issue.section !== 'pendingHooks') continue
      const resolved = resolveSemanticIssueLocation(issue, raw)
      if (resolved.status !== 'available' || resolved.target.section !== 'pending_hooks') {
        continue
      }
      const selector = semanticTargetSelector(resolved.target)
      if (!selector) continue
      const existing = buckets.get(selector)
      if (!existing) {
        buckets.set(selector, { severity: issue.severity, issueIds: [issue.id] })
        continue
      }
      existing.issueIds.push(issue.id)
      if (SEVERITY_RANK[issue.severity] > SEVERITY_RANK[existing.severity]) {
        existing.severity = issue.severity
      }
    }

    for (const [selector, bucket] of buckets) {
      const el = root.querySelector<HTMLElement>(selector)
      if (!el) continue
      el.classList.add('aw-hook-mark', `aw-hook-mark-${bucket.severity}`)
      el.dataset.commentIssueIds = bucket.issueIds.join(' ')
    }

    if (typeof selectedIssueId === 'string') {
      const selected = markerIssues.find((entry) => entry.id === selectedIssueId)
      if (selected) {
        const resolved = resolveSemanticIssueLocation(selected, raw)
        if (resolved.status === 'available' && resolved.target.section === 'pending_hooks') {
          const selector = semanticTargetSelector(resolved.target)
          root.querySelector<HTMLElement>(selector)?.classList.add('is-issue-selected')
        }
      }
    }

    return () => {
      const stale = Array.from(
        root.querySelectorAll<HTMLElement>(
          '.aw-hook-mark, .is-issue-selected, .is-semantic-target',
        ),
      )
      for (const element of stale) clearHookMarkClasses(element)
    }
  }, [expandedId, floatingEnabled, markerIssues, raw, selectedIssueId])

  // Register semantic anchors only; unavailable or stale targets stay invisible.
  useEffect(() => {
    if (!floatingEnabled || !floatingSection || !commentOverlay) return
    const cleanups = markerIssues.flatMap((issue) => {
      if (issue.section !== 'pendingHooks') return []
      const resolved = resolveSemanticIssueLocation(issue, raw)
      if (resolved.status !== 'available' || resolved.target.section !== 'pending_hooks') {
        return []
      }
      const target = resolved.target
      const selector = semanticTargetSelector(target)
      if (!selector) return []

      const findTargetElement = (): HTMLElement | null => (
        rootRef.current?.querySelector<HTMLElement>(selector) ?? null
      )
      const findScrollOwner = (): HTMLElement | null => (
        rootRef.current?.closest<HTMLElement>('.aw-section-canvas') ?? null
      )

      return [
        commentOverlay.registerAnchor({
          issueId: issue.id,
          section: floatingSection,
          validityToken: [
            issue.id,
            selector,
            issue.severity,
            stableContentHash(raw),
          ].join(':'),
          renderCard: () => {
            const current = issuesRef.current.find((candidate) => candidate.id === issue.id)
            const render = renderIssueCardRef.current
            return current && render ? render(current) : null
          },
          getFragments: () => {
            const el = findTargetElement()
            if (!el || el.getClientRects().length === 0) return []
            return Array.from(el.getClientRects())
          },
          getScrollOwner: findScrollOwner,
          scrollLocallyIntoView: () => {
            activateRecord(target.recordId)
            let attempts = 12
            const run = () => {
              const el = findTargetElement()
              const owner = findScrollOwner()
              if (el && owner && el.getClientRects().length > 0) {
                centerElementLocally(owner, el, 'vertical')
                return
              }
              if (attempts > 0) {
                attempts -= 1
                requestCommentFrame(run)
              }
            }
            requestCommentFrame(run)
          },
        }),
      ]
    })

    return () => {
      for (const issueId of hoveredIssueIdsRef.current) {
        commentOverlay.leaveAnchor(issueId)
      }
      hoveredIssueIdsRef.current = []
      for (const cleanup of cleanups) cleanup()
    }
  }, [
    activateRecord,
    commentOverlay,
    floatingEnabled,
    floatingSection,
    markerIssues,
    raw,
  ])

  // Delegated hover re-samples live geometry and retries enter for continuing hits.
  useEffect(() => {
    if (!floatingEnabled || !commentOverlay) return
    const root = rootRef.current
    if (!root) return

    const flushPointer = () => {
      pointerFrameRef.current = null
      const point = pointerPointRef.current
      if (!point) return
      const next: string[] = []
      for (const issue of issuesRef.current) {
        if (issue.section !== 'pendingHooks') continue
        const resolved = resolveSemanticIssueLocation(issue, rawRef.current)
        if (resolved.status !== 'available' || resolved.target.section !== 'pending_hooks') {
          continue
        }
        const selector = semanticTargetSelector(resolved.target)
        if (!selector) continue
        const el = root.querySelector<HTMLElement>(selector)
        if (!el) continue
        const hit = Array.from(el.getClientRects()).some(
          (rect) =>
            point.x >= rect.left
            && point.x <= rect.right
            && point.y >= rect.top
            && point.y <= rect.bottom,
        )
        if (hit) next.push(issue.id)
      }
      const previous = hoveredIssueIdsRef.current
      for (const issueId of previous) {
        if (!next.includes(issueId)) commentOverlay.leaveAnchor(issueId)
      }
      for (const issueId of next) {
        // Re-enter is intentional: a failed placement can recover after layout settles.
        commentOverlay.enterAnchor(issueId, point.y)
      }
      hoveredIssueIdsRef.current = next
    }

    const onPointerMove = (event: PointerEvent) => {
      pointerPointRef.current = { x: event.clientX, y: event.clientY }
      cancelCommentFrame(pointerFrameRef.current)
      pointerFrameRef.current = requestCommentFrame(flushPointer)
    }
    const onPointerLeave = () => {
      cancelCommentFrame(pointerFrameRef.current)
      pointerFrameRef.current = null
      pointerPointRef.current = null
      for (const issueId of hoveredIssueIdsRef.current) {
        commentOverlay.leaveAnchor(issueId)
      }
      hoveredIssueIdsRef.current = []
    }

    root.addEventListener('pointermove', onPointerMove)
    root.addEventListener('pointerleave', onPointerLeave)
    return () => {
      root.removeEventListener('pointermove', onPointerMove)
      root.removeEventListener('pointerleave', onPointerLeave)
      onPointerLeave()
    }
  }, [commentOverlay, floatingEnabled])

  if (!canProject && !rebuildMode) {
    return (
      <div className="aw-hooks-form aw-hooks-format-error" role="alert">
        <strong>伏笔格式待补全</strong>
        <span>无法投影为结构化伏笔。不开放源文本编辑；可 Retry 整稿，或从空结构重建。</span>
        <FormatDiagnostics items={messages} />
        {showSource && originalSource ? <OriginalSourcePanel source={originalSource} /> : null}
        {!disabled && (
          <button type="button" className="aw-hooks-rebuild" onClick={startRebuild}>
            从空结构重建
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="aw-hooks-form" ref={rootRef}>
      {(incomplete || messages.length > 0) && (
        <div className="aw-format-banner" role="status">
          <strong>伏笔格式待补全</strong>
          <span>确认必填字段后才会写入草稿；不开放源文本编辑。</span>
          <FormatDiagnostics items={messages} />
        </div>
      )}
      {showSource && originalSource ? <OriginalSourcePanel source={originalSource} /> : null}

      <div className="aw-hooks-list" role="tablist" aria-label="伏笔详情">
        {renderedHooks.map((hook, index) => {
          const expanded = hook.id === expandedId
          const toggleId = `aw-hook-toggle-${hook.id}`
          const detailId = `aw-hook-detail-${hook.id}`
          return (
            <article
              className={`aw-hook-form-card${expanded ? ' is-active' : ''}`}
              data-hook-id={hook.id}
              key={hook.id}
            >
              <button
                type="button"
                className="aw-hook-summary"
                id={toggleId}
                role="tab"
                aria-selected={expanded}
                aria-expanded={expanded}
                aria-controls={detailId}
                aria-label={`${expanded ? '已展开' : '展开'} ${hook.id}`}
                tabIndex={expanded ? 0 : -1}
                onClick={() => setExpandedId(hook.id)}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                  event.preventDefault()
                  const offset = event.key === 'ArrowDown' ? 1 : -1
                  const target = Math.max(0, Math.min(renderedHooks.length - 1, index + offset))
                  const next = renderedHooks[target]
                  if (!next) return
                  setExpandedId(next.id)
                  document.getElementById(`aw-hook-toggle-${next.id}`)?.focus()
                }}
              >
                <span className="aw-hook-id">{hook.id}</span>
                <span className="aw-hook-copy">
                  <span data-semantic-field={disabled ? 'description' : undefined}>
                    {paintHookValue(
                      visibleRewritePaint,
                      visibleRewritePaint
                        ? semanticTargetMatchesHookField(
                            visibleRewritePaint.semanticTarget,
                            hook.id,
                            'description',
                          )
                        : false,
                      hook.description || '待补全伏笔',
                      false,
                    )}
                  </span>
                  <span className="aw-hook-chips">
                    <i
                      className="aw-hook-chip"
                      data-semantic-field={disabled ? 'type' : undefined}
                    >
                      {paintHookValue(
                        visibleRewritePaint,
                        visibleRewritePaint
                          ? semanticTargetMatchesHookField(
                              visibleRewritePaint.semanticTarget,
                              hook.id,
                              'type',
                            )
                          : false,
                        hook.type,
                        false,
                      )}
                    </i>
                    <i
                      className="aw-hook-chip"
                      data-semantic-field={disabled ? 'status' : undefined}
                      data-tone="status"
                    >
                      {paintHookValue(
                        visibleRewritePaint,
                        visibleRewritePaint
                          ? semanticTargetMatchesHookField(
                              visibleRewritePaint.semanticTarget,
                              hook.id,
                              'status',
                            )
                          : false,
                        hook.status,
                        false,
                      )}
                    </i>
                    <i
                      className="aw-hook-chip"
                      data-semantic-field={disabled ? 'payoffTiming' : undefined}
                      data-tone="timing"
                    >
                      {paintHookValue(
                        visibleRewritePaint,
                        visibleRewritePaint
                          ? semanticTargetMatchesHookField(
                              visibleRewritePaint.semanticTarget,
                              hook.id,
                              'payoffTiming',
                            )
                          : false,
                        hook.payoffTiming,
                        false,
                      )}
                    </i>
                    <i
                      className="aw-hook-chip"
                      data-semantic-field={disabled ? 'coreHook' : undefined}
                      data-tone={hook.coreHook ? 'core' : undefined}
                    >
                      {paintHookValue(
                        visibleRewritePaint,
                        visibleRewritePaint
                          ? semanticTargetMatchesHookField(
                              visibleRewritePaint.semanticTarget,
                              hook.id,
                              'coreHook',
                            )
                          : false,
                        hook.coreHook ? 'CORE' : 'NON-CORE',
                        false,
                      )}
                    </i>
                  </span>
                </span>
                <IconChevronRight className="aw-hook-chevron" size={9} />
              </button>

              <div
                className={`aw-hook-form-body${disabled ? '' : ' is-editing'}`}
                id={detailId}
                role="tabpanel"
                aria-labelledby={toggleId}
                hidden={!expanded}
              >
                {disabled ? (
                  <>
                    <div className="aw-hook-payoff">
                      <b>回收承诺 · expectedPayoff</b>
                      <span data-semantic-field="expectedPayoff">
                        {paintHookValue(
                          visibleRewritePaint,
                          visibleRewritePaint
                            ? semanticTargetMatchesHookField(
                                visibleRewritePaint.semanticTarget,
                                hook.id,
                                'expectedPayoff',
                              )
                            : false,
                          hook.expectedPayoff || '待补全回收承诺',
                        )}
                      </span>
                    </div>
                    <div className="aw-hook-facts">
                      <span>
                        <b>推进</b>{' '}
                        <span data-semantic-field="startChapter">
                          {paintHookValue(
                            visibleRewritePaint,
                            visibleRewritePaint
                              ? semanticTargetMatchesHookField(
                                  visibleRewritePaint.semanticTarget,
                                  hook.id,
                                  'startChapter',
                                )
                              : false,
                            String(hook.startChapter),
                          )}
                        </span>
                        {' → '}
                        <span data-semantic-field="lastAdvancedChapter">
                          {paintHookValue(
                            visibleRewritePaint,
                            visibleRewritePaint
                              ? semanticTargetMatchesHookField(
                                  visibleRewritePaint.semanticTarget,
                                  hook.id,
                                  'lastAdvancedChapter',
                                )
                              : false,
                            String(hook.lastAdvancedChapter),
                          )}
                        </span>
                      </span>
                      <span>
                        <b>notes</b>{' '}
                        <span data-semantic-field="notes">
                          {paintHookValue(
                            visibleRewritePaint,
                            visibleRewritePaint
                              ? semanticTargetMatchesHookField(
                                  visibleRewritePaint.semanticTarget,
                                  hook.id,
                                  'notes',
                                )
                              : false,
                            hook.notes || '—',
                          )}
                        </span>
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="aw-hook-form-grid">
                    <label className="aw-hook-field aw-hook-field-id">
                      <span>ID</span>
                      <output aria-label={`${hook.id} ID`}>{hook.id}</output>
                    </label>
                    <label className="aw-hook-field aw-hook-field-wide">
                      <span>描述</span>
                      <input
                        aria-label={`${hook.id} 描述`}
                        data-semantic-field="description"
                        value={hook.description}
                        required
                        disabled={disabled}
                        onChange={(event) => {
                          updateHook(index, 'description', event.target.value)
                        }}
                      />
                    </label>
                    <label className="aw-hook-field">
                      <span>类型</span>
                      <input
                        aria-label={`${hook.id} 类型`}
                        data-semantic-field="type"
                        value={hook.type}
                        required
                        disabled={disabled}
                        onChange={(event) => {
                          updateHook(index, 'type', event.target.value)
                        }}
                      />
                    </label>
                    <label className="aw-hook-field">
                      <span>状态</span>
                      <select
                        aria-label={`${hook.id} 状态`}
                        data-semantic-field="status"
                        value={hook.status}
                        disabled={disabled}
                        onChange={(event) => updateHook(
                          index,
                          'status',
                          event.target.value as HookDocumentStatus,
                        )}
                      >
                        {HOOK_STATUSES.map((status) => (
                          <option key={status} value={status}>{status}</option>
                        ))}
                      </select>
                    </label>
                    <label className="aw-hook-field">
                      <span>起始章</span>
                      <input
                        aria-label={`${hook.id} 起始章`}
                        data-semantic-field="startChapter"
                        type="number"
                        min={0}
                        value={hook.startChapter}
                        disabled={disabled}
                        onChange={(event) => updateHook(
                          index,
                          'startChapter',
                          Math.max(0, Number.parseInt(event.target.value, 10) || 0),
                        )}
                      />
                    </label>
                    <label className="aw-hook-field">
                      <span>最后推进章</span>
                      <input
                        aria-label={`${hook.id} 最后推进章`}
                        data-semantic-field="lastAdvancedChapter"
                        type="number"
                        min={0}
                        value={hook.lastAdvancedChapter}
                        disabled={disabled}
                        onChange={(event) => updateHook(
                          index,
                          'lastAdvancedChapter',
                          Math.max(0, Number.parseInt(event.target.value, 10) || 0),
                        )}
                      />
                    </label>
                    <label className="aw-hook-field aw-hook-field-wide">
                      <span>预期回收</span>
                      <input
                        aria-label={`${hook.id} 预期回收`}
                        data-semantic-field="expectedPayoff"
                        value={hook.expectedPayoff}
                        required
                        disabled={disabled}
                        onChange={(event) => {
                          updateHook(index, 'expectedPayoff', event.target.value)
                        }}
                      />
                    </label>
                    <label className="aw-hook-field">
                      <span>回收时机</span>
                      <select
                        aria-label={`${hook.id} 回收时机`}
                        data-semantic-field="payoffTiming"
                        value={hook.payoffTiming}
                        disabled={disabled}
                        onChange={(event) => updateHook(
                          index,
                          'payoffTiming',
                          event.target.value as HookPayoffTiming,
                        )}
                      >
                        {PAYOFF_TIMINGS.map((timing) => (
                          <option key={timing} value={timing}>{timing}</option>
                        ))}
                      </select>
                    </label>
                    <label className="aw-hook-field aw-hook-field-check">
                      <input
                        aria-label={`${hook.id} 核心伏笔`}
                        data-semantic-field="coreHook"
                        type="checkbox"
                        checked={hook.coreHook}
                        disabled={disabled}
                        onChange={(event) => updateHook(index, 'coreHook', event.target.checked)}
                      />
                      <span>核心伏笔</span>
                    </label>
                    <label className="aw-hook-field aw-hook-field-wide">
                      <span>备注</span>
                      <textarea
                        aria-label={`${hook.id} 备注`}
                        data-semantic-field="notes"
                        rows={2}
                        value={hook.notes}
                        disabled={disabled}
                        onChange={(event) => updateHook(index, 'notes', event.target.value)}
                      />
                    </label>
                    </div>

                    <div className="aw-hook-form-actions">
                    <button
                      type="button"
                      aria-label={`上移 ${hook.id}`}
                      disabled={disabled || index === 0}
                      onClick={() => moveHook(index, -1)}
                    >
                      <IconArrowUp size={11} /> 上移
                    </button>
                    <button
                      type="button"
                      aria-label={`下移 ${hook.id}`}
                      disabled={disabled || index === hooks.length - 1}
                      onClick={() => moveHook(index, 1)}
                    >
                      <IconArrowDown size={11} /> 下移
                    </button>
                    <button
                      type="button"
                      className="aw-hook-form-delete"
                      aria-label={`删除 ${hook.id}`}
                      disabled={disabled}
                      onClick={() => removeHook(index)}
                    >
                      <IconTrash size={11} /> 删除伏笔
                    </button>
                    </div>
                  </>
                )}
              </div>
            </article>
          )
        })}
      </div>

      {!disabled && newHookDraft && (
        <div className="aw-hook-create" role="group" aria-label="新伏笔">
          <label className="aw-hook-field aw-hook-field-wide">
            <span>描述</span>
            <input
              aria-label="新伏笔 描述"
              autoFocus
              value={newHookDraft.description}
              disabled={disabled}
              onChange={(event) => touchNewHookDraft({
                ...newHookDraft,
                description: event.target.value,
              })}
            />
          </label>
          <label className="aw-hook-field">
            <span>类型</span>
            <input
              aria-label="新伏笔 类型"
              value={newHookDraft.type}
              disabled={disabled}
              onChange={(event) => touchNewHookDraft({
                ...newHookDraft,
                type: event.target.value,
              })}
            />
          </label>
          <label className="aw-hook-field aw-hook-field-wide">
            <span>预期回收</span>
            <input
              aria-label="新伏笔 预期回收"
              value={newHookDraft.expectedPayoff}
              disabled={disabled}
              onChange={(event) => touchNewHookDraft({
                ...newHookDraft,
                expectedPayoff: event.target.value,
              })}
            />
          </label>
          <div className="aw-hook-create-actions">
            <button
              type="button"
              disabled={disabled}
              onClick={cancelNewHookDraft}
            >
              取消
            </button>
            <button
              type="button"
              disabled={
                disabled
                || !newHookDraft.description.trim()
                || !newHookDraft.type.trim()
                || !newHookDraft.expectedPayoff.trim()
              }
              onClick={addHook}
            >
              确认添加
            </button>
          </div>
        </div>
      )}

      {!disabled && (
        <button
          type="button"
          className="aw-hooks-add"
          disabled={newHookDraft !== null}
          onClick={openNewHookDraft}
        >
          <IconPlus size={11} /> 添加伏笔
        </button>
      )}
    </div>
  )
}
