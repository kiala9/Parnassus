import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  adaptLegacyVolumeMap,
  repairVolumeMapDocument,
  serializeVolumeMapDocument,
  type BookBibleSectionFormatReport,
  type FormatDiagnostic,
  type VolumeMapDocumentV1,
  type VolumeMapVolumeV1,
} from '@muses/writing-formats'
import {
  IconArrowDown,
  IconArrowUp,
  IconPlus,
  IconTrash,
} from '../../icons'
import type { MarkerIssue } from '../../../../../shared/ipc-contract'
import {
  diagnosticMessages,
  hydratePartialVolumeMap,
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

interface VolumeWorkshopEditorProps {
  raw: string
  onContentChange: (next: string) => void
  disabled: boolean
  /** Optional content-aligned format gate section report from main. */
  formatSection?: BookBibleSectionFormatReport<VolumeMapDocumentV1>
  /**
   * Local mutation/validity even when serialization fails (no malformed raw write).
   * Parent uses this to invalidate audit-only repair targets.
   */
  onLocalEditorStateChange?: (state: StructuredLocalEditorState) => void
  /** Marker scroll/locate requests — resolved via semanticTarget only. */
  scrollRequest?: { issueId: string; nonce: number } | null
  markerIssues?: readonly MarkerIssue[]
}

interface ParsedEditorVolumeMap {
  document: VolumeMapDocumentV1 | null
  error: string | null
  diagnostics: FormatDiagnostic[]
  originalSource: string | null
  incomplete: boolean
  /** Legacy (or non-canonical) projection that still needs a sentinel emit on edit enter. */
  needsCanonicalEmit: boolean
}

const EMPTY_DOCUMENT: VolumeMapDocumentV1 = {
  volumes: [],
  pacingPrinciples: [],
}

function cloneDocument(document: VolumeMapDocumentV1): VolumeMapDocumentV1 {
  return {
    volumes: document.volumes.map((volume) => ({
      ...volume,
      keyResults: [...volume.keyResults],
    })),
    pacingPrinciples: [...document.pacingPrinciples],
  }
}

export function allocateNextVolumeId(
  volumes: readonly Pick<VolumeMapVolumeV1, 'id'>[],
): string {
  const max = volumes.reduce((highest, volume) => {
    const match = /^V(\d+)$/u.exec(volume.id)
    if (!match) return highest
    const value = Number.parseInt(match[1]!, 10)
    return Number.isSafeInteger(value) ? Math.max(highest, value) : highest
  }, 0)
  return `V${String(max + 1).padStart(3, '0')}`
}

function trySerialize(document: VolumeMapDocumentV1): string | null {
  try {
    return serializeVolumeMapDocument(document)
  } catch {
    return null
  }
}

function parseEditorVolumeMap(
  raw: string,
  formatSection?: BookBibleSectionFormatReport<VolumeMapDocumentV1>,
): ParsedEditorVolumeMap {
  const sectionBlocked = isSectionFormatBlocked(formatSection)
  const gateDiagnostics = formatSection?.diagnostics ?? []
  const gateSource = sectionOriginalSource(formatSection)

  if (!raw.trim() && !sectionBlocked) {
    return {
      document: cloneDocument(EMPTY_DOCUMENT),
      error: null,
      diagnostics: [],
      originalSource: null,
      incomplete: false,
      needsCanonicalEmit: false,
    }
  }

  const repaired = repairVolumeMapDocument(raw)
  // Live raw wins once it projects; gate report is fallback + diagnostics/source.
  if ((repaired.status === 'valid' || repaired.status === 'repaired') && repaired.document) {
    const canonical = trySerialize(repaired.document)
    return {
      document: cloneDocument(repaired.document),
      error: null,
      diagnostics: sectionBlocked ? [...gateDiagnostics] : [],
      originalSource: sectionBlocked ? (gateSource ?? raw) : null,
      incomplete: sectionBlocked,
      needsCanonicalEmit: !sectionBlocked && canonical !== null && canonical !== raw,
    }
  }

  if (repaired.status === 'needs_input' || repaired.status === 'invalid') {
    if (repaired.document) {
      return {
        document: cloneDocument(repaired.document),
        error: null,
        diagnostics: [...gateDiagnostics, ...repaired.diagnostics],
        originalSource: gateSource ?? sectionOriginalSource(repaired) ?? raw,
        incomplete: true,
        needsCanonicalEmit: false,
      }
    }
    const hydrated = hydratePartialVolumeMap(
      sectionPartialDocument(repaired),
      allocateNextVolumeId,
    )
    if (hydrated) {
      return {
        document: cloneDocument(hydrated),
        error: null,
        diagnostics: [...gateDiagnostics, ...repaired.diagnostics],
        originalSource: gateSource ?? sectionOriginalSource(repaired) ?? raw,
        incomplete: true,
        needsCanonicalEmit: false,
      }
    }
  }

  const adapted = adaptLegacyVolumeMap(raw)
  if (adapted.status === 'repaired' && adapted.document) {
    return {
      document: cloneDocument(adapted.document),
      error: null,
      diagnostics: sectionBlocked ? [...gateDiagnostics] : [],
      originalSource: sectionBlocked ? (gateSource ?? raw) : null,
      incomplete: sectionBlocked,
      needsCanonicalEmit: !sectionBlocked,
    }
  }

  if (adapted.status === 'needs_input' || adapted.status === 'invalid') {
    const hydrated = hydratePartialVolumeMap(
      sectionPartialDocument(adapted),
      allocateNextVolumeId,
    )
    if (hydrated) {
      return {
        document: cloneDocument(hydrated),
        error: null,
        diagnostics: [...gateDiagnostics, ...adapted.diagnostics],
        originalSource: gateSource ?? sectionOriginalSource(adapted) ?? raw,
        incomplete: true,
        needsCanonicalEmit: false,
      }
    }
  }

  if (sectionBlocked && formatSection) {
    if (formatSection.document) {
      return {
        document: cloneDocument(formatSection.document),
        error: null,
        diagnostics: [...gateDiagnostics],
        originalSource: gateSource ?? raw,
        incomplete: true,
        needsCanonicalEmit: false,
      }
    }
    const reportHydrated = hydratePartialVolumeMap(
      sectionPartialDocument(formatSection),
      allocateNextVolumeId,
    )
    if (reportHydrated) {
      return {
        document: cloneDocument(reportHydrated),
        error: null,
        diagnostics: [...gateDiagnostics],
        originalSource: gateSource ?? raw,
        incomplete: true,
        needsCanonicalEmit: false,
      }
    }
    return {
      document: null,
      error: formatSection.diagnostics[0]?.message ?? '卷纲格式无法解析',
      diagnostics: [...gateDiagnostics],
      originalSource: gateSource ?? raw,
      incomplete: true,
      needsCanonicalEmit: false,
    }
  }

  return {
    document: null,
    error:
      adapted.diagnostics[0]?.message
      ?? repaired.diagnostics[0]?.message
      ?? '卷纲格式无法解析',
    diagnostics: [
      ...(adapted.diagnostics.length > 0 ? adapted.diagnostics : repaired.diagnostics),
    ],
    originalSource: sectionOriginalSource(adapted) ?? sectionOriginalSource(repaired) ?? raw,
    incomplete: true,
    needsCanonicalEmit: false,
  }
}

interface NewVolumeDraft {
  title: string
  theme: string
  emotionalArc: string
  objective: string
  keyResults: string
  bridgePromise: string
  irreversibleEvent: string
}

interface WholeDocumentDraft {
  volume: NewVolumeDraft
  pacing: string
}

function emptyVolumeDraft(): NewVolumeDraft {
  return {
    title: '',
    theme: '',
    emotionalArc: '',
    objective: '',
    keyResults: '',
    bridgePromise: '',
    irreversibleEvent: '',
  }
}

function draftToVolume(id: string, draft: NewVolumeDraft): VolumeMapVolumeV1 | null {
  const keyResults = draft.keyResults
    .split('\n')
    .map((line) => line.replace(/^(?:[-*+]|\d+[.)])\s+/u, '').trim())
    .filter(Boolean)
  if (
    !draft.title.trim()
    || !draft.theme.trim()
    || !draft.emotionalArc.trim()
    || !draft.objective.trim()
    || keyResults.length === 0
    || !draft.bridgePromise.trim()
    || !draft.irreversibleEvent.trim()
  ) {
    return null
  }
  return {
    id,
    title: draft.title.trim(),
    theme: draft.theme.trim(),
    emotionalArc: draft.emotionalArc.trim(),
    objective: draft.objective.trim(),
    keyResults,
    bridgePromise: draft.bridgePromise.trim(),
    irreversibleEvent: draft.irreversibleEvent.trim(),
  }
}

