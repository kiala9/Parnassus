import { useEffect, useRef, useState } from 'react'
import type { Beat, OutlineDocument, OutlineNode } from '@muses/writing-contracts'
import type { IpcRequest, IpcResponse } from '../../../../../../shared/ipc-contract.js'
import { useWorkshop } from '../workshop-context.js'
import { BeatEditor } from './BeatEditor.js'
import { CertificationBar } from './CertificationBar.js'
import { IconSparkle, IconLock, IconRetry, IconSpinner } from '../../../icons.js'
import { useLiveRuns } from '../../../../hooks/use-live-runs.js'
import {
  llmHealthStatusLabel,
  useLlmHealth,
  useRetryCountdown,
} from '../../../../hooks/use-llm-health.js'
import { computePlanState } from '../../plan-state'
import { parsePlanMemo } from '../../../right-sidebar/transcript/plan-memo.js'
import { PlanCards } from '../../../right-sidebar/transcript/PlanCards.js'

type PanelTab = 'outline' | 'pipeline' | 'write'

type GeneratePlanInput = IpcRequest['outline:generate-plan']
type GeneratePlanResponse = IpcResponse['outline:generate-plan']

function genErrorCopy(
  outcome:
    | 'no-active-book'
    | 'needs-book-bible'
    | 'chapter-mismatch'
    | 'needs-pipeline-chapter'
    | 'chapter-conflict',
): string {
  switch (outcome) {
    case 'no-active-book':
      return '请先打开这本书再生成执行计划。'
    case 'needs-book-bible':
      return '请先完成设定（Book Bible）再生成执行计划。'
    case 'chapter-mismatch':
      return '章节信息已变化，请刷新后重试。'
    case 'needs-pipeline-chapter':
      return '此章缺少章节号，无法生成执行计划；请先为本章设置章节号。'
    case 'chapter-conflict':
      return '章节号冲突（可能与其它章重复），请检查后重试。'
  }
}

interface ChapterPanelProps {
  readonly node: OutlineNode
  readonly doc: OutlineDocument
  readonly bookId: string
  /**
   * T8 (S4): x/top/cardHeight/stageWidth only matter for the standalone
   * floating-dialog geometry (embedded=false/omitted) — the unified
   * timeline card's drawer (embedded=true) flows inside its parent and
   * ignores them entirely. Optional/defaulted so standalone callers keep
   * working unchanged (tests, any future non-card host) while the merged
   * card doesn't have to compute/pass meaningless positioning values.
   */
  readonly x?: number
  readonly top?: number
  readonly cardHeight?: number
  readonly stageWidth?: number
  readonly onClose: () => void
  /**
   * Re-fetch the outline document from disk. The version-mismatch
   * conflict path calls this so "丢弃我的修改" lands on a fresh doc
   * — without it the same stale doc would loop a conflict on every
   * subsequent save/certify attempt (guardrail #20).
   */
  readonly onReload?: () => Promise<void>
  readonly onOpenEditor?: () => void
  /**
   * T8: true when rendered as a child of the unified timeline card
   * (pinned state) instead of as its own floating overlay — neutralizes
   * the .ow-panel absolute positioning so it flows inside the parent
   * card. All conditional-render logic (cert/dirty/save/conflict/
   * hasProseBody/legacy-plan/staleBase priority/empty/lock/error/busy/
   * reroll/planState+wordBudget/PlanCards) is unaffected — it depends
   * only on node/doc/state, never on positioning props.
   */
  readonly embedded?: boolean
}

interface OutlineBridge {
  certify(input: { bookId: string; nodeId: string; notes?: string; expectedVersion: number }): Promise<unknown>
  markStale(input: { bookId: string; nodeId: string; expectedVersion: number }): Promise<unknown>
  updateSynopsis(input: {
    bookId: string
    nodeId: string
    synopsisPatch: unknown
    expectedVersion: number
  }): Promise<unknown>
  generatePlan(input: GeneratePlanInput): Promise<GeneratePlanResponse>
  abortGeneratePlan(input: { bookId: string }): Promise<{ ok: boolean }>
}

