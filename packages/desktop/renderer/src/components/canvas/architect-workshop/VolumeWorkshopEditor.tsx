import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import {
  adaptLegacyVolumeMap,
  parseVolumeMapDocument,
  repairVolumeMapDocument,
  serializeVolumeMapDocument,
  stableContentHash,
  type BookBibleSectionFormatReport,
  type FormatDiagnostic,
  type VolumeMapDocumentV1,
  type VolumeMapVolumeV1,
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
  commentPresentation?: 'inline' | 'floating'
  floatingSection?: FloatingCommentSection
  renderIssueCard?: (issue: MarkerIssue) => ReactNode
  selectedIssueId?: string | null
  /** Rewrite owner is independent from visible/open marker annotations. */
  rewriteIssue?: MarkerIssue
  /** Active semantic rewrite — projects revised document into the body. */
  rewriteTarget?: SectionRewriteTarget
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

/** Sentinel id for the final § principles reel card. Not a real volume — it
 *  carries no volumeId and never serializes. Pacing semantic locate activates
 *  this card instead of fabricating a volume target. */
const PRINCIPLES_SENTINEL = '__principles__'

const VOLUME_MARK_CLASSES = [
  'aw-volume-mark',
  'aw-volume-mark-block',
  'aw-volume-mark-warn',
  'aw-volume-mark-info',
  'is-issue-selected',
  'is-semantic-target',
] as const

const SEVERITY_RANK: Record<MarkerIssue['severity'], number> = {
  block: 3,
  warn: 2,
  info: 1,
}

function clearVolumeMarkClasses(element: HTMLElement): void {
  element.classList.remove(...VOLUME_MARK_CLASSES)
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

function normalizeInlineListItem(value: string): string {
  return value.replace(/\r\n?|\n/gu, ' ')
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

type VolumeSemanticTarget = NonNullable<MarkerIssue['semanticTarget']>

function volumeSemanticValue(
  document: VolumeMapDocumentV1,
  target: VolumeSemanticTarget,
): string | null {
  if (target.section !== 'volume_map') return null
  if ('list' in target && target.list === 'pacingPrinciples') {
    return document.pacingPrinciples[target.index] ?? null
  }
  if (!('volumeId' in target)) return null
  const volume = document.volumes.find((row) => row.id === target.volumeId)
  if (!volume) return null
  if ('list' in target && target.list === 'keyResults') {
    return volume.keyResults[target.index] ?? null
  }
  if ('field' in target) {
    const value = volume[target.field]
    return typeof value === 'string' ? value : null
  }
  return null
}

function semanticTargetMatchesField(
  target: VolumeSemanticTarget,
  volumeId: string,
  field: string,
): boolean {
  return (
    target.section === 'volume_map'
    && 'field' in target
    && target.volumeId === volumeId
    && target.field === field
  )
}

function semanticTargetMatchesKeyResult(
  target: VolumeSemanticTarget,
  volumeId: string,
  index: number,
): boolean {
  return (
    target.section === 'volume_map'
    && 'list' in target
    && target.list === 'keyResults'
    && target.volumeId === volumeId
    && target.index === index
  )
}

function semanticTargetMatchesPacing(
  target: VolumeSemanticTarget,
  index: number,
): boolean {
  return (
    target.section === 'volume_map'
    && 'list' in target
    && target.list === 'pacingPrinciples'
    && target.index === index
  )
}

function VolumeFieldRewriteHost({
  rewriteTarget,
  originalText,
  candidateText,
}: {
  rewriteTarget: SectionRewriteTarget
  originalText: string
  candidateText: string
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
    return (
      <>
        {localized.slot.view === 'old' ? originalText : candidateText}
      </>
    )
  }
  return <RewriteCoverView target={localized} trace={trace} />
}

type VolumeRewritePaint = {
  semanticTarget: VolumeSemanticTarget
  originalText: string
  candidateText: string
  rewriteTarget: SectionRewriteTarget
}

function paintVolumeValue(
  paint: VolumeRewritePaint | null | undefined,
  matches: boolean,
  text: string,
): ReactNode {
  if (!paint || !matches) return text
  return (
    <VolumeFieldRewriteHost
      rewriteTarget={paint.rewriteTarget}
      originalText={paint.originalText}
      candidateText={paint.candidateText}
    />
  )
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

/** Shared read/edit volume panel — same visual hierarchy (inline WYSIWYG).
 *  Read mode takes its identity from the reel spine; edit mode retains the
 *  title/id header because the title still needs a writable field. Narrative
 *  metadata lives in the scrollable body and every semantic field has one anchor. */
function VolumeInlinePanel({
  volume,
  index,
  volumeCount,
  disabled,
  newKeyResultDraft,
  rewritePaint,
  onUpdateField,
  onUpdateKeyResult,
  onMoveKeyResult,
  onRemoveKeyResult,
  onStartKeyResultDraft,
  onChangeKeyResultDraft,
  onCancelKeyResultDraft,
  onCommitKeyResultDraft,
  onMoveVolume,
  onRemoveVolume,
}: {
  volume: VolumeMapVolumeV1
  index: number
  volumeCount: number
  disabled: boolean
  newKeyResultDraft: { volumeId: string; text: string } | null
  rewritePaint?: VolumeRewritePaint | null
  onUpdateField: <K extends keyof VolumeMapVolumeV1>(
    field: K,
    value: VolumeMapVolumeV1[K],
  ) => void
  onUpdateKeyResult: (krIndex: number, value: string) => void
  onMoveKeyResult: (krIndex: number, offset: -1 | 1) => void
  onRemoveKeyResult: (krIndex: number) => void
  onStartKeyResultDraft: () => void
  onChangeKeyResultDraft: (text: string) => void
  onCancelKeyResultDraft: () => void
  onCommitKeyResultDraft: () => void
  onMoveVolume: (offset: -1 | 1) => void
  onRemoveVolume: () => void
}) {
  const editing = !disabled
  const draftOpen = newKeyResultDraft?.volumeId === volume.id
  const paint = editing ? null : (rewritePaint ?? null)

  return (
    <>
      {editing ? (
        <header className="aw-volume-panel-head">
          <span className="aw-volume-heading">
            <input
              className="aw-volume-inline-title"
              aria-label={`${volume.id} 标题`}
              data-semantic-field="title"
              value={volume.title}
              required
              onChange={(event) => onUpdateField('title', event.target.value)}
            />
          </span>
          <span className="aw-volume-tone">{volume.id}</span>
        </header>
      ) : null}
      <div className="aw-volume-panel-body">
        <div className="aw-volume-context">
          <div className="aw-volume-block-group" data-kind="theme">
            <span className="aw-volume-label">Theme</span>
            {editing ? (
              <textarea
                className="aw-volume-inline-block aw-volume-context-value aw-volume-autosize"
                aria-label={`${volume.id} 主题`}
                data-semantic-field="theme"
                rows={2}
                value={volume.theme}
                required
                onChange={(event) => onUpdateField('theme', event.target.value)}
              />
            ) : (
              <p className="aw-volume-context-value" data-semantic-field="theme">
                {paintVolumeValue(
                  paint,
                  Boolean(
                    paint && semanticTargetMatchesField(paint.semanticTarget, volume.id, 'theme'),
                  ),
                  volume.theme || '—',
                )}
              </p>
            )}
          </div>
          <div className="aw-volume-block-group" data-kind="emotionalArc">
            <span className="aw-volume-label">Emotional Arc</span>
            {editing ? (
              <textarea
                className="aw-volume-inline-block aw-volume-context-value aw-volume-autosize"
                aria-label={`${volume.id} 情绪弧`}
                data-semantic-field="emotionalArc"
                rows={2}
                value={volume.emotionalArc}
                required
                onChange={(event) => onUpdateField('emotionalArc', event.target.value)}
              />
            ) : (
              <p className="aw-volume-context-value" data-semantic-field="emotionalArc">
                {paintVolumeValue(
                  paint,
                  Boolean(
                    paint
                    && semanticTargetMatchesField(paint.semanticTarget, volume.id, 'emotionalArc')
                  ),
                  volume.emotionalArc || '—',
                )}
              </p>
            )}
          </div>
        </div>
        <div className="aw-volume-block-group" data-kind="objective">
          <span className="aw-volume-label">Objective</span>
          {editing ? (
            <textarea
              className="aw-volume-inline-block aw-volume-objective aw-volume-autosize"
              aria-label={`${volume.id} 目标`}
              data-semantic-field="objective"
              rows={2}
              value={volume.objective}
              required
              onChange={(event) => onUpdateField('objective', event.target.value)}
            />
          ) : (
            <p className="aw-volume-objective" data-semantic-field="objective">
              {paintVolumeValue(
                paint,
                Boolean(
                  paint && semanticTargetMatchesField(paint.semanticTarget, volume.id, 'objective'),
                ),
                volume.objective,
              )}
            </p>
          )}
        </div>
        <div className="aw-volume-block-group" data-kind="keyResults">
          <div className="aw-volume-list-head">
            <span className="aw-volume-label">Key Results</span>
            {editing ? (
              <button
                type="button"
                className="aw-volume-list-add"
                disabled={newKeyResultDraft !== null}
                onClick={onStartKeyResultDraft}
              >
                <IconPlus size={11} /> 添加
              </button>
            ) : null}
          </div>
          {editing ? (
            <ol className="aw-volume-list">
              {volume.keyResults.map((item, krIndex) => (
                <li key={`${volume.id}-kr-${krIndex}`}>
                  <b className="aw-volume-kr-index">{`KR${krIndex + 1}`}</b>
                  <textarea
                    className="aw-volume-inline-kr aw-volume-autosize"
                    aria-label={`${volume.id} 关键结果 ${krIndex + 1}`}
                    data-semantic-list="keyResults"
                    data-semantic-index={krIndex}
                    rows={1}
                    value={item}
                    onChange={(event) => onUpdateKeyResult(
                      krIndex,
                      normalizeInlineListItem(event.target.value),
                    )}
                  />
                  <div className="aw-volume-list-actions">
                    <button
                      type="button"
                      aria-label={`上移 ${volume.id} 关键结果 ${krIndex + 1}`}
                      disabled={krIndex === 0}
                      onClick={() => onMoveKeyResult(krIndex, -1)}
                    >
                      <IconArrowUp size={11} />
                    </button>
                    <button
                      type="button"
                      aria-label={`下移 ${volume.id} 关键结果 ${krIndex + 1}`}
                      disabled={krIndex === volume.keyResults.length - 1}
                      onClick={() => onMoveKeyResult(krIndex, 1)}
                    >
                      <IconArrowDown size={11} />
                    </button>
                    <button
                      type="button"
                      aria-label={`删除 ${volume.id} 关键结果 ${krIndex + 1}`}
                      disabled={volume.keyResults.length <= 1}
                      onClick={() => onRemoveKeyResult(krIndex)}
                    >
                      <IconTrash size={11} />
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <div className="aw-volume-krs">
              {volume.keyResults.map((item, krIndex) => (
                <span
                  key={`kr-${krIndex}`}
                  className="aw-volume-kr"
                  data-semantic-list="keyResults"
                  data-semantic-index={krIndex}
                >
                  <b>{`KR${krIndex + 1}`}</b>
                  <span>
                    {paintVolumeValue(
                      paint,
                      Boolean(
                        paint
                        && semanticTargetMatchesKeyResult(
                          paint.semanticTarget,
                          volume.id,
                          krIndex,
                        ),
                      ),
                      item,
                    )}
                  </span>
                </span>
              ))}
            </div>
          )}
          {editing && draftOpen && newKeyResultDraft ? (
            <div className="aw-volume-pacing-create" role="group" aria-label="新关键结果">
              <textarea
                className="aw-volume-autosize"
                aria-label={`${volume.id} 新关键结果`}
                autoFocus
                rows={1}
                value={newKeyResultDraft.text}
                onChange={(event) => onChangeKeyResultDraft(
                  normalizeInlineListItem(event.target.value),
                )}
              />
              <div className="aw-volume-create-actions">
                <button type="button" onClick={onCancelKeyResultDraft}>取消</button>
                <button
                  type="button"
                  disabled={!newKeyResultDraft.text.trim()}
                  onClick={onCommitKeyResultDraft}
                >
                  确认添加
                </button>
              </div>
            </div>
          ) : null}
        </div>
        <div className="aw-volume-facts">
          <div className="aw-volume-fact">
            <span className="aw-volume-label">卷间承诺</span>
            {editing ? (
              <textarea
                className="aw-volume-inline-block aw-volume-autosize"
                aria-label={`${volume.id} 桥接承诺`}
                data-semantic-field="bridgePromise"
                rows={2}
                value={volume.bridgePromise}
                required
                onChange={(event) => onUpdateField('bridgePromise', event.target.value)}
              />
            ) : (
              <p data-semantic-field="bridgePromise">
                {paintVolumeValue(
                  paint,
                  Boolean(
                    paint
                    && semanticTargetMatchesField(paint.semanticTarget, volume.id, 'bridgePromise'),
                  ),
                  volume.bridgePromise || '—',
                )}
              </p>
            )}
          </div>
          <div className="aw-volume-fact" data-kind="irreversible">
            <span className="aw-volume-label">不可逆事件</span>
            {editing ? (
              <textarea
                className="aw-volume-inline-block aw-volume-autosize"
                aria-label={`${volume.id} 不可逆事件`}
                data-semantic-field="irreversibleEvent"
                rows={2}
                value={volume.irreversibleEvent}
                required
                onChange={(event) => onUpdateField('irreversibleEvent', event.target.value)}
              />
            ) : (
              <p data-semantic-field="irreversibleEvent">
                {paintVolumeValue(
                  paint,
                  Boolean(
                    paint
                    && semanticTargetMatchesField(
                      paint.semanticTarget,
                      volume.id,
                      'irreversibleEvent',
                    ),
                  ),
                  volume.irreversibleEvent || '—',
                )}
              </p>
            )}
          </div>
        </div>
        {editing ? (
          <div className="aw-volume-form-actions">
            <button
              type="button"
              aria-label={`上移 ${volume.id}`}
              disabled={index === 0}
              onClick={() => onMoveVolume(-1)}
            >
              <IconArrowUp size={11} /> 上移卷
            </button>
            <button
              type="button"
              aria-label={`下移 ${volume.id}`}
              disabled={index === volumeCount - 1}
              onClick={() => onMoveVolume(1)}
            >
              <IconArrowDown size={11} /> 下移卷
            </button>
            <button
              type="button"
              className="aw-volume-form-delete"
              aria-label={`删除 ${volume.id}`}
              onClick={onRemoveVolume}
            >
              <IconTrash size={11} /> 删除卷
            </button>
          </div>
        ) : null}
      </div>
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
  commentPresentation = 'inline',
  floatingSection,
  renderIssueCard,
  selectedIssueId,
  rewriteIssue,
  rewriteTarget,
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
  const reelDragRef = useRef<{
    pointerId: number
    startX: number
    startScrollLeft: number
    moved: boolean
  } | null>(null)
  const cardRefs = useRef(new Map<string, HTMLElement>())
  const selectorRefs = useRef(new Map<string, HTMLButtonElement>())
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

  const rewriteProjection = useMemo(() => {
    if (!rewriteTarget || !document) {
      return {
        displayDocument: document,
        paint: null as VolumeRewritePaint | null,
      }
    }
    const revisedSource = applySectionRevisionChanges(raw, rewriteTarget.slot.changes)
    if (revisedSource === null) {
      return { displayDocument: document, paint: null }
    }
    let revisedDocument: VolumeMapDocumentV1
    try {
      // Strict canonical parse only — tolerant repair must not show a fake candidate.
      revisedDocument = cloneDocument(parseVolumeMapDocument(revisedSource).document)
    } catch {
      return { displayDocument: document, paint: null }
    }
    const issue = rewriteIssue?.id === rewriteTarget.slot.issueId
      ? rewriteIssue
      : markerIssues.find((entry) => entry.id === rewriteTarget.slot.issueId)
    if (!issue || issue.section !== 'volumeMap') {
      return { displayDocument: document, paint: null }
    }
    const resolved = resolveSemanticIssueLocation(issue, raw)
    if (resolved.status !== 'available' || resolved.target.section !== 'volume_map') {
      return { displayDocument: document, paint: null }
    }
    const originalText = volumeSemanticValue(document, resolved.target)
    const candidateText = volumeSemanticValue(revisedDocument, resolved.target)
    if (originalText === null || candidateText === null) {
      return { displayDocument: document, paint: null }
    }
    return {
      displayDocument:
        rewriteTarget.slot.view === 'old' ? document : revisedDocument,
      paint: {
        semanticTarget: resolved.target,
        originalText,
        candidateText,
        rewriteTarget,
      },
    }
  }, [rewriteTarget, document, raw, markerIssues, rewriteIssue])

  const displayDocument = rewriteProjection.displayDocument
  const rewritePaint = rewriteProjection.paint
  const volumes = displayDocument?.volumes ?? []
  const reelKeys = [
    ...volumes.map((volume) => volume.id),
    ...(displayDocument ? [PRINCIPLES_SENTINEL] : []),
  ]
  const reelOrderKey = reelKeys.join('|')
  const activeIsPrinciples = activeId === PRINCIPLES_SENTINEL
  const activeVolume = activeIsPrinciples
    ? null
    : volumes.find((volume) => volume.id === activeId) ?? volumes[0] ?? null
  const activeReelIndex = Math.max(0, reelKeys.indexOf(activeId ?? ''))
  const hasPersistedPacing = (document?.pacingPrinciples.length ?? 0) > 0
  const requiresWholeDraft = !document || !hasPersistedPacing
  const displayPacingPrinciples = displayDocument?.pacingPrinciples ?? []

  useEffect(() => {
    const index = reelKeys.indexOf(activeId ?? '')
    if (index === -1) {
      setActiveId(volumes[0]?.id ?? (displayDocument ? PRINCIPLES_SENTINEL : null))
      setFocusIndex(0)
      return
    }
    setFocusIndex((previous) => (previous >= reelKeys.length ? index : previous))
  }, [volumes, activeId, displayDocument, reelKeys.length])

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

  // Selection only — post-expand centering lives in the activeId effect below
  // so it tracks the expanded card width via rAF + ResizeObserver.
  const activate = useCallback((id: string) => {
    setActiveId(id)
    const keys = [
      ...volumes.map((volume) => volume.id),
      ...(displayDocument ? [PRINCIPLES_SENTINEL] : []),
    ]
    const index = keys.indexOf(id)
    if (index >= 0) setFocusIndex(index)
  }, [volumes, displayDocument])

  const onReelPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.pointerType === 'touch') return
    const target = event.target as HTMLElement
    if (
      target.closest(
        'button, input, textarea, select, a, [contenteditable="true"], .aw-volume-panel',
      )
    ) {
      return
    }
    const reel = event.currentTarget
    const bounds = reel.getBoundingClientRect()
    // Preserve the native scrollbar thumb as a first-class control.
    if (event.clientY >= bounds.bottom - 10) return
    reelDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: reel.scrollLeft,
      moved: false,
    }
    reel.setPointerCapture?.(event.pointerId)
  }, [])

  const onReelPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = reelDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const delta = event.clientX - drag.startX
    if (!drag.moved && Math.abs(delta) < 4) return
    drag.moved = true
    event.currentTarget.classList.add('is-dragging')
    event.currentTarget.scrollLeft = drag.startScrollLeft - delta
    event.preventDefault()
  }, [])

  const finishReelDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = reelDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.currentTarget.classList.remove('is-dragging')
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    reelDragRef.current = null
  }, [])

  useEffect(() => {
    if (!rewritePaint) return
    const target = rewritePaint.semanticTarget
    if ('list' in target && target.list === 'pacingPrinciples') {
      activate(PRINCIPLES_SENTINEL)
      return
    }
    if ('volumeId' in target) {
      activate(target.volumeId)
    }
  }, [rewritePaint, activate])

  useEffect(() => {
    if (!activeId) return
    const sequence = sequenceRef.current
    const card = cardRefs.current.get(activeId)
    if (!sequence || !card) return

    let raf = 0
    const center = () => {
      raf = 0
      centerElementLocally(sequence, card, 'horizontal')
    }
    const schedule = () => {
      if (raf !== 0) return
      raf = requestAnimationFrame(center)
    }

    schedule()
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    observer?.observe(card)
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target === card) schedule()
    }
    card.addEventListener('transitionend', onTransitionEnd)
    return () => {
      if (raf !== 0) cancelAnimationFrame(raf)
      observer?.disconnect()
      card.removeEventListener('transitionend', onTransitionEnd)
    }
  }, [activeId, reelOrderKey])

  const onSelectorKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
      event.preventDefault()
      const next =
        event.key === 'ArrowRight'
          ? Math.min(index + 1, reelKeys.length - 1)
          : Math.max(index - 1, 0)
      if (next === index) return
      const targetKey = reelKeys[next]
      if (!targetKey) return
      activate(targetKey)
      selectorRefs.current.get(targetKey)?.focus()
    },
    [reelKeys, activate],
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
    if ('list' in resolved.target && resolved.target.list === 'pacingPrinciples') {
      activate(PRINCIPLES_SENTINEL)
    } else if ('volumeId' in resolved.target) {
      activate(resolved.target.volumeId)
    }
    setHighlightIssueId(issue.id)
  }, [scrollRequest, markerIssues, raw, activate])

  useEffect(() => {
    // Controlled selection owns persistent highlight. Explicit null must clear
    // the scroll-latch residue; undefined keeps the direct-test fallback.
    if (selectedIssueId === undefined) return
    setHighlightIssueId(null)
  }, [selectedIssueId])

  useEffect(() => {
    // Uncontrolled fallback only — scroll latch → is-semantic-target.
    if (selectedIssueId !== undefined) return
    if (!highlightIssueId) return
    const issue = markerIssues.find((entry) => entry.id === highlightIssueId)
    if (!issue) return
    const resolved = resolveSemanticIssueLocation(issue, raw)
    if (resolved.status !== 'available') return
    const root = rootRef.current
    if (!root) return
    const selector = semanticTargetSelector(resolved.target)
    if (!selector) return
    let attempts = 8
    let raf = 0
    const locate = () => {
      raf = 0
      const el = root.querySelector<HTMLElement>(selector)
      if (!el) {
        if (attempts > 0) {
          attempts -= 1
          raf = requestCommentFrame(locate)
        }
        return
      }
      el.classList.add('is-semantic-target')
      if (el.getClientRects().length === 0) {
        if (attempts > 0) {
          attempts -= 1
          raf = requestCommentFrame(locate)
        }
        return
      }
      const owner =
        el.closest<HTMLElement>('.aw-volume-panel-body, .aw-volume-principle-body')
      if (owner) centerElementLocally(owner, el, 'vertical')
    }
    locate()
    return () => {
      cancelCommentFrame(raf)
      const el = root.querySelector<HTMLElement>(selector)
      el?.classList.remove('is-semantic-target')
    }
  }, [highlightIssueId, activeId, markerIssues, raw, document, selectedIssueId])

  // Floating severity marks + selected highlight (layout-neutral, StoryFrame-aligned).
  useEffect(() => {
    if (!floatingEnabled) return
    const root = rootRef.current
    if (!root) return
    const marked = Array.from(
      root.querySelectorAll<HTMLElement>(
        '.aw-volume-mark, .is-issue-selected, .is-semantic-target',
      ),
    )
    for (const element of marked) clearVolumeMarkClasses(element)

    type MarkBucket = {
      severity: MarkerIssue['severity']
      issueIds: string[]
    }
    const buckets = new Map<string, MarkBucket>()
    for (const issue of markerIssues) {
      if (issue.section !== 'volumeMap') continue
      const resolved = resolveSemanticIssueLocation(issue, raw)
      if (resolved.status !== 'available') continue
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
      el.classList.add('aw-volume-mark', `aw-volume-mark-${bucket.severity}`)
      el.dataset.commentIssueIds = bucket.issueIds.join(' ')
    }

    // Controlled selection: string applies; explicit null clears (already wiped above).
    if (typeof selectedIssueId === 'string') {
      const selected = markerIssues.find((entry) => entry.id === selectedIssueId)
      if (selected) {
        const resolved = resolveSemanticIssueLocation(selected, raw)
        if (resolved.status === 'available') {
          const selector = semanticTargetSelector(resolved.target)
          const el = selector ? root.querySelector<HTMLElement>(selector) : null
          el?.classList.add('is-issue-selected')
        }
      }
    }

    return () => {
      const stale = Array.from(
        root.querySelectorAll<HTMLElement>(
          '.aw-volume-mark, .is-issue-selected, .is-semantic-target',
        ),
      )
      for (const element of stale) clearVolumeMarkClasses(element)
    }
  }, [floatingEnabled, markerIssues, raw, document, activeId, selectedIssueId])

  // Register floating anchors via semantic targets only (fail-closed).
  useEffect(() => {
    if (!floatingEnabled || !floatingSection || !commentOverlay) return
    const cleanups = markerIssues.flatMap((issue) => {
      if (issue.section !== 'volumeMap') return []
      const resolved = resolveSemanticIssueLocation(issue, raw)
      if (resolved.status !== 'available' || resolved.target.section !== 'volume_map') {
        return []
      }
      const target = resolved.target
      const selector = semanticTargetSelector(target)
      if (!selector) return []

      const activateForTarget = () => {
        if ('list' in target && target.list === 'pacingPrinciples') {
          activate(PRINCIPLES_SENTINEL)
        } else if ('volumeId' in target) {
          activate(target.volumeId)
        }
      }

      const findTargetElement = (): HTMLElement | null => {
        const root = rootRef.current
        if (!root) return null
        return root.querySelector<HTMLElement>(selector)
      }

      const findScrollOwner = (): HTMLElement | null => {
        const el = findTargetElement()
        if (el) {
          const panel = el.closest<HTMLElement>(
            '.aw-volume-panel-body, .aw-volume-principle-body',
          )
          if (panel) return panel
        }
        const root = rootRef.current
        if (!root) return null
        if ('list' in target && target.list === 'pacingPrinciples') {
          return root.querySelector<HTMLElement>(
            '[data-volume-kind="principles"] .aw-volume-principle-body',
          )
        }
        if ('volumeId' in target) {
          return root.querySelector<HTMLElement>(
            `[data-volume-id="${target.volumeId}"] .aw-volume-panel-body`,
          )
        }
        return null
      }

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
            activateForTarget()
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
    activate,
    commentOverlay,
    floatingEnabled,
    floatingSection,
    markerIssues,
    raw,
  ])

  // Delegated hover opens floating cards; multi-issue same target keeps all hits.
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
        if (issue.section !== 'volumeMap') continue
        const resolved = resolveSemanticIssueLocation(issue, rawRef.current)
        if (resolved.status !== 'available') continue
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
        // enterAnchor is idempotent while a card is visible. Calling it for a
        // continuing hit also lets a placement failure recover on the next
        // pointer move after the local geometry gains enough space.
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
          <div className="aw-volume-deck">
            <div className="aw-volume-reel-head">
              <div className="aw-volume-reel-kicker">
                卷轨 · <span>{volumes.length} 卷</span>
              </div>
              <div className="aw-volume-reel-controls">
                <div className="aw-volume-reel-state" aria-live="polite">
                  <span>ACTIVE</span>
                  <b>
                    {String(activeReelIndex + 1).padStart(2, '0')} / {String(reelKeys.length).padStart(2, '0')}
                  </b>
                </div>
                <div className="aw-volume-reel-nav" aria-label="切换卷卡">
                  <button
                    type="button"
                    className="aw-volume-nav-prev"
                    aria-label="上一张卷卡"
                    disabled={activeReelIndex === 0}
                    onClick={() => {
                      const key = reelKeys[activeReelIndex - 1]
                      if (key) activate(key)
                    }}
                  >
                    <IconChevronRight size={10} />
                  </button>
                  <button
                    type="button"
                    aria-label="下一张卷卡"
                    disabled={activeReelIndex === reelKeys.length - 1}
                    onClick={() => {
                      const key = reelKeys[activeReelIndex + 1]
                      if (key) activate(key)
                    }}
                  >
                    <IconChevronRight size={10} />
                  </button>
                </div>
                {!disabled ? (
                  <button
                    type="button"
                    className="aw-volume-add"
                    disabled={newVolumeDraft !== null || wholeDraft !== null}
                    onClick={startAddVolume}
                  >
                    <IconPlus size={11} /> 添加卷
                  </button>
                ) : null}
              </div>
            </div>
            <div
              className="aw-volume-sequence aw-volume-reel"
              role="tablist"
              aria-label="卷纲卷卡"
              ref={sequenceRef}
              onPointerDown={onReelPointerDown}
              onPointerMove={onReelPointerMove}
              onPointerUp={finishReelDrag}
              onPointerCancel={finishReelDrag}
            >
            {volumes.map((volume, index) => {
              const isActive = volume.id === activeVolume?.id
              const progress = `${Math.round(((index + 1) / volumes.length) * 100)}%`
              return (
                <article
                  key={volume.id}
                  className={isActive ? 'aw-volume-card is-active' : 'aw-volume-card'}
                  data-volume-id={volume.id}
                  data-volume-kind="volume"
                  role="none"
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
                    aria-expanded={isActive}
                    aria-controls={`aw-volume-panel-${volume.id}`}
                    tabIndex={focusIndex === index ? 0 : -1}
                    ref={(node) => {
                      if (node) selectorRefs.current.set(volume.id, node)
                      else selectorRefs.current.delete(volume.id)
                    }}
                    onClick={() => activate(volume.id)}
                    onKeyDown={(event) => onSelectorKeyDown(event, index)}
                    onFocus={() => setFocusIndex(index)}
                  >
                    <span className="aw-volume-selector-index">{padOrdinal(index)}</span>
                    <span className="aw-volume-selector-rule" />
                    <strong
                      className="aw-volume-selector-title"
                      data-semantic-field={disabled ? 'title' : undefined}
                    >
                      {volume.title || '未命名卷'}
                    </strong>
                    <span className="aw-volume-selector-meta">{volume.id}</span>
                    <span className="aw-volume-selector-meter"><i style={{ width: progress }} /></span>
                  </button>

                  <section
                    className="aw-volume-panel"
                    role="tabpanel"
                    id={`aw-volume-panel-${volume.id}`}
                    aria-labelledby={`aw-volume-tab-${volume.id}`}
                    hidden={!isActive}
                  >
                    <VolumeInlinePanel
                      volume={volume}
                      index={index}
                      volumeCount={volumes.length}
                      disabled={disabled}
                      newKeyResultDraft={newKeyResultDraft}
                      rewritePaint={rewritePaint}
                      onUpdateField={(field, value) => updateVolume(volume.id, field, value)}
                      onUpdateKeyResult={(krIndex, value) => updateKeyResult(volume.id, krIndex, value)}
                      onMoveKeyResult={(krIndex, offset) => moveKeyResult(volume.id, krIndex, offset)}
                      onRemoveKeyResult={(krIndex) => removeKeyResult(volume.id, krIndex)}
                      onStartKeyResultDraft={() => markOpenDraft({
                        keyResult: { volumeId: volume.id, text: '' },
                      })}
                      onChangeKeyResultDraft={(text) => markOpenDraft({
                        keyResult: { volumeId: volume.id, text },
                      })}
                      onCancelKeyResultDraft={() => markOpenDraft({ keyResult: null })}
                      onCommitKeyResultDraft={commitKeyResultDraft}
                      onMoveVolume={(offset) => moveVolume(index, offset)}
                      onRemoveVolume={() => removeVolume(index)}
                    />
                  </section>
                </article>
              )
            })}
            <article
              className={activeIsPrinciples ? 'aw-volume-card is-active' : 'aw-volume-card'}
              data-volume-kind="principles"
              role="none"
              ref={(node) => {
                if (node) cardRefs.current.set(PRINCIPLES_SENTINEL, node)
                else cardRefs.current.delete(PRINCIPLES_SENTINEL)
              }}
            >
              <button
                type="button"
                className="aw-volume-selector"
                role="tab"
                id="aw-volume-tab-principles"
                aria-selected={activeIsPrinciples}
                aria-expanded={activeIsPrinciples}
                aria-controls="aw-volume-panel-principles"
                tabIndex={focusIndex === volumes.length ? 0 : -1}
                ref={(node) => {
                  if (node) selectorRefs.current.set(PRINCIPLES_SENTINEL, node)
                  else selectorRefs.current.delete(PRINCIPLES_SENTINEL)
                }}
                onClick={() => activate(PRINCIPLES_SENTINEL)}
                onKeyDown={(event) => onSelectorKeyDown(event, volumes.length)}
                onFocus={() => setFocusIndex(volumes.length)}
              >
                <span className="aw-volume-selector-index">§</span>
                <span className="aw-volume-selector-rule" />
                <strong className="aw-volume-selector-title">节奏原则</strong>
                <span className="aw-volume-selector-meta">
                  {displayPacingPrinciples.length} RULES
                </span>
                <span className="aw-volume-selector-meter"><i style={{ width: '100%' }} /></span>
              </button>
              <section
                className="aw-volume-panel"
                id="aw-volume-panel-principles"
                role="tabpanel"
                aria-labelledby="aw-volume-tab-principles"
                hidden={!activeIsPrinciples}
              >
                  <header className="aw-volume-panel-head">
                    <span className="aw-volume-heading">
                      <strong>全局节奏原则</strong>
                    </span>
                    <span className="aw-volume-tone">GLOBAL</span>
                  </header>
                  <div className="aw-volume-principle-body">
                    {/* Same label + value block vocabulary as ordinary volume Theme/Arc fields. */}
                    <div className="aw-volume-block-group" data-kind="scope">
                      <span className="aw-volume-label">Scope</span>
                      <p className="aw-volume-context-value">
                        不归属于任一卷 · 作用于整部结构
                      </p>
                    </div>
                    <p className="aw-volume-principle-intro">
                      卷卡轨道的末张全局卡；切换到这里时，不再重复任何单卷信息。
                    </p>
                    {disabled ? (
                      <ol className="aw-volume-principle-list">
                        {displayPacingPrinciples.map((item, index) => (
                          <li
                            key={`pacing-read-${index}`}
                            data-semantic-list="pacingPrinciples"
                            data-semantic-index={index}
                          >
                            {paintVolumeValue(
                              rewritePaint,
                              Boolean(
                                rewritePaint
                                && semanticTargetMatchesPacing(
                                  rewritePaint.semanticTarget,
                                  index,
                                ),
                              ),
                              item,
                            )}
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <>
                        <div className="aw-volume-principle-toolbar">
                          <span className="aw-volume-principle-count">
                            {document.pacingPrinciples.length} 条
                          </span>
                          <button
                            type="button"
                            className="aw-volume-list-add"
                            disabled={newPacingDraft !== null || (!hasPersistedPacing && volumes.length === 0)}
                            onClick={() => markOpenDraft({ pacing: '' })}
                          >
                            <IconPlus size={9} /> 添加
                          </button>
                        </div>
                        {document.pacingPrinciples.length === 0 && newPacingDraft === null && (
                          <span className="aw-volume-pacing-empty">
                            尚无节奏原则。首次创建请用「添加卷」一并填写卷与节奏。
                          </span>
                        )}
                        <ol className="aw-volume-principle-list">
                          {document.pacingPrinciples.map((item, index) => (
                            <li key={`pacing-${index}`}>
                              <div className="aw-volume-principle-card">
                                <textarea
                                  className="aw-volume-principle-text aw-volume-autosize"
                                  aria-label={`节奏原则 ${index + 1}`}
                                  data-semantic-list="pacingPrinciples"
                                  data-semantic-index={index}
                                  rows={3}
                                  value={item}
                                  onChange={(event) => updatePacing(index, event.target.value)}
                                />
                                <div className="aw-volume-principle-controls">
                                  <button
                                    type="button"
                                    aria-label={`上移节奏原则 ${index + 1}`}
                                    disabled={index === 0}
                                    onClick={() => movePacing(index, -1)}
                                  >
                                    <IconArrowUp size={10} />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`下移节奏原则 ${index + 1}`}
                                    disabled={index === document.pacingPrinciples.length - 1}
                                    onClick={() => movePacing(index, 1)}
                                  >
                                    <IconArrowDown size={10} />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`删除节奏原则 ${index + 1}`}
                                    disabled={document.pacingPrinciples.length <= 1}
                                    onClick={() => removePacing(index)}
                                  >
                                    <IconTrash size={10} />
                                  </button>
                                </div>
                              </div>
                            </li>
                          ))}
                          {newPacingDraft !== null && (
                            <li className="is-draft">
                              <div className="aw-volume-principle-card">
                                <textarea
                                  className="aw-volume-principle-text aw-volume-autosize"
                                  aria-label="新节奏原则"
                                  autoFocus
                                  rows={3}
                                  value={newPacingDraft}
                                  onChange={(event) => markOpenDraft({ pacing: event.target.value })}
                                />
                                <div className="aw-volume-principle-controls">
                                  <button
                                    type="button"
                                    onClick={() => markOpenDraft({ pacing: null })}
                                  >
                                    取消
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!newPacingDraft.trim()}
                                    onClick={commitPacing}
                                  >
                                    确认
                                  </button>
                                </div>
                              </div>
                            </li>
                          )}
                        </ol>
                      </>
                    )}
                  </div>
              </section>
            </article>
            </div>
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

      {!disabled && volumes.length === 0 && (
        <button
          type="button"
          className="aw-volume-add"
          disabled={newVolumeDraft !== null || wholeDraft !== null}
          onClick={startAddVolume}
        >
          <IconPlus size={11} /> 添加卷
        </button>
      )}
    </div>
  )
}
