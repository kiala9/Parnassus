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
  type VolumeMapDocumentV1,
  type VolumeMapVolumeV1,
} from '@muses/writing-formats'
import {
  IconArrowDown,
  IconArrowUp,
  IconPlus,
  IconTrash,
} from '../../icons'
import { centerElementLocally } from './local-scroll'

interface VolumeWorkshopEditorProps {
  raw: string
  onContentChange: (next: string) => void
  disabled: boolean
}

interface ParsedEditorVolumeMap {
  document: VolumeMapDocumentV1 | null
  error: string | null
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

function parseEditorVolumeMap(raw: string): ParsedEditorVolumeMap {
  if (!raw.trim()) {
    return { document: cloneDocument(EMPTY_DOCUMENT), error: null, needsCanonicalEmit: false }
  }

  const repaired = repairVolumeMapDocument(raw)
  if ((repaired.status === 'valid' || repaired.status === 'repaired') && repaired.document) {
    const canonical = trySerialize(repaired.document)
    return {
      document: cloneDocument(repaired.document),
      error: null,
      needsCanonicalEmit: canonical !== null && canonical !== raw,
    }
  }

  const adapted = adaptLegacyVolumeMap(raw)
  if (adapted.status === 'repaired' && adapted.document) {
    return {
      document: cloneDocument(adapted.document),
      error: null,
      needsCanonicalEmit: true,
    }
  }

  return {
    document: null,
    error:
      adapted.diagnostics[0]?.message
      ?? repaired.diagnostics[0]?.message
      ?? '卷纲格式无法解析',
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
}: VolumeWorkshopEditorProps) {
  const initial = parseEditorVolumeMap(raw)
  const [document, setDocument] = useState<VolumeMapDocumentV1 | null>(initial.document)
  const [formatError, setFormatError] = useState<string | null>(initial.error)
  const [needsCanonicalEmit, setNeedsCanonicalEmit] = useState(initial.needsCanonicalEmit)
  const [activeId, setActiveId] = useState<string | null>(initial.document?.volumes[0]?.id ?? null)
  const [focusIndex, setFocusIndex] = useState(0)
  const [newVolumeDraft, setNewVolumeDraft] = useState<NewVolumeDraft | null>(null)
  const [newPacingDraft, setNewPacingDraft] = useState<string | null>(null)
  const [newKeyResultDraft, setNewKeyResultDraft] = useState<{ volumeId: string; text: string } | null>(null)
  const [wholeDraft, setWholeDraft] = useState<WholeDocumentDraft | null>(null)
  const observedRawRef = useRef(raw)
  const canonicalizeSourceRef = useRef<string | null>(null)
  const sequenceRef = useRef<HTMLDivElement>(null)
  const cardRefs = useRef(new Map<string, HTMLElement>())
  const selectorRefs = useRef(new Map<string, HTMLButtonElement>())

  useEffect(() => {
    if (observedRawRef.current === raw) return
    observedRawRef.current = raw
    const parsed = parseEditorVolumeMap(raw)
    setDocument(parsed.document)
    setFormatError(parsed.error)
    setNeedsCanonicalEmit(parsed.needsCanonicalEmit)
    setNewVolumeDraft(null)
    setNewPacingDraft(null)
    setNewKeyResultDraft(null)
    setWholeDraft(null)
    setActiveId((current) => (
      current && parsed.document?.volumes.some((volume) => volume.id === current)
        ? current
        : parsed.document?.volumes[0]?.id ?? null
    ))
    setFocusIndex(0)
    canonicalizeSourceRef.current = null
  }, [raw])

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

  /** Persist only when serializer-valid. Never leave confirmed-but-unpersisted state. */
  const flushDocument = useCallback((next: VolumeMapDocumentV1): boolean => {
    const serialized = trySerialize(next)
    if (serialized === null) return false
    setDocument(next)
    setFormatError(null)
    setNeedsCanonicalEmit(false)
    observedRawRef.current = serialized
    onContentChange(serialized)
    return true
  }, [onContentChange])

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
    if (!document || !value.trim()) return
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
    const ok = flushDocument({
      ...document,
      volumes: document.volumes.map((volume) => (
        volume.id === newKeyResultDraft.volumeId
          ? { ...volume, keyResults: [...volume.keyResults, newKeyResultDraft.text.trim()] }
          : volume
      )),
    })
    if (ok) setNewKeyResultDraft(null)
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
    const ok = flushDocument({ ...document, volumes: volumesNext })
    if (!ok) return
    if (removed && newKeyResultDraft?.volumeId === removed.id) {
      setNewKeyResultDraft(null)
    }
    if (removed?.id === activeId) {
      setActiveId(volumesNext[Math.min(index, volumesNext.length - 1)]?.id ?? null)
    }
  }

  const commitNewVolume = (): void => {
    if (!document || !newVolumeDraft || !hasPersistedPacing) return
    const id = allocateNextVolumeId(document.volumes)
    const volume = draftToVolume(id, newVolumeDraft)
    if (!volume) return
    const ok = flushDocument({ ...document, volumes: [...document.volumes, volume] })
    if (ok) {
      setNewVolumeDraft(null)
      setActiveId(id)
    }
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
    const ok = flushDocument(next)
    if (ok) {
      setWholeDraft(null)
      setFormatError(null)
      setActiveId(id)
    }
  }

