import { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import type { OutlineDocument, OutlinerProposal, OutlinerProposalItem, ProposalMode } from '@muses/writing-contracts'

export interface StagedReviewPanelProps {
  readonly proposal: OutlinerProposal
  readonly nodes?: OutlineDocument['nodes']
  readonly bookId: string
  readonly docVersion: number
  readonly onClose: () => void
  // D#16: when every checked item applied cleanly (no skipped/conflict/
  // failed), the panel collapses into a top-level settled banner owned
  // by the parent. The parent receives applyState (carries newVersion
  // for revert) and takes over the countdown + revert flow. Mixed
  // results keep the panel open with its inline revert toast so the
  // author can see per-item failures.
  readonly onSettled?: (applyState: ApplyState) => void
}

const MODE_LABELS: Record<ProposalMode, string> = {
  'cold-start': '冷启动',
  'volume-expand': '卷展开',
  'single-chapter': '单章生成',
  'chapter-create': '新建章节',
  restructure: '结构重组',
}

const KIND_ICONS: Record<OutlinerProposalItem['kind'], string> = {
  create: '[+]',
  update: '[~]',
  delete: '[-]',
  move: '[→]',
}

const KIND_LABELS: Record<OutlinerProposalItem['kind'], string> = {
  create: '新建',
  update: '修改',
  delete: '删除',
  move: '移动',
}

const REVERT_WINDOW_SECONDS = 5

type OutlineNodeMap = OutlineDocument['nodes']

type ItemBubbleStatus = 'applied' | 'skipped' | 'conflict' | 'failed'

const RESULT_BADGE: Record<ItemBubbleStatus, 'success' | 'neutral' | 'warn' | 'fail'> = {
  applied: 'success',
  skipped: 'neutral',
  conflict: 'warn',
  failed: 'fail',
}

export interface ApplyState {
  readonly results: ReadonlyArray<{ itemId: string; status: ItemBubbleStatus; reason?: string }>
  readonly newVersion: number
  readonly anyApplied: boolean
}

function targetExists(item: OutlinerProposalItem, nodes: OutlineNodeMap | undefined): boolean {
  return item.targetNodeId !== undefined && nodes?.[item.targetNodeId] !== undefined
}

function isMissingTarget(item: OutlinerProposalItem, nodes: OutlineNodeMap | undefined): boolean {
  if (item.kind === 'create' || item.targetNodeId === undefined) return false
  if (nodes !== undefined && targetExists(item, nodes)) return false
  return !item.canApply && item.notes?.startsWith('Target node not found') === true
}

// Fix A: a create item's "target" is the proposed node itself, so show the
// proposed title instead of the placeholder "新建节点" (which, alongside the
// "新建" kind label and the "新建大纲节点" diff line, read as a triple repeat).
function displayKindLabel(item: OutlinerProposalItem): string {
  if (item.kind === 'create') {
    const type = (item.patch as { type?: unknown } | undefined)?.type
    return type === 'volume' ? '新建卷' : '新建章节'
  }
  return KIND_LABELS[item.kind]
}

function displayTarget(item: OutlinerProposalItem, nodes: OutlineNodeMap | undefined): string {
  if (item.kind === 'create') {
    const patch = (item.patch ?? {}) as { title?: unknown; type?: unknown }
    const title = typeof patch.title === 'string' ? patch.title.trim() : ''
    if (title) return `「${title}」`
    return patch.type === 'volume' ? '新卷' : '新章'
  }
  if (isMissingTarget(item, nodes)) return '目标节点已不存在'
  if (item.targetNodeId === undefined) return '未指定目标'
  const node = nodes?.[item.targetNodeId]
  return node?.title && node.title.trim().length > 0 ? node.title : '目标节点'
}

function displayDisabledReason(item: OutlinerProposalItem, nodes: OutlineNodeMap | undefined): string | null {
  if (item.canApply) return null
  if (isMissingTarget(item, nodes)) return '目标节点已不存在，请重新生成建议'
  if (!item.notes) return '不可应用'
  if (item.notes === 'targetNodeId required for non-create items') return '缺少目标节点'
  if (item.notes.startsWith('Unknown temp reference:')) return '提案引用了未知临时节点'
  if (item.notes.startsWith('Target node not found')) return '目标节点已不存在，请重新生成建议'
  if (item.notes === 'Cannot update certified node; re-open editing first') return '已认证节点需先重新打开编辑'
  if (item.notes === 'Cannot update human-edited node that already has written content') return '已有正文的人类编辑节点不可直接更新'
  if (item.notes.includes('requires destructive flag')) return '此操作需要明确的破坏性确认'
  return item.notes
}

function displayDiffSummary(item: OutlinerProposalItem, nodes: OutlineNodeMap | undefined): string {
  const target = displayTarget(item, nodes)
  if (isMissingTarget(item, nodes)) return '目标节点已不存在，无法应用此建议'
  switch (item.kind) {
    case 'create':
      // The kind label ("新建章节") + the title target already say it all;
      // a separate "新建大纲节点" line is redundant. Drop it (the row renders
      // the diff-summary line only when non-empty).
      return ''
    case 'update':
      return `修改「${target}」`
    case 'delete':
      return `删除「${target}」`
    case 'move':
      return `移动「${target}」`
  }
}

// StagedReviewPanel is the single apply surface for all proposal modes.
// GhostOverlay degrades to an indicator that opens this panel (Task 4).
// The panel owns the checkbox selection, apply IPC call, per-item result
// bubbles, and the 8s revert countdown window. Revert uses
// applyResult.newVersion — NOT the panel-open-time docVersion — because
// apply bumps the document version; reverting against the stale version
// would throw a version-mismatch (tuna S2 fix).
export function StagedReviewPanel({
  proposal,
  nodes,
  bookId,
  docVersion,
  onClose,
  onSettled,
}: StagedReviewPanelProps) {
  // Default: canApply non-destructive items start checked (author likely
  // wants the AI's suggestions). Destructive items start unchecked and
  // must be explicitly opted into (plan: "must be explicitly checked").
  // canApply=false items can't be checked at all.
  const [checkedIds, setCheckedIds] = useState<ReadonlySet<string>>(() => {
    const initial = new Set<string>()
    for (const item of proposal.items) {
      if (item.canApply && !item.destructive) {
        initial.add(item.id)
      }
    }
    return initial
  })

  const [applying, setApplying] = useState(false)
  const [applyState, setApplyState] = useState<ApplyState | null>(null)
  const [revertCountdown, setRevertCountdown] = useState<number | null>(null)
  const [reverting, setReverting] = useState(false)
  const [reverted, setReverted] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  // Surface IPC failures so the single apply surface isn't silently
  // broken (tuna MED-2): apply/revert/reject all set panelError on
  // throw, cleared on the next attempt. Empty catch blocks would let
  // transport/version errors vanish with zero user feedback.
  const [panelError, setPanelError] = useState<string | null>(null)

  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const clearCountdown = useCallback(() => {
    if (countdownTimerRef.current != null) {
      clearInterval(countdownTimerRef.current)
      countdownTimerRef.current = null
    }
    setRevertCountdown(null)
  }, [])

  // Cleanup the countdown timer on unmount so a panel close during the
  // revert window doesn't leave an orphaned interval firing setState
  // on an unmounted component.
  useEffect(() => {
    return () => {
      clearCountdown()
    }
  }, [clearCountdown])

  const toggleItem = useCallback((itemId: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev)
      if (next.has(itemId)) {
        next.delete(itemId)
      } else {
        next.add(itemId)
      }
      return next
    })
  }, [])

  const checkedCount = checkedIds.size

  // Build a lookup for dependency display: "依赖: itemA" on item B if
  // B.dependsOn includes A's id. We show the short label of the dep.
  const itemLabelById = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of proposal.items) {
      map.set(item.id, KIND_LABELS[item.kind])
    }
    return map
  }, [proposal.items])

  const handleApply = useCallback(async () => {
    if (checkedCount === 0 || applying) return
    setApplying(true)
    setPanelError(null)
    try {
      const result = await window.muses?.outline.applyItems({
        bookId,
        proposalId: proposal.id,
        itemIds: [...checkedIds],
        expectedVersion: docVersion,
      })
      if (!result) return
      const anyApplied = result.results.some((r) => r.status === 'applied')
      const allApplied = anyApplied && result.results.every((r) => r.status === 'applied')
      const nextApplyState: ApplyState = {
        results: result.results,
        newVersion: result.newVersion,
        anyApplied,
      }
      setApplyState(nextApplyState)
      // D#16: clean apply (every checked item applied) collapses the
      // panel into the parent-owned settled banner. Mixed results
      // (skipped/conflict/failed) keep the panel open with its inline
      // revert toast so the author sees per-item failures.
      if (allApplied && onSettled) {
        onSettled(nextApplyState)
        onClose()
        return
      }
      // Start the revert countdown only if at least one item was
      // actually applied. Skipped/conflict/failed-only runs have
      // nothing to revert.
      if (anyApplied) {
        setRevertCountdown(REVERT_WINDOW_SECONDS)
        countdownTimerRef.current = setInterval(() => {
          setRevertCountdown((prev) => {
            if (prev == null) return null
            if (prev <= 1) {
              // Timer expired — revert window closes. Don't auto-revert:
              // the user had 8s to click "撤销"; expiry means they
              // accepted the apply.
              if (countdownTimerRef.current != null) {
                clearInterval(countdownTimerRef.current)
                countdownTimerRef.current = null
              }
              return null
            }
            return prev - 1
          })
        }, 1000)
      }
    } catch (err: unknown) {
      // Transport/config error — surface it so the author isn't left
      // staring at a silent panel. Per-item failures come back as
      // result bubbles, not throws; a throw here is a real error.
      setPanelError(err instanceof Error ? err.message : String(err))
    } finally {
      setApplying(false)
    }
  }, [bookId, checkedIds, checkedCount, applying, docVersion, proposal.id, onSettled, onClose])

  const handleRevert = useCallback(async () => {
    if (reverting || !applyState) return
    // S2 fix: revert uses applyState.newVersion (the post-apply version),
    // NOT the panel-open-time docVersion. The apply bumped the doc
    // version; reverting against docVersion would mismatch and throw.
    setReverting(true)
    setPanelError(null)
    clearCountdown()
    try {
      await window.muses?.outline.revertProposal({
        bookId,
        proposalId: proposal.id,
        expectedVersion: applyState.newVersion,
      })
      setReverted(true)
    } catch (err: unknown) {
      // Revert failed — surface the error; the apply is still held so
      // the author can retry revert or close manually.
      setPanelError(err instanceof Error ? err.message : String(err))
    } finally {
      setReverting(false)
    }
  }, [reverting, applyState, bookId, proposal.id, clearCountdown])

  const handleReject = useCallback(async () => {
    if (rejecting) return
    // MED-1 (tuna): once items have been applied, the proposal is no
    // longer in a rejectable state — the flow is revert-then-close, or
    // just close. resolveProposal against the now-stale docVersion
    // would throw a version mismatch and silently fail. Hide the
    // reject button entirely post-apply instead of letting it no-op.
    if (applyState) return
    setRejecting(true)
    setPanelError(null)
    try {
      await window.muses?.outline.resolveProposal({
        bookId,
        proposalId: proposal.id,
        resolution: 'rejected',
        expectedVersion: docVersion,
      })
      onClose()
    } catch (err: unknown) {
      setRejecting(false)
      setPanelError(err instanceof Error ? err.message : String(err))
    }
  }, [rejecting, applyState, bookId, proposal.id, docVersion, onClose])

  const handleClose = useCallback(() => {
    clearCountdown()
    onClose()
  }, [clearCountdown, onClose])

  const resultByItemId = useMemo(() => {
    if (!applyState) return null
    const map = new Map<string, ItemBubbleStatus>()
    for (const r of applyState.results) {
      map.set(r.itemId, r.status)
    }
    return map
  }, [applyState])

  return (
    <div className="ow-staged-review" data-testid="ow-staged-review" role="dialog" aria-label="AI 提案审查">
      <div className="ow-staged-header">
        <span className="ow-staged-mode">{MODE_LABELS[proposal.mode]}</span>
        <span className="ow-staged-count">· 共 {proposal.items.length} 项</span>
        {/* MED-1 (tuna): hide 全部拒绝 once items have been applied.
            Post-apply the proposal isn't rejectable — the flow becomes
            revert-then-close. resolveProposal against the stale
            docVersion would mismatch and silently fail. */}
        {!applyState && (
          <button
            type="button"
            className="ow-staged-reject-all"
            onClick={() => void handleReject()}
            disabled={rejecting || applying}
          >
            {rejecting ? '拒绝中...' : '全部拒绝'}
          </button>
        )}
        <button
          type="button"
          className="ow-staged-close"
          onClick={handleClose}
          aria-label="关闭"
        >
          ×
        </button>
      </div>

      {panelError && (
        <div className="ow-staged-panel-error" role="alert" data-testid="ow-staged-panel-error">
          {panelError}
        </div>
      )}

      <ul className="ow-staged-items">
        {proposal.items.map((item) => {
          const isChecked = checkedIds.has(item.id)
          const isDisabled = !item.canApply
          const isDestructive = item.destructive
          const resultStatus = resultByItemId?.get(item.id)
          const disabledReason = displayDisabledReason(item, nodes)
          const targetLabel = displayTarget(item, nodes)
          const diffSummary = displayDiffSummary(item, nodes)
          const depLabels = item.dependsOn
            .map((depId) => itemLabelById.get(depId))
            .filter((label): label is string => label != null)

          return (
            <li
              key={item.id}
              className={`ow-staged-item${isDisabled ? ' disabled' : ''}${isDestructive ? ' destructive' : ''}`}
            >
              <label className="ow-staged-item-row" title={disabledReason ?? undefined}>
                <input
                  type="checkbox"
                  className="ow-staged-checkbox"
                  checked={isChecked}
                  disabled={isDisabled}
                  onChange={() => toggleItem(item.id)}
                />
                <span className="ow-staged-kind-icon" aria-hidden="true">
                  {KIND_ICONS[item.kind]}
                </span>
                <span className="ow-staged-kind-label">{displayKindLabel(item)}</span>
                <span className="ow-staged-target">
                  {targetLabel}
                </span>
              </label>

              {diffSummary && <div className="ow-staged-diff-summary">{diffSummary}</div>}

              {disabledReason && (
                <div className="ow-staged-disabled-reason">{disabledReason}</div>
              )}

              <div className="ow-staged-reason">{item.reason}</div>

              {depLabels.length > 0 && (
                <div className="ow-staged-deps">依赖: {depLabels.join(', ')}</div>
              )}

              {resultStatus && (
                <div className="ow-staged-result-slot">
                  <span
                    className={`card-badge card-badge--${RESULT_BADGE[resultStatus]}`}
                    data-testid={`ow-staged-result-${item.id}`}
                  >
                    {resultStatus === 'applied' ? '已应用' : resultStatus === 'skipped' ? '已跳过' : resultStatus === 'conflict' ? '冲突' : '失败'}
                  </span>
                </div>
              )}
            </li>
          )
        })}
      </ul>

      <div className="ow-staged-footer">
        {!applyState && (
          <button
            type="button"
            className="ow-staged-apply"
            onClick={() => void handleApply()}
            disabled={checkedCount === 0 || applying}
          >
            {applying ? '应用中...' : `应用所选 (${checkedCount})`}
          </button>
        )}

        {applyState && applyState.anyApplied && !reverted && revertCountdown != null && (
          <div className="ow-revert-toast" data-testid="ow-revert-toast">
            <span className="ow-revert-countdown">{revertCountdown}s</span>
            <button
              type="button"
              className="ow-revert-btn"
              onClick={() => void handleRevert()}
              disabled={reverting}
            >
              {reverting ? '撤销中...' : '撤销应用'}
            </button>
          </div>
        )}

        {reverted && (
          <div className="ow-revert-done" data-testid="ow-revert-done">
            已撤销
          </div>
        )}

        {applyState && !applyState.anyApplied && (
          <div className="ow-staged-no-applied">没有项目被应用</div>
        )}
      </div>
    </div>
  )
}
