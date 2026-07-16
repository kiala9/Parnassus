import { useEffect, useRef, useState } from 'react'
import {
  repairHookDocument,
  serializeHookDocument,
  type BookBibleSectionFormatReport,
  type FormatDiagnostic,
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
import {
  resolveSemanticIssueLocation,
  semanticTargetSelector,
} from './semantic-marker-target'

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
  const [highlightIssueId, setHighlightIssueId] = useState<string | null>(null)
  const observedRawRef = useRef(raw)
  const observedReportRef = useRef(formatSection)
  const rootRef = useRef<HTMLDivElement>(null)
  const handledScrollNonce = useRef<number | null>(null)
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

  const messages = diagnosticMessages(diagnostics)
  const showSource = Boolean(originalSource && (incomplete || isSectionFormatBlocked(formatSection)))

  // Semantic locate only — never fall back to raw source ranges.
  useEffect(() => {
    if (!scrollRequest || scrollRequest.nonce === handledScrollNonce.current) return
    handledScrollNonce.current = scrollRequest.nonce
    const issue = markerIssues.find((entry) => entry.id === scrollRequest.issueId)
    if (!issue || issue.section !== 'pendingHooks') {
      setHighlightIssueId(null)
      return
    }
    const resolved = resolveSemanticIssueLocation(issue, raw)
    if (resolved.status !== 'available' || resolved.target.section !== 'pending_hooks') {
      setHighlightIssueId(null)
      return
    }
    setExpandedId(resolved.target.recordId)
    setHighlightIssueId(issue.id)
  }, [scrollRequest, markerIssues, raw])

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
  }, [highlightIssueId, expandedId, markerIssues, raw, hooks])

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
        {hooks.map((hook, index) => {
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
                  const target = Math.max(0, Math.min(hooks.length - 1, index + offset))
                  const next = hooks[target]
                  if (!next) return
                  setExpandedId(next.id)
                  document.getElementById(`aw-hook-toggle-${next.id}`)?.focus()
                }}
              >
                <span className="aw-hook-id">{hook.id}</span>
                <span className="aw-hook-copy">
                  <span data-semantic-field={disabled ? 'description' : undefined}>
                    {hook.description || '待补全伏笔'}
                  </span>
                  <span
                    className="aw-hook-chips"
                    data-semantic-field={disabled ? 'coreHook' : undefined}
                  >
                    <i
                      className="aw-hook-chip"
                      data-semantic-field={disabled ? 'type' : undefined}
                    >
                      {hook.type}
                    </i>
                    <i
                      className="aw-hook-chip"
                      data-semantic-field={disabled ? 'status' : undefined}
                      data-tone="status"
                    >
                      {hook.status}
                    </i>
                    <i
                      className="aw-hook-chip"
                      data-semantic-field={disabled ? 'payoffTiming' : undefined}
                      data-tone="timing"
                    >
                      {hook.payoffTiming}
                    </i>
                    {hook.coreHook && (
                      <i
                        className="aw-hook-chip"
                        data-tone="core"
                      >
                        CORE
                      </i>
                    )}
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
                        {hook.expectedPayoff || '待补全回收承诺'}
                      </span>
                    </div>
                    <div className="aw-hook-facts">
                      <span>
                        <b>推进</b>{' '}
                        <span data-semantic-field="startChapter">{hook.startChapter}</span>
                        {' → '}
                        <span data-semantic-field="lastAdvancedChapter">
                          {hook.lastAdvancedChapter}
                        </span>
                      </span>
                      <span>
                        <b>notes</b>{' '}
                        <span data-semantic-field="notes">{hook.notes || '—'}</span>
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
