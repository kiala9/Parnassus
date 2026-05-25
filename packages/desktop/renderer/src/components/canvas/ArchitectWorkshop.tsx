import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type {
  BookBibleDraftEditableContent,
  BookBibleDraftWithDiff,
} from '../../../../shared/ipc-contract'
import { checkHarness, type FieldDiffStats } from '../../../../shared/bookbible-diff'
import {
  useBookBibleDrafts,
  type DraftSummary,
} from '../../hooks/use-bookbible-drafts'
import {
  IconCheck,
  IconEdit,
  IconRetry,
  IconSparkle,
  IconX,
} from '../icons'

/**
 * Strip common LLM trailing marker that ends up in the last extracted section
 * (e.g. `--- END OF OUTPUT ---`). Applied at render time so old drafts on disk
 * get cleaned retroactively without re-running Architect.
 */
function cleanSectionContent(s: string): string {
  return s.replace(/\n?\s*---+\s*END\s+OF\s+OUTPUT\s*---+\s*$/i, '').trimEnd()
}

interface ParsedRole {
  name: string
  tier: string
  meta: Record<string, string>
  content: string
}

/**
 * Parse the `roles` section's custom `---ROLE---` / `---CONTENT---` block
 * structure into structured cards. Architect output shape:
 *
 *   [optional preamble text]
 *   ---ROLE---
 *   tier: major
 *   name: 夜无涯
 *   ---CONTENT---
 *   ## 核心标签
 *   ...markdown body...
 *   ---ROLE---
 *   tier: minor
 *   ...
 *
 * Returns `{ roles, preamble }`. If no `---ROLE---` markers found, returns
 * empty roles + the full input as preamble (caller falls back to plain MD).
 */
function parseRolesSection(raw: string): { roles: ParsedRole[]; preamble: string } {
  const cleaned = cleanSectionContent(raw)
  const blocks = cleaned.split(/^---\s*ROLE\s*---\s*$/im)
  const preamble = blocks[0]?.trim() ?? ''
  const roleBlocks = blocks.slice(1)
  const roles: ParsedRole[] = roleBlocks.map((block) => {
    const parts = block.split(/^---\s*CONTENT\s*---\s*$/im)
    const metaPart = parts[0] ?? ''
    const contentPart = parts.slice(1).join('---CONTENT---').trim()
    const meta: Record<string, string> = {}
    for (const line of metaPart.split('\n')) {
      const m = line.match(/^([A-Za-z_][\w-]*)\s*[:：]\s*(.+)$/)
      if (m && m[1] && m[2]) {
        meta[m[1].toLowerCase()] = m[2].trim()
      }
    }
    return {
      name: meta['name'] ?? '(未命名)',
      tier: meta['tier'] ?? 'unknown',
      meta,
      content: contentPart,
    }
  })
  return { roles, preamble }
}

export interface ArchitectWorkshopProps {
  /**
   * P2-8: present when the workshop was reopened from chat view via
   * CanvasUtilityBar "重审设定稿". Footer shows a "返回写作" button that
   * calls this. Absent when the workshop is mandatory (fresh book, no
   * bookBible yet — user MUST finalize before exit).
   */
  onClose?: () => void
  bookId: string
  bookTitle: string
}

type EditableField = keyof BookBibleDraftEditableContent

const EDITABLE_FIELDS: readonly EditableField[] = [
  'storyFrame',
  'volumeMap',
  'roles',
  'bookRules',
  'pendingHooks',
]

function sectionTitle(field: EditableField): string {
  switch (field) {
    case 'storyFrame': return '世界设定 (storyFrame)'
    case 'volumeMap': return '卷纲 (volumeMap)'
    case 'roles': return '角色 (roles)'
    case 'bookRules': return '规则 (bookRules)'
    case 'pendingHooks': return '初始伏笔 (pendingHooks)'
  }
}

function scoreBucket(score: number): 'red' | 'yellow' | 'green' {
  if (score < 60) return 'red'
  if (score < 80) return 'yellow'
  return 'green'
}

interface BookRuleEntry {
  key: string
  value: string | string[]  // '' = section header (next entries are its "children"); string = scalar; string[] = array
}