function padOrdinal(index: number): string {
  return String(index + 1).padStart(2, '0')
}

function Field({
  label,
  children,
  wide,
}: {
  label: string
  children: ReactNode
  wide?: boolean
}) {
  return (
    <label className={`aw-volume-field${wide ? ' aw-volume-field-wide' : ''}`}>
      <span>{label}</span>
      {children}
    </label>
  )
}

function VolumeDraftFields({
  draft,
  disabled,
  onChange,
  idPrefix,
}: {
  draft: NewVolumeDraft
  disabled: boolean
  onChange: (next: NewVolumeDraft) => void
  idPrefix: string
}) {
  return (
    <>
      <Field label="标题" wide>
        <input
          aria-label={`${idPrefix} 标题`}
          autoFocus
          value={draft.title}
          disabled={disabled}
          onChange={(event) => onChange({ ...draft, title: event.target.value })}
        />
      </Field>
      <Field label="主题" wide>
        <textarea
          aria-label={`${idPrefix} 主题`}
          rows={2}
          value={draft.theme}
          disabled={disabled}
          onChange={(event) => onChange({ ...draft, theme: event.target.value })}
        />
      </Field>
      <Field label="情绪弧" wide>
        <textarea
          aria-label={`${idPrefix} 情绪弧`}
          rows={2}
          value={draft.emotionalArc}
          disabled={disabled}
          onChange={(event) => onChange({ ...draft, emotionalArc: event.target.value })}
        />
      </Field>
      <Field label="目标" wide>
        <textarea
          aria-label={`${idPrefix} 目标`}
          rows={2}
          value={draft.objective}
          disabled={disabled}
          onChange={(event) => onChange({ ...draft, objective: event.target.value })}
        />
      </Field>
      <Field label="关键结果（每行一项）" wide>
        <textarea
          aria-label={`${idPrefix} 关键结果`}
          rows={3}
          value={draft.keyResults}
          disabled={disabled}
          onChange={(event) => onChange({ ...draft, keyResults: event.target.value })}
        />
      </Field>
      <Field label="桥接承诺" wide>
        <textarea
          aria-label={`${idPrefix} 桥接承诺`}
          rows={2}
          value={draft.bridgePromise}
          disabled={disabled}
          onChange={(event) => onChange({ ...draft, bridgePromise: event.target.value })}
        />
      </Field>
      <Field label="不可逆事件" wide>
        <textarea
          aria-label={`${idPrefix} 不可逆事件`}
          rows={2}
          value={draft.irreversibleEvent}
          disabled={disabled}
          onChange={(event) => onChange({ ...draft, irreversibleEvent: event.target.value })}
        />
      </Field>
    </>
  )
}

