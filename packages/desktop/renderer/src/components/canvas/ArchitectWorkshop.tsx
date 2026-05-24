import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type {
  BookBibleDraft,
  BookBibleDraftEditableContent,
} from '../../../../shared/ipc-contract'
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

function extractEditable(draft: BookBibleDraft): BookBibleDraftEditableContent {
  const { storyFrame, volumeMap, roles, bookRules, pendingHooks } = draft.architectOutput
  return { storyFrame, volumeMap, roles, bookRules, pendingHooks }
}

export function ArchitectWorkshop({ bookId, bookTitle }: ArchitectWorkshopProps) {
  const { drafts, finalIndex, loading, openDraft } = useBookBibleDrafts(bookId)
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const [activeDraft, setActiveDraft] = useState<BookBibleDraft | null>(null)
  const [running, setRunning] = useState(false)
  const [runningLabel, setRunningLabel] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [editDraft, setEditDraft] = useState<BookBibleDraftEditableContent | null>(null)
  const [autoBootstrapAttempted, setAutoBootstrapAttempted] = useState(false)

  const guardedRun = useCallback(
    async (label: string, fn: () => Promise<void>) => {
      setRunning(true)
      setRunningLabel(label)
      setError(null)
      try {
        await fn()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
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
      if (r) setActiveIndex(r.draftIndex)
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
      if (r) setActiveIndex(r.draftIndex)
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

  const handleReaudit = () =>
    guardedRun('审核中', async () => {
      if (activeIndex === null) return
      await window.muses?.pipeline.reauditBookBibleDraft(bookId, activeIndex)
    })

  const handleSetFinal = () =>
    guardedRun('应用设定稿', async () => {
      if (activeIndex === null) return
      if (finalIndex !== null && finalIndex !== activeIndex) {
        if (!window.confirm('确认换稿？bookBible 会被新内容覆盖。')) return
      }
      await window.muses?.pipeline.setBookBibleFinal(bookId, activeIndex)
      // event:bookbible-final-set → App's useBook refresh → hasBookBible=true → this component unmounts
    })

  const isFinal = finalIndex !== null && finalIndex === activeIndex
  const showReaudit =
    activeDraft?.status === 'manual-edit' && activeDraft.auditReport === null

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
                </>
              ) : (
                <div className="aw-audit-pending">
                  {running && runningLabel === '审核中'
                    ? '🔍 审核中...'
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
              {showReaudit && (
                <button
                  className="aw-btn"
                  onClick={() => void handleReaudit()}
                  disabled={running}
                  title="给这份手动编辑后的稿子打分"
                >
                  <IconSparkle size={13} />
                  审核此版本
                </button>
              )}
              <span className="aw-actions-spacer" />
              <button
                className="aw-btn aw-btn-primary"
                onClick={() => void handleSetFinal()}
                disabled={!activeDraft || running || isFinal}
                title={isFinal ? '已经是最终稿' : '将此稿作为正式 bookBible（写入磁盘 + 关闭工作室）'}
              >
                <IconCheck size={13} />
                {isFinal ? '当前最终稿' : '选为最终稿'}
              </button>
            </>
          )}
        </footer>
      )}
    </div>
  )
}