  const startRebuild = (): void => {
    if (disabled) return
    setWholeDraft({ volume: emptyVolumeDraft(), pacing: '' })
    setNewVolumeDraft(null)
    setNewPacingDraft(null)
    setNewKeyResultDraft(null)
  }

  const startAddVolume = (): void => {
    if (disabled) return
    if (requiresWholeDraft) {
      setWholeDraft({ volume: emptyVolumeDraft(), pacing: '' })
      return
    }
    setNewVolumeDraft(emptyVolumeDraft())
  }

  const updatePacing = (index: number, value: string): void => {
    if (!document || !value.trim()) return
    const pacingPrinciples = [...document.pacingPrinciples]
    pacingPrinciples[index] = value
    flushDocument({ ...document, pacingPrinciples })
  }

  const commitPacing = (): void => {
    if (!document || newPacingDraft === null || !newPacingDraft.trim()) return
    const ok = flushDocument({
      ...document,
      pacingPrinciples: [...document.pacingPrinciples, newPacingDraft.trim()],
    })
    if (ok) setNewPacingDraft(null)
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

  if (wholeDraft) {
    const volumeReady = draftToVolume('V000', wholeDraft.volume) !== null
    const ready = volumeReady && wholeDraft.pacing.trim().length > 0
    return (
      <div className="aw-volume-workshop">
        <div className="aw-volume-create" role="group" aria-label="重建卷纲">
          <strong className="aw-volume-rebuild-title">重建结构化卷纲</strong>
          <span className="aw-volume-format-hint">
            确认前不会写入草稿。需同时填完整卷与至少一条节奏原则。
          </span>
          <VolumeDraftFields
            draft={wholeDraft.volume}
            disabled={disabled}
            idPrefix="重建卷"
            onChange={(volume) => setWholeDraft({ ...wholeDraft, volume })}
          />
          <Field label="节奏原则" wide>
            <input
              aria-label="重建卷纲 节奏原则"
              value={wholeDraft.pacing}
              disabled={disabled}
              onChange={(event) => setWholeDraft({ ...wholeDraft, pacing: event.target.value })}
            />
          </Field>
          <div className="aw-volume-create-actions">
            <button
              type="button"
              disabled={disabled}
              onClick={() => setWholeDraft(null)}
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
    <div className="aw-volume-workshop">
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
                            value={volume.title}
                            disabled={disabled}
                            required
                            onChange={(event) => {
                              if (event.target.value.trim()) {
                                updateVolume(volume.id, 'title', event.target.value)
                              }
                            }}
                          />
                        </Field>
                        <Field label="主题" wide>
                          <textarea
                            aria-label={`${volume.id} 主题`}
                            rows={2}
                            value={volume.theme}
                            disabled={disabled}
                            required
                            onChange={(event) => {
                              if (event.target.value.trim()) {
                                updateVolume(volume.id, 'theme', event.target.value)
                              }
                            }}
                          />
                        </Field>
                        <Field label="情绪弧" wide>
                          <textarea
                            aria-label={`${volume.id} 情绪弧`}
                            rows={2}
                            value={volume.emotionalArc}
                            disabled={disabled}
                            required
                            onChange={(event) => {
                              if (event.target.value.trim()) {
                                updateVolume(volume.id, 'emotionalArc', event.target.value)
                              }
                            }}
                          />
                        </Field>
                        <Field label="目标" wide>
                          <textarea
                            aria-label={`${volume.id} 目标`}
                            rows={2}
                            value={volume.objective}
                            disabled={disabled}
                            required
                            onChange={(event) => {
                              if (event.target.value.trim()) {
                                updateVolume(volume.id, 'objective', event.target.value)
                              }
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
                            onClick={() => setNewKeyResultDraft({ volumeId: volume.id, text: '' })}
                          >
                            <IconPlus size={11} /> 添加
                          </button>
                        </div>
                        <ol className="aw-volume-list">
                          {volume.keyResults.map((item, krIndex) => (
                            <li key={`${volume.id}-kr-${krIndex}`}>
                              <input
                                aria-label={`${volume.id} 关键结果 ${krIndex + 1}`}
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
                              onChange={(event) => setNewKeyResultDraft({
                                volumeId: volume.id,
                                text: event.target.value,
                              })}
                            />
                            <div className="aw-volume-create-actions">
                              <button
                                type="button"
                                disabled={disabled}
                                onClick={() => setNewKeyResultDraft(null)}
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
                            rows={2}
                            value={volume.bridgePromise}
                            disabled={disabled}
                            required
                            onChange={(event) => {
                              if (event.target.value.trim()) {
                                updateVolume(volume.id, 'bridgePromise', event.target.value)
                              }
                            }}
                          />
                        </Field>
                        <Field label="不可逆事件" wide>
                          <textarea
                            aria-label={`${volume.id} 不可逆事件`}
                            rows={2}
                            value={volume.irreversibleEvent}
                            disabled={disabled}
                            required
                            onChange={(event) => {
                              if (event.target.value.trim()) {
                                updateVolume(volume.id, 'irreversibleEvent', event.target.value)
                              }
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
            onChange={setNewVolumeDraft}
          />
          <div className="aw-volume-create-actions">
            <button type="button" disabled={disabled} onClick={() => setNewVolumeDraft(null)}>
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
            onClick={() => setNewPacingDraft('')}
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
              onChange={(event) => setNewPacingDraft(event.target.value)}
            />
            <div className="aw-volume-create-actions">
              <button type="button" disabled={disabled} onClick={() => setNewPacingDraft(null)}>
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