/**
 * Parse the `bookRules` section. Architect commonly emits a YAML-ish prefix
 * (collapsed to a single line by some LLMs) followed by a markdown body of
 * `prohibitions:` bullets. We split at the first markdown-bullet/heading line,
 * tokenize the YAML prefix by `\w+:\s*` pattern, and detect arrays via `[...]`
 * (supports both `,` and `，` separators).
 *
 * Returns `{ entries, mdBody }`. Empty entries[] + full mdBody when no YAML
 * shape is detected → caller falls back to plain markdown.
 */
function parseBookRulesContent(raw: string): {
  entries: BookRuleEntry[]
  mdBody: string
} {
  const cleaned = cleanSectionContent(raw)
  if (!cleaned.trim()) return { entries: [], mdBody: '' }

  const lines = cleaned.split('\n')
  let mdStartIdx = lines.length
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]!.trim()
    if (!t) continue
    if (/^(?:[-*+]\s|#{1,6}\s|>\s|\d+\.\s)/.test(t)) {
      mdStartIdx = i
      break
    }
  }
  const yamlPart = lines.slice(0, mdStartIdx).join('\n').trim()
  const mdBody = lines.slice(mdStartIdx).join('\n').trim()

  const entries: BookRuleEntry[] = []
  if (yamlPart) {
    const KEY_RE = /([a-zA-Z_][a-zA-Z0-9_]*)\s*[:：]\s*/g
    const matches: Array<{ key: string; start: number; valueStart: number }> = []
    let m: RegExpExecArray | null
    while ((m = KEY_RE.exec(yamlPart)) !== null) {
      matches.push({
        key: m[1]!,
        start: m.index,
        valueStart: m.index + m[0].length,
      })
    }
    for (let i = 0; i < matches.length; i++) {
      const cur = matches[i]!
      const next = matches[i + 1]
      const valueText = (
        next ? yamlPart.slice(cur.valueStart, next.start) : yamlPart.slice(cur.valueStart)
      )
        .trim()
        .replace(/^[\s,，]+|[\s,，]+$/g, '')

      if (valueText === '') {
        entries.push({ key: cur.key, value: '' })
      } else if (/^\[[\s\S]*\]$/.test(valueText)) {
        const inner = valueText.slice(1, -1)
        const items = inner
          .split(/[,，]/)
          .map((s) => s.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean)
        entries.push({ key: cur.key, value: items })
      } else {
        entries.push({
          key: cur.key,
          value: valueText.replace(/^["']|["']$/g, ''),
        })
      }
    }
  }

  return { entries, mdBody }
}

/**
 * Custom renderer for the `bookRules` section — turns YAML-ish frontmatter
 * into a labeled key/value list (arrays as chip groups, container keys as
 * section headers) and renders the markdown bullet body below. Falls back
 * to plain markdown when no YAML structure detected.
 */
function BookRulesView({ raw }: { raw: string }) {
  const { entries, mdBody } = useMemo(() => parseBookRulesContent(raw), [raw])

  if (entries.length === 0) {
    const cleaned = cleanSectionContent(raw)
    return cleaned.trim() ? (
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{cleaned}</ReactMarkdown>
    ) : (
      <span className="aw-section-empty">(空)</span>
    )
  }

  return (
    <div className="aw-rules-list">
      {entries.map((entry, i) => {
        if (entry.value === '') {
          return (
            <div key={i} className="aw-rules-section-header">
              {entry.key}
            </div>
          )
        }
        if (Array.isArray(entry.value)) {
          return (
            <div key={i} className="aw-rules-row">
              <span className="aw-rules-key">{entry.key}</span>
              <span className="aw-rules-chips">
                {entry.value.map((item, j) => (
                  <span key={j} className="aw-rules-chip">{item}</span>
                ))}
              </span>
            </div>
          )
        }
        return (
          <div key={i} className="aw-rules-row">
            <span className="aw-rules-key">{entry.key}</span>
            <span className="aw-rules-val">{entry.value}</span>
          </div>
        )
      })}
      {mdBody && (
        <div className="aw-rules-md">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{mdBody}</ReactMarkdown>
        </div>
      )}
    </div>
  )
}

/**
 * Custom renderer for the `roles` section — splits Architect's
 * `---ROLE---` / `---CONTENT---` blocks into structured cards. Falls back to
 * plain markdown when no role markers are detected.
 */
function RolesView({ raw }: { raw: string }) {
  const { roles, preamble } = useMemo(() => parseRolesSection(raw), [raw])

  if (roles.length === 0) {
    return raw.trim() ? (
      <ReactMarkdown remarkPlugins={[remarkGfm]}>
        {cleanSectionContent(raw)}
      </ReactMarkdown>
    ) : (
      <span className="aw-section-empty">(空)</span>
    )
  }

  // Other meta keys beyond tier/name to surface in the header (e.g. archetype).
  const SUPPRESSED_META = new Set(['tier', 'name'])

  return (
    <>
      {preamble && (
        <div className="aw-role-preamble">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{preamble}</ReactMarkdown>
        </div>
      )}
      <div className="aw-roles-grid">
        {roles.map((r, i) => {
          const extraMeta = Object.entries(r.meta).filter(
            ([k]) => !SUPPRESSED_META.has(k),
          )
          const tierClass = `aw-role-tier-${r.tier.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`
          return (
            <div key={`${r.name}-${i}`} className="aw-role-card">
              <div className="aw-role-header">
                <span className="aw-role-name">{r.name}</span>
                <span className={`aw-role-tier ${tierClass}`}>{r.tier}</span>
              </div>
              {extraMeta.length > 0 && (
                <div className="aw-role-meta">
                  {extraMeta.map(([k, v]) => (
                    <span key={k} className="aw-role-meta-item">
                      <span className="aw-role-meta-key">{k}</span>
                      <span className="aw-role-meta-val">{v}</span>
                    </span>
                  ))}
                </div>
              )}
              <div className="aw-role-body">
                {r.content.trim() ? (
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {r.content}
                  </ReactMarkdown>
                ) : (
                  <span className="aw-section-empty">(无内容)</span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

function statusBadge(status: DraftSummary['status']): ReactNode {
  switch (status) {
    case 'manual-edit': return <IconEdit size={10} />
    case 'final': return <IconCheck size={10} />
    case 'superseded': return <IconX size={10} />
    case 'pending': return <span className="aw-chip-dot" aria-hidden />
    default: return null
  }
}

function extractEditable(draft: BookBibleDraftWithDiff): BookBibleDraftEditableContent {
  const { storyFrame, volumeMap, roles, bookRules, pendingHooks } = draft.architectOutput
  return { storyFrame, volumeMap, roles, bookRules, pendingHooks }
}

/**
 * P2-8: Diff stats card rendered above the audit panel for any draft with
 * parentIndex !== undefined. Three implicit states:
 *   - showVerdict=true + harness.passed=false → unaudited + below threshold
 *   - showVerdict=true + harness.passed=true  → unaudited + can reaudit
 *   - showVerdict=false                       → audited child, just show stats
 */
function DiffStatsBody({
  stats,
  harness,
  showVerdict,
}: {
  stats: ReadonlyArray<FieldDiffStats>
  harness: { passed: boolean; reason?: string } | null
  showVerdict: boolean
}) {
  const changed = stats.filter((s) => s.added + s.removed > 0)
  const maxFieldDiff = changed.length > 0
    ? Math.max(...changed.map((s) => s.added + s.removed))
    : 0
  return (
    <div className="aw-diff-stats-body">
      <div className="aw-diff-stats-fields">
        {changed.length === 0 ? (
          <span className="aw-diff-stats-empty">(无字段改动)</span>
        ) : (
          changed.map((s) => (
            <span key={s.field} className="aw-diff-stats-field-chip">
              {s.field}{' '}
              <span className="aw-diff-stats-added">+{s.added}</span>
              {' / '}
              <span className="aw-diff-stats-removed">-{s.removed}</span>
            </span>
          ))
        )}
      </div>
      {showVerdict && harness && (
        <div
          className={
            harness.passed
              ? 'aw-diff-stats-verdict-pass'
              : 'aw-diff-stats-verdict-fail'
          }
        >
          {harness.passed
            ? `✓ 单字段最大改动 ${maxFieldDiff} ≥ 50 — 可申请重审`
            : `⚠ ${harness.reason ?? 'harness check pending'}`}
        </div>
      )}
    </div>
  )
}

const HOLD_DURATION_MS = 1500

export function ArchitectWorkshop({ bookId, bookTitle, onClose }: ArchitectWorkshopProps) {
  const { drafts, finalIndex, loading, openDraft, requestRevisionReaudit } =
    useBookBibleDrafts(bookId)
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const [activeDraft, setActiveDraft] = useState<BookBibleDraftWithDiff | null>(null)
  const [running, setRunning] = useState(false)
  const [runningLabel, setRunningLabel] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [editDraft, setEditDraft] = useState<BookBibleDraftEditableContent | null>(null)
  const [autoBootstrapAttempted, setAutoBootstrapAttempted] = useState(false)
  // P2-8 hold-to-confirm: visually-disabled "选为最终稿" button on unaudited
  // child can be force-finalized by holding mousedown for HOLD_DURATION_MS.
  const [holdProgress, setHoldProgress] = useState(0)
  const holdStartRef = useRef<number | null>(null)
  const rafRef = useRef<number | null>(null)

  // Cancel any in-flight hold animation if the component unmounts.
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  // P3-2-1.5 BC3: defensive listener — if backend broadcasts event:run-ended
  // for any bookbible-* kind, clear local `running` state immediately even if
  // the awaited IPC promise hasn't resolved yet. Prevents the workshop from
  // staying disabled if backend unwinding is slow (e.g., post-abort cleanup
  // takes longer than expected).
  useEffect(() => {
    const off = window.muses?.events.onRunEnded((e) => {
      if (
        e.kind === 'bookbible-bootstrap' ||
        e.kind === 'bookbible-retry' ||
        e.kind === 'bookbible-reaudit'
      ) {
        setRunning(false)
        setRunningLabel(null)
      }
    })
    return () => {
      off?.()
    }
  }, [])

  const guardedRun = useCallback(
    async (label: string, fn: () => Promise<void>) => {
      setRunning(true)
      setRunningLabel(label)
      setError(null)
      try {
        await fn()
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        // P3-2-1: cancel exits silently to idle. The drawer + chip already
        // signal "cancelled" to the user; showing aw-error red box on cancel
        // would be misleading. Other errors keep the existing red box flow.
        if (!msg.toLowerCase().includes('aborted') && !msg.startsWith('PipelineAbortError:')) {
          setError(msg)
        }
      } finally {
        setRunning(false)
        setRunningLabel(null)
      }
    },
    [],
  )

  // Auto-bootstrap if no drafts exist yet
  useEffect(() => {
    if (loading) return
    if (drafts.length > 0) return
    if (autoBootstrapAttempted) return
    setAutoBootstrapAttempted(true)
    void guardedRun('Architect 起草中（约 30-60s）', async () => {
      const r = await window.muses?.pipeline.bootstrapArchitectCycle(bookId)
      if (r && r.draftIndex !== -1) setActiveIndex(r.draftIndex)
    })
  }, [loading, drafts.length, bookId, autoBootstrapAttempted, guardedRun])

  // Default active = final if set, else newest
  useEffect(() => {
    if (activeIndex !== null) {
      // Ensure activeIndex still exists; if not, fall to default
      if (drafts.some((d) => d.index === activeIndex)) return
    }
    if (drafts.length === 0) return
    const preferred = finalIndex ?? drafts[drafts.length - 1]!.index
    setActiveIndex(preferred)
  }, [drafts, finalIndex, activeIndex])

  // Track per-draft summary metadata so the active draft re-fetches when its
  // status / audit score changes (e.g. audit lands after initial load — cache
  // was busted by the hook on the event, but the component's activeDraft state
  // would otherwise keep the stale pre-audit object).
  const activeSummary = useMemo(
    () => drafts.find((d) => d.index === activeIndex),
    [drafts, activeIndex],
  )
  const activeStatus = activeSummary?.status
  const activeScore = activeSummary?.auditTotalScore

  // Lazy-load active draft content
  useEffect(() => {
    if (activeIndex === null) {
      setActiveDraft(null)
      return
    }
    let cancelled = false
    void openDraft(activeIndex).then((d) => {
      if (!cancelled) setActiveDraft(d)
    })
    return () => {
      cancelled = true
    }
  }, [activeIndex, openDraft, activeStatus, activeScore])

  // Exit edit mode when active draft changes (avoid stale edits in new draft view)
  useEffect(() => {
    setEditing(false)
    setEditDraft(null)
  }, [activeIndex])

  const handleRetry = () =>
    guardedRun('再次起草中（约 30-60s）', async () => {
      const r = await window.muses?.pipeline.retryArchitect(bookId)
      if (r && r.draftIndex !== -1) setActiveIndex(r.draftIndex)
    })

  const handleStartEdit = () => {
    if (!activeDraft) return
    setEditDraft(extractEditable(activeDraft))
    setEditing(true)
    setError(null)
  }

  const handleCancelEdit = () => {
    setEditing(false)
    setEditDraft(null)
    setError(null)
  }

  const handleSaveEdit = () =>
    guardedRun('保存为新稿', async () => {
      if (!editDraft || activeIndex === null) return
      const r = await window.muses?.pipeline.saveManualBookBibleEdit({
        bookId,
        fromDraftIndex: activeIndex,
        edited: editDraft,
      })
      if (r) {
        setActiveIndex(r.draftIndex)
        setEditing(false)
        setEditDraft(null)
      }
    })

  const handleRequestReaudit = () =>
    guardedRun('双 reviewer 审核中（主分 fresh + 修订针对性 ~30-60s）', async () => {
      if (activeIndex === null) return
      await requestRevisionReaudit(activeIndex)
      // event:bookbible-draft-audited → refresh + cache bust → activeDraft re-fetch
    })

  const handleSetFinal = useCallback(() =>
    guardedRun('应用设定稿', async () => {
      if (activeIndex === null) return
      if (finalIndex !== null && finalIndex !== activeIndex) {
        if (!window.confirm('确认换稿？bookBible 会被新内容覆盖。')) return
      }
      await window.muses?.pipeline.setBookBibleFinal(bookId, activeIndex)
      // event:bookbible-final-set → App's useBook refresh → hasBookBible=true → this component unmounts
    }),
  [activeIndex, finalIndex, bookId, guardedRun])

  // P2-8 hold-to-confirm: RAF-driven progress, completes → fires handleSetFinal.
  const cancelHold = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    rafRef.current = null
    holdStartRef.current = null
    setHoldProgress(0)
  }, [])

  const tick = useCallback(() => {
    if (holdStartRef.current === null) return
    const elapsed = Date.now() - holdStartRef.current
    const progress = Math.min(1, elapsed / HOLD_DURATION_MS)
    setHoldProgress(progress)
    if (progress >= 1) {
      // Cancel before firing — handleSetFinal may unmount this component.
      cancelHold()
      void handleSetFinal()
    } else {
      rafRef.current = requestAnimationFrame(tick)
    }
  }, [cancelHold, handleSetFinal])

  const startHold = useCallback(() => {
    holdStartRef.current = Date.now()
    rafRef.current = requestAnimationFrame(tick)
  }, [tick])

  const isFinal = finalIndex !== null && finalIndex === activeIndex
  // P2-8 derived state for child-aware rendering.
  const isChild = activeDraft?.parentIndex !== undefined
  const diffStats = activeDraft?.diffAgainstParent
  const harnessResult = diffStats ? checkHarness(diffStats) : null
  const isUnauditedManualEdit =
    activeDraft?.status === 'manual-edit' && activeDraft.auditReport === null
  // Hold-to-confirm only when not already audited + not already final.
  const requiresHold = isUnauditedManualEdit && !isFinal
  const auditPassed = activeDraft?.auditReport?.passed ?? false
  const revisionRelevance = activeDraft?.auditReport?.revisionRelevance

  return (
    <div className="aw-workshop">
      <header className="aw-header">
        <span className="aw-icon" aria-hidden><IconSparkle size={16} /></span>
        <span className="aw-title">设定稿工作室 · 《{bookTitle}》</span>
        {drafts.length > 0 && (
          <span className="aw-retry-hint">
            已 {drafts.length} 次起草
            {drafts.length > 2 && ' · 推荐 ≤ 2 · 成稿越多越贵'}
          </span>
        )}
      </header>

      {drafts.length > 0 && (
        <div className="aw-drafts-strip" role="tablist" aria-label="设定稿草稿">
          {drafts.map((d) => {
            const isActive = activeIndex === d.index
            const isFinalChip = d.status === 'final'
            const badge = statusBadge(d.status)
            return (
              <button
                key={d.index}
                role="tab"
                aria-selected={isActive}
                className={`aw-draft-chip${isActive ? ' aw-draft-chip-active' : ''}${isFinalChip ? ' aw-draft-chip-final' : ''}`}
                onClick={() => setActiveIndex(d.index)}
                title={`${d.status} · ${d.createdAt.slice(0, 16).replace('T', ' ')}`}
              >
                {badge && <span className="aw-chip-badge" aria-hidden>{badge}</span>}
                <span>草稿 {d.index}</span>
                {d.auditTotalScore !== undefined && (
                  <span className={`aw-score aw-score-${scoreBucket(d.auditTotalScore)}`}>
                    {d.auditTotalScore}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}

      {running && drafts.length === 0 && (
        <div className="aw-status">
          <span className="aw-spinner" aria-hidden />
          {runningLabel ?? 'Architect 起草中...'}
        </div>
      )}

      {error && (
        <div className="aw-error" role="alert">
          {error}
          <button className="aw-error-dismiss" onClick={() => setError(null)} aria-label="关闭错误提示">
            <IconX size={12} />
          </button>
        </div>
      )}

      {activeDraft && (
        <div className="aw-body">
          <div className="aw-draft-viewer">
            {EDITABLE_FIELDS.map((field) => (
              <section key={field} className="aw-section">
                <h3 className="aw-section-title">{sectionTitle(field)}</h3>
                {editing && editDraft ? (
                  <textarea
                    className="aw-edit-textarea"
                    value={editDraft[field]}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, [field]: e.target.value })
                    }
                    disabled={running}
                    spellCheck={false}
                  />
                ) : (
                  <div className="aw-section-content">
                    {field === 'roles' ? (
                      <RolesView raw={activeDraft.architectOutput[field]} />
                    ) : field === 'bookRules' ? (
                      <BookRulesView raw={activeDraft.architectOutput[field]} />
                    ) : (
                      (() => {
                        const cleaned = cleanSectionContent(activeDraft.architectOutput[field])
                        return cleaned.trim() ? (
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>
                            {cleaned}
                          </ReactMarkdown>
                        ) : (
                          <span className="aw-section-empty">(空)</span>
                        )
                      })()
                    )}
                  </div>
                )}
              </section>
            ))}
          </div>

          {!editing && (
            <aside className="aw-audit-panel">
              {isChild && diffStats && (
                <section className="aw-diff-stats-card" aria-label="相对原稿的修改统计">
                  <header className="aw-diff-stats-header">
                    <IconEdit size={12} />
                    <span>相对原稿 (#{activeDraft.parentIndex}) 的修改</span>
                  </header>
                  <DiffStatsBody
                    stats={diffStats}
                    harness={harnessResult}
                    showVerdict={isUnauditedManualEdit}
                  />
                </section>
              )}
              {activeDraft.auditReport ? (
                <>
                  <div
                    className={`aw-audit-overall aw-audit-${activeDraft.auditReport.passed ? 'pass' : 'fail'}`}
                  >
                    <span className="aw-audit-overall-label">
                      总分 {activeDraft.auditReport.totalScore}
                    </span>
                    <span className="aw-audit-overall-verdict">
                      {activeDraft.auditReport.passed && <IconCheck size={12} />}
                      {activeDraft.auditReport.passed ? ' 通过' : '需修改'}
                    </span>
                  </div>
                  <p className="aw-audit-summary">
                    {activeDraft.auditReport.overallFeedback}
                  </p>
                  <div className="aw-audit-dims">
                    {activeDraft.auditReport.dimensions.map((d) => (
                      <div
                        key={d.name}
                        className={`aw-dim aw-dim-${scoreBucket(d.score)}`}
                      >
                        <div className="aw-dim-header">
                          <span className="aw-dim-name">{d.name}</span>
                          <span className="aw-dim-score">{d.score}</span>
                        </div>
                        <div className="aw-dim-feedback">{d.feedback}</div>
                      </div>
                    ))}
                  </div>
                  {revisionRelevance && (
                    <section
                      className={
                        revisionRelevance.passed
                          ? 'aw-relevance-card aw-relevance-pass'
                          : 'aw-relevance-card aw-relevance-fail'
                      }
                      aria-label="修订针对性"
                    >
                      <header className="aw-relevance-header">
                        <IconSparkle size={12} />
                        <span>修订针对性</span>
                      </header>
                      <div className="aw-relevance-body">
                        <span className="aw-relevance-verdict">
                          {revisionRelevance.passed
                            ? <><IconCheck size={11} /> 切中</>
                            : <><IconX size={11} /> 未对症</>}
                        </span>
                        <span className="aw-relevance-rationale">
                          — {revisionRelevance.rationale}
                        </span>
                      </div>
                    </section>
                  )}
                </>
              ) : (
                <div className="aw-audit-pending">
                  {running
                    ? <><span className="aw-spinner" aria-hidden /> {runningLabel ?? '审核中...'}</>
                    : '⌛ 审核未完成 — 此版本无评分'}
                </div>
              )}
            </aside>
          )}
        </div>
      )}

      {drafts.length > 0 && (
        <footer className="aw-actions">
          {editing ? (
            <>
              <button
                className="aw-btn aw-btn-primary"
                onClick={() => void handleSaveEdit()}
                disabled={running}
              >
                <IconCheck size={13} />
                保存为新稿
              </button>
              <button
                className="aw-btn"
                onClick={handleCancelEdit}
                disabled={running}
              >
                取消
              </button>
            </>
          ) : (
            <>
              {/* P2-8 followup: only present when workshop was reopened from chat view */}
              {onClose && (
                <button
                  className="aw-btn"
                  onClick={onClose}
                  disabled={running}
                  title="返回写作（当前最终稿保持不变）"
                >
                  <IconX size={13} />
                  返回写作
                </button>
              )}
              <button
                className="aw-btn"
                onClick={() => void handleRetry()}
                disabled={running}
                title="重新起草一份新的设定稿"
              >
                <IconRetry size={13} />
                Retry
              </button>
              <button
                className="aw-btn"
                onClick={handleStartEdit}
                disabled={!activeDraft || running}
                title="基于当前稿手动编辑，保存为新稿"
              >
                <IconEdit size={13} />
                手动编辑
              </button>
              {/* P2-8: 申请重审 — only shown on unaudited manual-edit child; gated by harness */}
              {isUnauditedManualEdit && isChild && (
                <button
                  className="aw-btn"
                  onClick={() => void handleRequestReaudit()}
                  disabled={running || !(harnessResult?.passed ?? false)}
                  title={
                    harnessResult?.passed
                      ? '把修订内容 + 上次反馈送 reviewer 重审（主分盲审 + 修订针对性独立维度）'
                      : harnessResult?.reason ?? 'harness check pending'
                  }
                >
                  <IconSparkle size={13} />
                  申请重审
                </button>
              )}
              <span className="aw-actions-spacer" />
              <button
                className={`aw-btn aw-btn-primary${requiresHold ? ' aw-btn-final-hold' : ''}`}
                onClick={requiresHold ? undefined : () => void handleSetFinal()}
                onMouseDown={requiresHold && !running ? startHold : undefined}
                onMouseUp={requiresHold ? cancelHold : undefined}
                onMouseLeave={requiresHold ? cancelHold : undefined}
                onTouchStart={requiresHold && !running ? startHold : undefined}
                onTouchEnd={requiresHold ? cancelHold : undefined}
                onTouchCancel={requiresHold ? cancelHold : undefined}
                style={
                  requiresHold
                    ? ({ '--hold-progress': `${holdProgress * 100}%` } as React.CSSProperties)
                    : undefined
                }
                disabled={!activeDraft || (running && !requiresHold) || isFinal}
                title={
                  requiresHold
                    ? '请先申请重审通过；或长按 1.5s 强制 finalize 跳过 audit'
                    : isFinal
                    ? '已经是最终稿'
                    : '将此稿作为正式 bookBible（写入磁盘 + 关闭工作室）'
                }
              >
                <IconCheck size={13} />
                {holdProgress > 0
                  ? `强制 finalize 中... ${Math.floor(holdProgress * 100)}%`
                  : isFinal
                  ? '当前最终稿'
                  : '选为最终稿'}
              </button>
            </>
          )}
        </footer>
      )}
    </div>
  )
}