export function VolumeWorkshopEditor({
  raw,
  onContentChange,
  disabled,
  formatSection,
  onLocalEditorStateChange,
  scrollRequest = null,
  markerIssues = [],
}: VolumeWorkshopEditorProps) {
  const initial = parseEditorVolumeMap(raw, formatSection)
  const [document, setDocument] = useState<VolumeMapDocumentV1 | null>(initial.document)
  const [formatError, setFormatError] = useState<string | null>(initial.error)
  const [diagnostics, setDiagnostics] = useState<FormatDiagnostic[]>(initial.diagnostics)
  const [originalSource, setOriginalSource] = useState<string | null>(initial.originalSource)
  const [incomplete, setIncomplete] = useState(initial.incomplete)
  const [needsCanonicalEmit, setNeedsCanonicalEmit] = useState(initial.needsCanonicalEmit)
  const [activeId, setActiveId] = useState<string | null>(initial.document?.volumes[0]?.id ?? null)
  const [focusIndex, setFocusIndex] = useState(0)
  const [newVolumeDraft, setNewVolumeDraft] = useState<NewVolumeDraft | null>(null)
  const [newPacingDraft, setNewPacingDraft] = useState<string | null>(null)
  const [newKeyResultDraft, setNewKeyResultDraft] = useState<{ volumeId: string; text: string } | null>(null)
  const [wholeDraft, setWholeDraft] = useState<WholeDocumentDraft | null>(null)
  const [highlightIssueId, setHighlightIssueId] = useState<string | null>(null)
  const observedRawRef = useRef(raw)
  const observedReportRef = useRef(formatSection)
  const canonicalizeSourceRef = useRef<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const sequenceRef = useRef<HTMLDivElement>(null)
  const cardRefs = useRef(new Map<string, HTMLElement>())
  const selectorRefs = useRef(new Map<string, HTMLButtonElement>())
  const handledScrollNonce = useRef<number | null>(null)
  const localStateRef = useRef<StructuredLocalEditorState>({
    unpersisted: false,
    serializable: initial.document !== null && trySerialize(initial.document) !== null,
  })
  const draftsRef = useRef<{
    volume: NewVolumeDraft | null
    pacing: string | null
    keyResult: { volumeId: string; text: string } | null
    whole: WholeDocumentDraft | null
  }>({
    volume: null,
    pacing: null,
    keyResult: null,
    whole: null,
  })

  const emitLocalState = useCallback((next: StructuredLocalEditorState): void => {
    const prev = localStateRef.current
    if (prev.unpersisted === next.unpersisted && prev.serializable === next.serializable) {
      return
    }
    localStateRef.current = next
    onLocalEditorStateChange?.(next)
  }, [onLocalEditorStateChange])

  const documentSerializable = (doc: VolumeMapDocumentV1 | null): boolean => (
    doc !== null && trySerialize(doc) !== null
  )

  type DraftSnapshot = {
    volume: NewVolumeDraft | null
    pacing: string | null
    keyResult: { volumeId: string; text: string } | null
    whole: WholeDocumentDraft | null
  }

  const resolveDrafts = (patch?: Partial<DraftSnapshot>): DraftSnapshot => {
    const base = draftsRef.current
    return {
      volume: patch?.volume !== undefined ? patch.volume : base.volume,
      pacing: patch?.pacing !== undefined ? patch.pacing : base.pacing,
      keyResult: patch?.keyResult !== undefined ? patch.keyResult : base.keyResult,
      whole: patch?.whole !== undefined ? patch.whole : base.whole,
    }
  }

  const hasOpenDraft = (drafts: DraftSnapshot): boolean => (
    drafts.volume !== null
    || drafts.pacing !== null
    || drafts.keyResult !== null
    || drafts.whole !== null
  )

  const localStateFor = (
    doc: VolumeMapDocumentV1 | null,
    drafts: DraftSnapshot,
  ): StructuredLocalEditorState => {
    const serializable = documentSerializable(doc)
    return {
      unpersisted: hasOpenDraft(drafts) || !serializable,
      serializable,
    }
  }

  const applyDraftSnapshot = (drafts: DraftSnapshot): void => {
    draftsRef.current = drafts
    setNewVolumeDraft(drafts.volume)
    setNewPacingDraft(drafts.pacing)
    setNewKeyResultDraft(drafts.keyResult)
    setWholeDraft(drafts.whole)
  }

  useEffect(() => {
    if (observedRawRef.current === raw) {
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
          const parsed = parseEditorVolumeMap(raw, undefined)
          setFormatError(parsed.error)
          setDiagnostics(parsed.diagnostics)
          setOriginalSource(parsed.originalSource)
          setIncomplete(parsed.incomplete)
        }
      }
      return
    }
    observedRawRef.current = raw
    observedReportRef.current = formatSection
    const parsed = parseEditorVolumeMap(raw, formatSection)
    setDocument(parsed.document)
    setFormatError(parsed.error)
    setDiagnostics(parsed.diagnostics)
    setOriginalSource(parsed.originalSource)
    setIncomplete(parsed.incomplete)
    setNeedsCanonicalEmit(parsed.needsCanonicalEmit)
    applyDraftSnapshot({ volume: null, pacing: null, keyResult: null, whole: null })
    setActiveId((current) => (
      current && parsed.document?.volumes.some((volume) => volume.id === current)
        ? current
        : parsed.document?.volumes[0]?.id ?? null
    ))
    setFocusIndex(0)
    canonicalizeSourceRef.current = null
    emitLocalState(localStateFor(parsed.document, {
      volume: null,
      pacing: null,
      keyResult: null,
      whole: null,
    }))
  }, [raw, formatSection, emitLocalState])

  // Entering editable structured mode: emit sentinel once for legacy / non-canonical raw.
  useEffect(() => {
    if (disabled || !document || !needsCanonicalEmit) return
    const serialized = trySerialize(document)
    if (serialized === null || serialized === raw) {
      if (serialized === raw) setNeedsCanonicalEmit(false)
      return
    }
    if (canonicalizeSourceRef.current === raw) return
    canonicalizeSourceRef.current = raw
    observedRawRef.current = serialized
    setNeedsCanonicalEmit(false)
    onContentChange(serialized)
  }, [disabled, document, needsCanonicalEmit, raw, onContentChange])

  const volumes = document?.volumes ?? []
  const activeVolume = volumes.find((volume) => volume.id === activeId) ?? volumes[0] ?? null
  const hasPersistedPacing = (document?.pacingPrinciples.length ?? 0) > 0
  const requiresWholeDraft = !document || !hasPersistedPacing

  useEffect(() => {
    const index = volumes.findIndex((volume) => volume.id === activeId)
    if (index === -1) {
      setActiveId(volumes[0]?.id ?? null)
      setFocusIndex(0)
      return
    }
    setFocusIndex((previous) => (previous >= volumes.length ? index : previous))
  }, [volumes, activeId])

  /**
   * Persist only when serializer-valid.
   * `closeDrafts` applies only after a successful flush — emit then sees drafts closed.
   * Failed flush keeps drafts open and still reports unpersisted.
   */
  const flushDocument = useCallback((
    next: VolumeMapDocumentV1,
    closeDrafts?: Partial<DraftSnapshot>,
  ): boolean => {
    const serialized = trySerialize(next)
    if (serialized === null) {
      setDocument(next)
      setIncomplete(true)
      emitLocalState(localStateFor(next, draftsRef.current))
      return false
    }
    setDocument(next)
    setFormatError(null)
    setDiagnostics([])
    setIncomplete(false)
    setNeedsCanonicalEmit(false)
    observedRawRef.current = serialized
    const drafts = closeDrafts ? resolveDrafts(closeDrafts) : draftsRef.current
    if (closeDrafts) applyDraftSnapshot(drafts)
    emitLocalState(localStateFor(next, drafts))
    onContentChange(serialized)
    return true
  }, [onContentChange, emitLocalState])

  const markOpenDraft = useCallback((
    next: {
      volume?: NewVolumeDraft | null
      pacing?: string | null
      keyResult?: { volumeId: string; text: string } | null
      whole?: WholeDocumentDraft | null
    },
  ): void => {
    const drafts = resolveDrafts(next)
    applyDraftSnapshot(drafts)
    emitLocalState(localStateFor(document, drafts))
  }, [document, emitLocalState])

  const activate = useCallback((id: string) => {
    setActiveId(id)
    const index = volumes.findIndex((volume) => volume.id === id)
    if (index >= 0) setFocusIndex(index)
    const sequence = sequenceRef.current
    const card = cardRefs.current.get(id)
    if (sequence && card) centerElementLocally(sequence, card, 'horizontal')
  }, [volumes])

  const onSelectorKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
      event.preventDefault()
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

  const updateVolume = <K extends keyof VolumeMapVolumeV1>(
    volumeId: string,
    field: K,
    value: VolumeMapVolumeV1[K],
  ): void => {
    if (!document) return
    flushDocument({
      ...document,
      volumes: document.volumes.map((volume) => (
        volume.id === volumeId ? { ...volume, [field]: value } : volume
      )),
    })
  }

  const updateKeyResult = (volumeId: string, index: number, value: string): void => {
    if (!document) return
    flushDocument({
      ...document,
      volumes: document.volumes.map((volume) => {
        if (volume.id !== volumeId) return volume
        const keyResults = [...volume.keyResults]
        keyResults[index] = value
        return { ...volume, keyResults }
      }),
    })
  }

  const commitKeyResultDraft = (): void => {
    if (!document || !newKeyResultDraft || !newKeyResultDraft.text.trim()) return
    flushDocument(
      {
        ...document,
        volumes: document.volumes.map((volume) => (
          volume.id === newKeyResultDraft.volumeId
            ? { ...volume, keyResults: [...volume.keyResults, newKeyResultDraft.text.trim()] }
            : volume
        )),
      },
      { keyResult: null },
    )
  }

  const removeKeyResult = (volumeId: string, index: number): void => {
    if (!document) return
    const volume = document.volumes.find((candidate) => candidate.id === volumeId)
    if (!volume || volume.keyResults.length <= 1) return
    flushDocument({
      ...document,
      volumes: document.volumes.map((candidate) => (
        candidate.id === volumeId
          ? {
              ...candidate,
              keyResults: candidate.keyResults.filter((_, i) => i !== index),
            }
          : candidate
      )),
    })
  }

  const moveKeyResult = (volumeId: string, index: number, offset: -1 | 1): void => {
    if (!document) return
    const volume = document.volumes.find((candidate) => candidate.id === volumeId)
    if (!volume) return
    const target = index + offset
    if (target < 0 || target >= volume.keyResults.length) return
    const keyResults = [...volume.keyResults]
    const [moved] = keyResults.splice(index, 1)
    if (!moved) return
    keyResults.splice(target, 0, moved)
    updateVolume(volumeId, 'keyResults', keyResults)
  }

  const moveVolume = (index: number, offset: -1 | 1): void => {
    if (!document) return
    const target = index + offset
    if (target < 0 || target >= document.volumes.length) return
    const volumesNext = [...document.volumes]
    const [moved] = volumesNext.splice(index, 1)
    if (!moved) return
    volumesNext.splice(target, 0, moved)
    flushDocument({ ...document, volumes: volumesNext })
  }

  const removeVolume = (index: number): void => {
    if (!document) return
    const removed = document.volumes[index]
    const volumesNext = document.volumes.filter((_, i) => i !== index)
    const closeKeyResult =
      removed && newKeyResultDraft?.volumeId === removed.id
        ? { keyResult: null as { volumeId: string; text: string } | null }
        : undefined
    const ok = flushDocument({ ...document, volumes: volumesNext }, closeKeyResult)
    if (!ok) return
    if (removed?.id === activeId) {
      setActiveId(volumesNext[Math.min(index, volumesNext.length - 1)]?.id ?? null)
    }
  }

  const commitNewVolume = (): void => {
    if (!document || !newVolumeDraft || !hasPersistedPacing) return
    const id = allocateNextVolumeId(document.volumes)
    const volume = draftToVolume(id, newVolumeDraft)
    if (!volume) return
    const ok = flushDocument(
      { ...document, volumes: [...document.volumes, volume] },
      { volume: null },
    )
    if (ok) setActiveId(id)
  }

  const commitWholeDraft = (): void => {
    if (!wholeDraft || !wholeDraft.pacing.trim()) return
    const replacing = Boolean(formatError) || !document || document.volumes.length === 0
    const existingVolumes = document?.volumes ?? []
    const id = allocateNextVolumeId(replacing ? [] : existingVolumes)
    const volume = draftToVolume(id, wholeDraft.volume)
    if (!volume) return
    const next: VolumeMapDocumentV1 = replacing
      ? {
          volumes: [volume],
          pacingPrinciples: [wholeDraft.pacing.trim()],
        }
      : {
          volumes: [...existingVolumes, volume],
          pacingPrinciples: hasPersistedPacing && document
            ? [...document.pacingPrinciples, wholeDraft.pacing.trim()]
            : [wholeDraft.pacing.trim()],
        }
    const ok = flushDocument(next, { whole: null })
    if (ok) {
      setFormatError(null)
      setActiveId(id)
    }
  }

  const startRebuild = (): void => {
    if (disabled) return
    markOpenDraft({
      whole: { volume: emptyVolumeDraft(), pacing: '' },
      volume: null,
      pacing: null,
      keyResult: null,
    })
  }

  const startAddVolume = (): void => {
    if (disabled) return
    if (requiresWholeDraft) {
      markOpenDraft({ whole: { volume: emptyVolumeDraft(), pacing: '' } })
      return
    }
    markOpenDraft({ volume: emptyVolumeDraft() })
  }

  const updatePacing = (index: number, value: string): void => {
    if (!document) return
    const pacingPrinciples = [...document.pacingPrinciples]
    pacingPrinciples[index] = value
    flushDocument({ ...document, pacingPrinciples })
  }

  const commitPacing = (): void => {
    if (!document || newPacingDraft === null || !newPacingDraft.trim()) return
    flushDocument(
      {
        ...document,
        pacingPrinciples: [...document.pacingPrinciples, newPacingDraft.trim()],
      },
      { pacing: null },
    )
  }

  const removePacing = (index: number): void => {
    if (!document || document.pacingPrinciples.length <= 1) return
    flushDocument({
      ...document,
      pacingPrinciples: document.pacingPrinciples.filter((_, i) => i !== index),
    })
  }

  const movePacing = (index: number, offset: -1 | 1): void => {
    if (!document) return
    const target = index + offset
    if (target < 0 || target >= document.pacingPrinciples.length) return
    const pacingPrinciples = [...document.pacingPrinciples]
    const [moved] = pacingPrinciples.splice(index, 1)
    if (!moved) return
    pacingPrinciples.splice(target, 0, moved)
    flushDocument({ ...document, pacingPrinciples })
  }

  const diagnosticList = diagnosticMessages(diagnostics)
  const showSource = Boolean(originalSource && (incomplete || isSectionFormatBlocked(formatSection)))

  // Semantic locate only — never fall back to raw source ranges.
  useEffect(() => {
    if (!scrollRequest || scrollRequest.nonce === handledScrollNonce.current) return
    handledScrollNonce.current = scrollRequest.nonce
    const issue = markerIssues.find((entry) => entry.id === scrollRequest.issueId)
    if (!issue || issue.section !== 'volumeMap') {
      setHighlightIssueId(null)
      return
    }
    const resolved = resolveSemanticIssueLocation(issue, raw)
    if (resolved.status !== 'available' || resolved.target.section !== 'volume_map') {
      setHighlightIssueId(null)
      return
    }
    if ('volumeId' in resolved.target) {
      activate(resolved.target.volumeId)
    }
    setHighlightIssueId(issue.id)
  }, [scrollRequest, markerIssues, raw, activate])

  useEffect(() => {
    if (!highlightIssueId) return
    const issue = markerIssues.find((entry) => entry.id === highlightIssueId)
    if (!issue) return
    const resolved = resolveSemanticIssueLocation(issue, raw)
    if (resolved.status !== 'available') return
    const root = rootRef.current
    if (!root) return
    const selector = semanticTargetSelector(resolved.target)
    if (!selector) return
    const el = root.querySelector<HTMLElement>(selector)
    if (!el) return
    el.classList.add('is-semantic-target')
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    return () => {
      el.classList.remove('is-semantic-target')
    }
  }, [highlightIssueId, activeId, markerIssues, raw, document])

  if (wholeDraft) {
    const volumeReady = draftToVolume('V000', wholeDraft.volume) !== null
    const ready = volumeReady && wholeDraft.pacing.trim().length > 0
    return (
      <div className="aw-volume-workshop">
        {showSource && originalSource ? (
          <details className="aw-format-source-ref">
            <summary>原始卷纲源文本（只读参考）</summary>
            <pre className="aw-format-source-pre">{originalSource}</pre>
          </details>
        ) : null}
        <div className="aw-volume-create" role="group" aria-label="重建卷纲">
          <strong className="aw-volume-rebuild-title">重建结构化卷纲</strong>
          <span className="aw-volume-format-hint">
            确认前不会写入草稿。需同时填完整卷与至少一条节奏原则。
          </span>
          {diagnosticList.length > 0 && (
            <ul className="aw-format-diagnostics" aria-label="格式诊断">
              {diagnosticList.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          )}
          <VolumeDraftFields
            draft={wholeDraft.volume}
            disabled={disabled}
            idPrefix="重建卷"
            onChange={(volume) => markOpenDraft({ whole: { ...wholeDraft, volume } })}
          />
          <Field label="节奏原则" wide>
            <input
              aria-label="重建卷纲 节奏原则"
              value={wholeDraft.pacing}
              disabled={disabled}
              onChange={(event) => markOpenDraft({
                whole: { ...wholeDraft, pacing: event.target.value },
              })}
            />
          </Field>
          <div className="aw-volume-create-actions">
            <button
              type="button"
              disabled={disabled}
              onClick={() => markOpenDraft({ whole: null })}
            >
              取消
            </button>
            <button
              type="button"
              disabled={disabled || !ready}
              onClick={commitWholeDraft}
            >
              确认重建并写入
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (formatError && !document) {
    return (
      <div className="aw-volume-workshop aw-volume-format-error" role="alert">
        <strong>卷纲格式待补全</strong>
        <span>{formatError}</span>
        <span className="aw-volume-format-hint">
          无法投影为结构化卷纲。不开放源文本编辑；可 Retry 整稿，或在编辑模式下从空结构重建。
        </span>
        {diagnosticList.length > 0 && (
          <ul className="aw-format-diagnostics" aria-label="格式诊断">
            {diagnosticList.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        )}
        {showSource && originalSource ? (
          <details className="aw-format-source-ref">
            <summary>原始卷纲源文本（只读参考）</summary>
            <pre className="aw-format-source-pre">{originalSource}</pre>
          </details>
        ) : null}
        {!disabled && (
          <button
            type="button"
            className="aw-volume-rebuild"
            onClick={startRebuild}
          >
            从空结构重建
          </button>
        )}
      </div>
    )
  }

  if (!document) {
    return (
      <div className="aw-volume-workshop aw-volume-format-error" role="alert">
        <strong>卷纲格式待补全</strong>
        <span>卷纲内容为空或无法解析。</span>
        {diagnosticList.length > 0 && (
          <ul className="aw-format-diagnostics" aria-label="格式诊断">
            {diagnosticList.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        )}
        {showSource && originalSource ? (
          <details className="aw-format-source-ref">
            <summary>原始卷纲源文本（只读参考）</summary>
            <pre className="aw-format-source-pre">{originalSource}</pre>
          </details>
        ) : null}
        {!disabled && (
          <button
            type="button"
            className="aw-volume-rebuild"
            onClick={startRebuild}
          >
            从空结构重建
          </button>
        )}
      </div>
    )
  }

  const newVolumeReady = newVolumeDraft ? draftToVolume('V000', newVolumeDraft) !== null : false

  return (
    <div className="aw-volume-workshop" ref={rootRef}>
      {(incomplete || diagnosticList.length > 0) && (
        <div className="aw-format-banner" role="status">
          <strong>卷纲格式待补全</strong>
          <span>确认必填字段后才会写入草稿；不开放源文本编辑。</span>
          {diagnosticList.length > 0 && (
            <ul className="aw-format-diagnostics" aria-label="格式诊断">
              {diagnosticList.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {showSource && originalSource ? (
        <details className="aw-format-source-ref">
          <summary>原始卷纲源文本（只读参考）</summary>
          <pre className="aw-format-source-pre">{originalSource}</pre>
        </details>
      ) : null}
      {volumes.length === 0 && !newVolumeDraft && (
        <div className="aw-volume-empty">
          <span>尚无卷次。添加第一卷（需同时具备节奏原则）以开始结构化编辑。</span>
        </div>
      )}

      {volumes.length > 0 && (
        <div className="aw-volume-map" data-editable={!disabled}>
          <div
            className="aw-volume-sequence"
            role="tablist"
            aria-label="卷纲卷次"
            ref={sequenceRef}
          >
            {volumes.map((volume, index) => {
              const isActive = volume.id === activeVolume?.id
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
                    <span className="aw-volume-index">{padOrdinal(index)}</span>
                    <span className="aw-volume-copy">
                      <strong>{volume.title || '未命名卷'}</strong>
                      {volume.theme && (
                        <span className="aw-volume-tone">{volume.theme}</span>
                      )}
                    </span>
                  </button>

                  {isActive && (
                    <div
                      className="aw-volume-card-body aw-volume-form-body"
                      role="tabpanel"
                      id={`aw-volume-panel-${volume.id}`}
                      aria-labelledby={`aw-volume-tab-${volume.id}`}
                    >
                      <div className="aw-volume-form-grid">
                        <Field label="ID">
                          <output aria-label={`${volume.id} ID`}>{volume.id}</output>
                        </Field>
                        <Field label="标题">
                          <input
                            aria-label={`${volume.id} 标题`}
                            data-semantic-field="title"
                            value={volume.title}
                            disabled={disabled}
                            required
                            onChange={(event) => {
                              updateVolume(volume.id, 'title', event.target.value)
                            }}
                          />
                        </Field>
                        <Field label="主题" wide>
                          <textarea
                            aria-label={`${volume.id} 主题`}
                            data-semantic-field="theme"
                            rows={2}
                            value={volume.theme}
                            disabled={disabled}
                            required
                            onChange={(event) => {
                              updateVolume(volume.id, 'theme', event.target.value)
                            }}
                          />
                        </Field>
                        <Field label="情绪弧" wide>
                          <textarea
                            aria-label={`${volume.id} 情绪弧`}
                            data-semantic-field="emotionalArc"
                            rows={2}
                            value={volume.emotionalArc}
                            disabled={disabled}
                            required
                            onChange={(event) => {
                              updateVolume(volume.id, 'emotionalArc', event.target.value)
                            }}
                          />
                        </Field>
                        <Field label="目标" wide>
                          <textarea
                            aria-label={`${volume.id} 目标`}
                            data-semantic-field="objective"
                            rows={2}
                            value={volume.objective}
                            disabled={disabled}
                            required
                            onChange={(event) => {
                              updateVolume(volume.id, 'objective', event.target.value)
                            }}
                          />
                        </Field>
                      </div>

                      <div className="aw-volume-list-block">
                        <div className="aw-volume-list-head">
                          <span>关键结果</span>
                          <button
                            type="button"
                            className="aw-volume-list-add"
                            disabled={disabled || newKeyResultDraft !== null}
                            onClick={() => markOpenDraft({
                              keyResult: { volumeId: volume.id, text: '' },
                            })}
                          >
                            <IconPlus size={11} /> 添加
                          </button>
                        </div>
                        <ol className="aw-volume-list">
                          {volume.keyResults.map((item, krIndex) => (
                            <li key={`${volume.id}-kr-${krIndex}`}>
                              <input
                                aria-label={`${volume.id} 关键结果 ${krIndex + 1}`}
                                data-semantic-list="keyResults"
                                data-semantic-index={krIndex}
                                value={item}
                                disabled={disabled}
                                onChange={(event) => updateKeyResult(
                                  volume.id,
                                  krIndex,
                                  event.target.value,
                                )}
                              />
                              <div className="aw-volume-list-actions">
                                <button
                                  type="button"
                                  aria-label={`上移 ${volume.id} 关键结果 ${krIndex + 1}`}
                                  disabled={disabled || krIndex === 0}
                                  onClick={() => moveKeyResult(volume.id, krIndex, -1)}
                                >
                                  <IconArrowUp size={11} />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`下移 ${volume.id} 关键结果 ${krIndex + 1}`}
                                  disabled={disabled || krIndex === volume.keyResults.length - 1}
                                  onClick={() => moveKeyResult(volume.id, krIndex, 1)}
                                >
                                  <IconArrowDown size={11} />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`删除 ${volume.id} 关键结果 ${krIndex + 1}`}
                                  disabled={disabled || volume.keyResults.length <= 1}
                                  onClick={() => removeKeyResult(volume.id, krIndex)}
                                >
                                  <IconTrash size={11} />
                                </button>
                              </div>
                            </li>
                          ))}
                        </ol>
                        {newKeyResultDraft?.volumeId === volume.id && (
                          <div className="aw-volume-pacing-create" role="group" aria-label="新关键结果">
                            <input
                              aria-label={`${volume.id} 新关键结果`}
                              autoFocus
                              value={newKeyResultDraft.text}
                              disabled={disabled}
                              onChange={(event) => markOpenDraft({
                                keyResult: {
                                  volumeId: volume.id,
                                  text: event.target.value,
                                },
                              })}
                            />
                            <div className="aw-volume-create-actions">
                              <button
                                type="button"
                                disabled={disabled}
                                onClick={() => markOpenDraft({ keyResult: null })}
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                disabled={disabled || !newKeyResultDraft.text.trim()}
                                onClick={commitKeyResultDraft}
                              >
                                确认添加
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="aw-volume-form-grid">
                        <Field label="桥接承诺" wide>
                          <textarea
                            aria-label={`${volume.id} 桥接承诺`}
                            data-semantic-field="bridgePromise"
                            rows={2}
                            value={volume.bridgePromise}
                            disabled={disabled}
                            required
                            onChange={(event) => {
                              updateVolume(volume.id, 'bridgePromise', event.target.value)
                            }}
                          />
                        </Field>
                        <Field label="不可逆事件" wide>
                          <textarea
                            aria-label={`${volume.id} 不可逆事件`}
                            data-semantic-field="irreversibleEvent"
                            rows={2}
                            value={volume.irreversibleEvent}
                            disabled={disabled}
                            required
                            onChange={(event) => {
                              updateVolume(volume.id, 'irreversibleEvent', event.target.value)
                            }}
                          />
                        </Field>
                      </div>

                      <div className="aw-volume-form-actions">
                        <button
                          type="button"
                          aria-label={`上移 ${volume.id}`}
                          disabled={disabled || index === 0}
                          onClick={() => moveVolume(index, -1)}
                        >
                          <IconArrowUp size={11} /> 上移卷
                        </button>
                        <button
                          type="button"
                          aria-label={`下移 ${volume.id}`}
                          disabled={disabled || index === volumes.length - 1}
                          onClick={() => moveVolume(index, 1)}
                        >
                          <IconArrowDown size={11} /> 下移卷
                        </button>
                        <button
                          type="button"
                          className="aw-volume-form-delete"
                          aria-label={`删除 ${volume.id}`}
                          disabled={disabled}
                          onClick={() => removeVolume(index)}
                        >
                          <IconTrash size={11} /> 删除卷
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        </div>
      )}

      {newVolumeDraft && hasPersistedPacing && (
        <div className="aw-volume-create" role="group" aria-label="新卷">
          <VolumeDraftFields
            draft={newVolumeDraft}
            disabled={disabled}
            idPrefix="新卷"
            onChange={(volume) => markOpenDraft({ volume })}
          />
          <div className="aw-volume-create-actions">
            <button
              type="button"
              disabled={disabled}
              onClick={() => markOpenDraft({ volume: null })}
            >
              取消
            </button>
            <button
              type="button"
              disabled={disabled || !newVolumeReady}
              onClick={commitNewVolume}
            >
              确认添加
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        className="aw-volume-add"
        disabled={disabled || newVolumeDraft !== null || wholeDraft !== null}
        onClick={startAddVolume}
      >
        <IconPlus size={11} /> 添加卷
      </button>

      <section className="aw-volume-pacing-card" aria-label="节奏原则">
        <div className="aw-volume-list-head">
          <span>节奏原则</span>
          <button
            type="button"
            className="aw-volume-list-add"
            disabled={disabled || newPacingDraft !== null || (!hasPersistedPacing && volumes.length === 0)}
            onClick={() => markOpenDraft({ pacing: '' })}
          >
            <IconPlus size={11} /> 添加
          </button>
        </div>
        {document.pacingPrinciples.length === 0 && newPacingDraft === null && (
          <span className="aw-volume-pacing-empty">
            尚无节奏原则。首次创建请用「添加卷」一并填写卷与节奏，确认后才会写入。
          </span>
        )}
        <ol className="aw-volume-list">
          {document.pacingPrinciples.map((item, index) => (
            <li key={`pacing-${index}`}>
              <input
                aria-label={`节奏原则 ${index + 1}`}
                data-semantic-list="pacingPrinciples"
                data-semantic-index={index}
                value={item}
                disabled={disabled}
                onChange={(event) => updatePacing(index, event.target.value)}
              />
              <div className="aw-volume-list-actions">
                <button
                  type="button"
                  aria-label={`上移节奏原则 ${index + 1}`}
                  disabled={disabled || index === 0}
                  onClick={() => movePacing(index, -1)}
                >
                  <IconArrowUp size={11} />
                </button>
                <button
                  type="button"
                  aria-label={`下移节奏原则 ${index + 1}`}
                  disabled={disabled || index === document.pacingPrinciples.length - 1}
                  onClick={() => movePacing(index, 1)}
                >
                  <IconArrowDown size={11} />
                </button>
                <button
                  type="button"
                  aria-label={`删除节奏原则 ${index + 1}`}
                  disabled={disabled || document.pacingPrinciples.length <= 1}
                  onClick={() => removePacing(index)}
                >
                  <IconTrash size={11} />
                </button>
              </div>
            </li>
          ))}
        </ol>
        {newPacingDraft !== null && (
          <div className="aw-volume-pacing-create">
            <input
              aria-label="新节奏原则"
              autoFocus
              value={newPacingDraft}
              disabled={disabled}
              onChange={(event) => markOpenDraft({ pacing: event.target.value })}
            />
            <div className="aw-volume-create-actions">
              <button
                type="button"
                disabled={disabled}
                onClick={() => markOpenDraft({ pacing: null })}
              >
                取消
              </button>
              <button
                type="button"
                disabled={disabled || !newPacingDraft.trim()}
                onClick={commitPacing}
              >
                确认添加
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