function getOutlineBridge(): OutlineBridge | undefined {
  return (window as { muses?: { outline?: OutlineBridge } }).muses?.outline
}

function isVersionMismatch(err: unknown): boolean {
  if (!err) return false
  const message = err instanceof Error ? err.message : String(err)
  return message.toLowerCase().includes('version')
}

export function ChapterPanel({
  node,
  doc,
  bookId,
  x = 0,
  top = 0,
  cardHeight = 0,
  stageWidth = 0,
  onClose,
  onReload,
  onOpenEditor,
  embedded = false,
}: ChapterPanelProps) {
  const { state, dispatch } = useWorkshop()
  const [tab, setTab] = useState<PanelTab>('outline')
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState<string | null>(null)
  const closeBtnRef = useRef<HTMLButtonElement | null>(null)

  const editBuffer = state.editBuffers.get(node.id) ?? null
  const dirty = state.dirtyNodeIds.has(node.id)

  // Move keyboard focus into the dialog when it opens so screen-reader
  // and keyboard-only users land on a known anchor (the close button).
  // The default behavior of leaving focus on the chapter card behind
  // the panel leaves keyboard users with no clear hint that the panel
  // has appeared.
  useEffect(() => {
    closeBtnRef.current?.focus()
  }, [node.id])

  // Buffer-persistence rules:
  // - close/reopen the SAME node → keep the buffer (it lives in the
  //   reducer, ChapterPanel re-mounts and just reads it back).
  // - upstream actually bumps node.version (after the buffer was
  //   captured) → drop the buffer + dirty atomically; the local edit
  //   is now built on a stale base and continuing would re-save it
  //   over a write we just lost.
  // - first time we see this node.id → never auto-drop; the user may
  //   have edits from a previous session that survived through the
  //   reducer.
  const seenVersionRef = useRef<{ id: string; version: number } | null>(null)
  useEffect(() => {
    const seen = seenVersionRef.current
    if (seen && seen.id === node.id && seen.version !== node.version) {
      dispatch({ type: 'CLEAR_DIRTY', nodeId: node.id })
    }
    seenVersionRef.current = { id: node.id, version: node.version }
    setConflict(null)
  }, [node.id, node.version, dispatch])

  const panelWidth = 336
  const left = Math.min(Math.max(x - panelWidth / 2, 12), stageWidth - panelWidth - 12)

  const beatsForEditor: readonly Beat[] = editBuffer ?? node.synopsis.beats
  const isCertified = node.synopsis.reviewState === 'certified'
  const bridge = getOutlineBridge()

  const handleBeatsChange = (next: Beat[]) => {
    dispatch({ type: 'SET_EDIT_BUFFER', nodeId: node.id, beats: next })
  }

  const handleSave = async () => {
    if (!editBuffer || !bridge) return
    setSaving(true)
    setConflict(null)
    try {
      await bridge.updateSynopsis({
        bookId,
        nodeId: node.id,
        synopsisPatch: { beats: editBuffer },
        expectedVersion: doc.version,
      })
      dispatch({ type: 'CLEAR_DIRTY', nodeId: node.id })
    } catch (err) {
      if (isVersionMismatch(err)) {
        setConflict('大纲已被其他操作更新，请重新加载后再编辑。')
      } else {
        setConflict(err instanceof Error ? err.message : String(err))
      }
    } finally {
      setSaving(false)
    }
  }

  const handleCertify = async () => {
    if (!bridge) return
    try {
      await bridge.certify({
        bookId,
        nodeId: node.id,
        expectedVersion: doc.version,
      })
    } catch (err) {
      if (isVersionMismatch(err)) {
        setConflict('大纲已被其他操作更新，请重新加载后再认证。')
      } else {
        setConflict(err instanceof Error ? err.message : String(err))
      }
    }
  }

  const handleMarkStale = async () => {
    if (!bridge) return
    try {
      await bridge.markStale({
        bookId,
        nodeId: node.id,
        expectedVersion: doc.version,
      })
    } catch (err) {
      if (isVersionMismatch(err)) {
        setConflict('大纲已被其他操作更新，请重新加载后再重开编辑。')
      } else {
        setConflict(err instanceof Error ? err.message : String(err))
      }
    }
  }

  const handleReloadConflict = async () => {
    // Drop our buffered edits AND re-fetch the document so the next
    // save / certify lands on the doc that already includes the
    // upstream change we missed. Without the reload the panel would
    // happily keep firing IPC at the same stale doc.version and loop
    // version-mismatch (guardrail #20).
    dispatch({ type: 'CLEAR_DIRTY', nodeId: node.id })
    setConflict(null)
    if (onReload) {
      try {
        await onReload()
      } catch {
        // Reload errors surface through useOutline; ignore here.
      }
    }
  }

  const activePlan = node.activePlanId ? doc.plans[node.activePlanId] : undefined
  const planState = computePlanState(doc, node.id)
  const isStale = planState === 'stale'

  // B1 (SP-F niza review): activePlan.memo is body-only (out.body, no
  // frontmatter — first line is a `## ` heading), while parsePlanMemo
  // requires a leading `---` frontmatter block. Reconstruct one from the
  // plan's own structured fields so the same parser + <PlanCards> the
  // regulation board uses can render this memo too (plan-memo.ts /
  // PlanCards.tsx stay untouched — pure functions/components, safe to
  // import cross-surface). Empty goal or a memo with no `## ` sections
  // makes parsePlanMemo return null; the render falls back to the flat
  // memo dump below rather than rendering nothing.
  const planRaw = activePlan
    ? [
        '---',
        `chapter: ${node.pipelineChapter ?? 0}`,
        `goal: ${activePlan.goal}`,
        `isGoldenOpening: ${activePlan.isGoldenOpening ?? false}`,
        ...(activePlan.chapterTag ? [`chapterTag: ${activePlan.chapterTag}`] : []),
        `threadRefs: [${activePlan.threadRefs.join(', ')}]`,
        '---',
        '',
        activePlan.memo,
      ].join('\n')
    : null
  const parsedPlan = planRaw ? parsePlanMemo(planRaw) : null

  // Generate-plan lifecycle lives in the reducer (keyed by nodeId), not
  // local useState, so an in-flight generation plus its result/conflict
  // survive the panel unmounting (unpin) and remounting — the dispatch
  // closure stays valid after unmount, so the result still lands.
  const gen = state.genByNode.get(node.id)
  // T5: generate-plan is a per-book singleton in the LiveRunRegistry. Derive
  // the authoritative running state from useLiveRuns so the spinner survives
  // panel unmount/remount and is consistent with the kanban; the local reducer
  // (gen.busy) still covers the optimistic window before the registry event
  // lands, and owns the result/error/staleBase detail (not in the registry).
  const { runs: liveRuns } = useLiveRuns()
  const bookGenRun = liveRuns.find(
    (r) => r.type === 'generate-plan' && r.bookId === bookId && r.status === 'running',
  )
  const genOnThisNode =
    bookGenRun?.type === 'generate-plan' && bookGenRun.runningNodeId === node.id
  // Another chapter in this book is generating: book-singleton ⇒ block this
  // node's generate button and point it at the in-flight run (dead-control:
  // disabled + reason, not hidden).
  const blockedByOtherGen = bookGenRun != null && !genOnThisNode
  const genBusy = (gen?.busy ?? false) || genOnThisNode
  const genError = gen?.error ?? null
  const staleBase = gen?.staleBase ?? null

  // LLM hardening T5, plan-modal surface: upgrade the blind 「生成中…」
  // spinner to live watch state (TTFB timeout / retry countdown) while a
  // plan generation is in flight. Falls back to 生成中… for healthy states.
  const { byAgent: llmHealthByAgent } = useLlmHealth(bookId)
  const plannerHealth = llmHealthByAgent['planner'] ?? null
  const plannerRetryCountdown = useRetryCountdown(plannerHealth)
  const genBusyLabel =
    (genBusy ? llmHealthStatusLabel(plannerHealth, plannerRetryCountdown) : '')
    || '生成中…'

  const runGenerate = async (
    pregenerated?: GeneratePlanInput['pregenerated'],
    baseVersion: number = doc.version,
  ) => {
    // No pipelineChapter short-circuit: the request carries nodeId so the
    // backend resolves / backfills the chapter number itself (a node may
    // be a real chapter with its number only in the title).
    if (!bridge) return
    dispatch({ type: 'GEN_START', nodeId: node.id })
    try {
      const res = await bridge.generatePlan({
        bookId,
        nodeId: node.id,
        baseVersion,
        ...(node.pipelineChapter !== undefined ? { chapter: node.pipelineChapter } : {}),
        ...(pregenerated ? { pregenerated } : {}),
      })
      if (res.outcome === 'stale-base') {
        dispatch({ type: 'GEN_RESULT', nodeId: node.id, staleBase: res })
      } else if (res.outcome === 'applied') {
        dispatch({ type: 'GEN_RESULT', nodeId: node.id })
      } else if (res.outcome === 'aborted') {
        dispatch({ type: 'GEN_CLEAR', nodeId: node.id })
      } else {
        dispatch({ type: 'GEN_RESULT', nodeId: node.id, error: genErrorCopy(res.outcome) })
      }
    } catch (err) {
      dispatch({
        type: 'GEN_RESULT',
        nodeId: node.id,
        error: err instanceof Error ? err.message : '生成失败，请重试。',
      })
    }
  }

  const handleCancelGenerate = async () => {
    if (!bridge) return
    // Optimistically clear the busy row so 取消 feels instant; the in-flight
    // generate also settles on its own (backend abort -> aborted -> GEN_CLEAR).
    dispatch({ type: 'GEN_CLEAR', nodeId: node.id })
    try {
      await bridge.abortGeneratePlan({ bookId })
    } catch {
      // best-effort cancel; the pending generate promise still settles.
    }
  }

  // sumi merge-gate fix #2: when the chapter already has prose
  // (drafted/revised/completed), make it explicit that editing
  // happens on the OUTLINE record, not on the finished draft. Without
  // this hint authors can reasonably assume changing beats rewrites
  // the body — it does not.
  const hasProseBody =
    node.contentStatus === 'drafted' ||
    node.contentStatus === 'revised' ||
    node.contentStatus === 'completed'

  // sumi merge-gate fix #1: when the current outline edit (buffer if
  // dirty, else synopsis) is empty but the node still points at a
  // planner / legacy-staged-outline plan, surface the planner memo +
  // goal as a read-only fallback so the author can migrate the prior
  // planning record into proper beats. We deliberately do NOT mutate
  // `synopsis` during migration (sumi #133) — the plan stays the
  // source of truth for "what was planned before the outline contract
  // existed".
  //
  // The gate keys off `beatsForEditor`, NOT `synopsis.beats`, so that
  // once the author has typed beats into the BeatEditor (even before
  // pressing 保存大纲) the legacy block hides immediately. Discarding
  // the buffer or version-bump-clearing it re-surfaces the block
  // automatically. memo + goal are trimmed so whitespace-only legacy
  // data doesn't render a labeled empty box.
  const legacyPlanLabel =
    activePlan?.source === 'legacy-staged-outline' ? 'Legacy Plan' : 'Planner 记录'
  const trimmedPlanGoal = activePlan?.goal.trim() ?? ''
  const trimmedPlanMemo = activePlan?.memo.trim() ?? ''
  const hasLegacyPlanFallback =
    beatsForEditor.length === 0 &&
    !!activePlan &&
    (trimmedPlanGoal !== '' || trimmedPlanMemo !== '')

  return (
    <div
      className={`ow-panel${embedded ? ' ow-panel--embedded' : ''}`}
      style={embedded ? undefined : { left, top: top + cardHeight, width: panelWidth }}
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-label={`第 ${node.pipelineChapter ?? '?'} 章 详情`}
    >
      <div className="ow-panel-head">
        <span className="ow-panel-num">
          第 {node.pipelineChapter ?? '?'} 章{node.title ? ` · ${node.title}` : ''}
        </span>
        <button
          type="button"
          className="ow-panel-close"
          onClick={onClose}
          aria-label="关闭"
          ref={closeBtnRef}
        >
          ×
        </button>
      </div>

      <div className="ow-panel-tabs" role="tablist">
        {(['outline', 'pipeline', 'write'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            className={`ow-panel-tab${tab === t ? ' active' : ''}`}
            onClick={() => setTab(t)}
          >
            {t === 'outline' ? '大纲 Outline' : t === 'pipeline' ? '冲印 Pipeline' : '录制 Write'}
          </button>
        ))}
      </div>

      {tab === 'outline' && (
        <div className="ow-panel-body">
          {conflict && (
            <div className="ow-cert-conflict" role="alert">
              <span>{conflict}</span>
              <button
                type="button"
                className="ow-cert-conflict-reload"
                onClick={() => {
                  void handleReloadConflict()
                }}
              >
                丢弃并重新加载
              </button>
            </div>
          )}
          <CertificationBar
            node={node}
            hasDirtyEdits={dirty}
            {...(bridge ? { onCertify: handleCertify, onMarkStale: handleMarkStale } : {})}
          />
          {hasProseBody && (
            // role="status" + aria-live="polite" so screen readers
            // announce the advisory when the panel switches between
            // chapters of different contentStatus (the panel itself
            // doesn't unmount on chapter switch — see useEffect on
            // node.id below for focus handling). role="note" would
            // leave the announcement to discovery-by-reading-order.
            <div
              className="ow-panel-edit-note"
              role="status"
              aria-live="polite"
            >
              本章已有正文。这里修改的是大纲记录，不会改动已写正文。
            </div>
          )}
          <BeatEditor
            beats={beatsForEditor}
            {...(bridge && !isCertified ? { onChange: handleBeatsChange } : {})}
            readOnly={!bridge || isCertified}
            certified={isCertified}
          />
          {dirty && (
            <button
              type="button"
              className="ow-cert-btn primary"
              style={{ marginTop: 8 }}
              onClick={handleSave}
              disabled={saving}
            >
              {saving ? '保存中...' : '保存大纲'}
            </button>
          )}
          {hasLegacyPlanFallback && (
            // Reference content, not transient advisory → role="note"
            // is correct here (vs role="status" on the edit-note above).
            <div className="ow-panel-legacy-plan" role="note">
              <div className="ow-panel-legacy-plan-label">{legacyPlanLabel}</div>
              {trimmedPlanGoal && (
                <div className="ow-panel-legacy-plan-goal">{trimmedPlanGoal}</div>
              )}
              {trimmedPlanMemo && (
                <div className="ow-panel-legacy-plan-memo">{trimmedPlanMemo}</div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'pipeline' && (
        <div className="ow-panel-body">
          {genBusy && (
            <div className="ow-plan-busy" role="status">
              <IconSpinner size={14} className="ow-spin" />
              <span>{genBusyLabel}</span>
              <button
                type="button"
                className="ow-plan-cancel"
                onClick={() => {
                  void handleCancelGenerate()
                }}
              >
                取消
              </button>
            </div>
          )}
          {staleBase ? (
            <div className="ow-plan-conflict" role="alert">
              <div className="ow-plan-conflict-text">
                大纲在生成期间变了。这份计划基于改动前的大纲。
              </div>
              <div className="ow-plan-conflict-actions">
                <button
                  type="button"
                  className="ow-cert-btn primary"
                  disabled={genBusy}
                  onClick={() => {
                    void runGenerate(staleBase.plan, staleBase.currentVersion)
                  }}
                >
                  用这份
                </button>
                <button
                  type="button"
                  className="ow-cert-btn"
                  disabled={genBusy}
                  onClick={() => {
                    void runGenerate(undefined, staleBase.currentVersion)
                  }}
                >
                  重抽
                </button>
              </div>
            </div>
          ) : activePlan ? (
            <div className="ow-plan-active">
              {/* B4: PlanCards doesn't render planState/wordBudget (PlanFrontmatter
                  has neither field) — the action layer carries them here, outside
                  the card, so switching to PlanCards doesn't silently drop either. */}
              <div className="ow-plan-meta-row">
                <span className={`ow-plan-status${planState === 'stale' ? ' stale' : ''}`}>
                  {planState === 'stale' ? '纲已过时' : planState}
                </span>
                {activePlan.wordBudget !== undefined && (
                  <span className="ow-plan-word-budget">{activePlan.wordBudget} 字</span>
                )}
              </div>
              {parsedPlan ? (
                <PlanCards
                  plan={parsedPlan}
                  footer={
                    <button
                      type="button"
                      className="ow-plan-reroll"
                      disabled={genBusy}
                      onClick={() => {
                        void runGenerate()
                      }}
                    >
                      <IconRetry size={13} /> {isStale ? '重新抽卡（大纲已更新）' : '重新抽卡'}
                    </button>
                  }
                />
              ) : (
                // Parse-null fallback (empty goal, or memo has no `## ` sections):
                // keep the old flat dump so the plan is never invisible.
                <div className="ow-plan-card">
                  {activePlan.goal && (
                    <div className="ow-plan-row">
                      <span className="ow-plan-key">goal</span>
                      <span className="ow-plan-val">{activePlan.goal}</span>
                    </div>
                  )}
                  {activePlan.threadRefs.length > 0 && (
                    <div className="ow-plan-row">
                      <span className="ow-plan-key">线索</span>
                      <span className="ow-plan-val">{activePlan.threadRefs.join(' · ')}</span>
                    </div>
                  )}
                  {activePlan.memo && (
                    <div className="ow-plan-row">
                      <span className="ow-plan-key">memo</span>
                      <span className="ow-plan-val">{activePlan.memo}</span>
                    </div>
                  )}
                  <div className="ow-plan-foot">
                    <button
                      type="button"
                      className="ow-plan-reroll"
                      disabled={genBusy}
                      onClick={() => {
                        void runGenerate()
                      }}
                    >
                      <IconRetry size={13} /> {isStale ? '重新抽卡（大纲已更新）' : '重新抽卡'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : isCertified ? (
            <div className="ow-plan-empty">
              <div className="ow-plan-empty-title">还没落实执行计划</div>
              <div className="ow-plan-empty-desc">
                让 Planner 把本章大纲落实成可执行计划；不满意可以重抽。
              </div>
              <button
                type="button"
                className="ow-cert-btn primary ow-plan-gen-btn"
                disabled={genBusy || blockedByOtherGen}
                title={blockedByOtherGen ? '本书已有章节正在生成执行计划，请稍候' : undefined}
                onClick={() => {
                  void runGenerate()
                }}
              >
                <IconSparkle size={14} /> 生成执行计划
              </button>
            </div>
          ) : (
            <div className="ow-plan-lock">
              <IconLock size={14} /> 需先认证大纲，才能生成执行计划
            </div>
          )}
          {genError && (
            <div className="ow-plan-error" role="alert">
              {genError}
            </div>
          )}
        </div>
      )}

      {tab === 'write' && (
        <div className="ow-panel-body">
          <div className={`ow-rec-pill-row${node.contentStatus === 'planned' ? '' : ' done'}`}>
            <span className="ow-rec-pill-label">
              {node.contentStatus === 'planned'
                ? '打开编辑器开始写，或让缪斯按大纲起草。'
                : `${node.wordCount.toLocaleString()} 字已完成。`}
            </span>
            <span className="ow-rec-pill-tag">
              {node.contentStatus === 'planned' ? '待写' : '已完成'}
            </span>
          </div>
        </div>
      )}

      {onOpenEditor && (
        <div className="ow-panel-footer">
          <button type="button" className="ow-panel-open-btn" onClick={onOpenEditor}>
            打开编辑器
          </button>
        </div>
      )}
    </div>
  )
}
