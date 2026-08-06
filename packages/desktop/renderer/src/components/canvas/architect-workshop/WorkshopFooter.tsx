import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { BookBibleDraftWithDiff } from '../../../../../shared/ipc-contract'
import { checkHarness, type HarnessResult } from '../../../../../shared/bookbible-diff'
import {
  IconCheck,
  IconEdit,
  IconRetry,
  IconSparkle,
  IconX,
} from '../../icons'

const HOLD_DURATION_MS = 1500

export interface WorkshopFooterProps {
  placement?: 'footer' | 'header'
  heading?: ReactNode
  supplementaryActions?: ReactNode
  mode: 'viewing' | 'editing' | 'running'
  running: boolean
  activeDraft: BookBibleDraftWithDiff | null
  activeIndex: number | null
  activeRevision: number
  finalIndex: number | null
  onClose?: () => void
  onRetry: () => void
  onCancelEdit: () => void
  onSaveEdit: () => void
  /** Save current edits as a forked revision with a user-supplied label. */
  onForkEdit?: () => void
  onRequestReaudit: () => void
  /** Format-blocked path: explicit structured save then re-audit. */
  onCompleteAndAudit?: () => void
  onSetFinal: () => void
  hasDirtyFields: boolean
  /** True while a manual save/fork commit is in flight. */
  isSaving?: boolean
  /** True while an AI revision session owns the draft persistence boundary. */
  revisionLocked?: boolean
  /** True when an autosaved sidecar exists for the active draft. */
  hasWorkingSidecar?: boolean
  /** Harness result computed from working content vs baseRevision
   *  content. Required to gate 申请重审 when a sidecar exists — without
   *  it the sidecar path skipped the harness entirely. */
  workingHarnessResult?: HarnessResult
  /** Active revision/sidecar format gate is needs_input or invalid. */
  formatBlocked?: boolean
  /**
   * Entered via needs_input/invalid; keep 补全并审核 after local edits make
   * the form valid (current formatBlocked may already be false).
   */
  formatRepairSession?: boolean
  /** Explicit V1 → V2 upgrade; archives the source draft and creates a blank V2 checkpoint. */
  onUpgradeFoundation?: () => void
  /** True while the durable V1 → V2 transaction is in flight. */
  isUpgradingFoundation?: boolean
}

export function WorkshopFooter({
  placement = 'footer',
  heading,
  supplementaryActions,
  mode,
  running,
  activeDraft,
  activeIndex,
  activeRevision,
  finalIndex,
  onClose,
  onRetry,
  onCancelEdit,
  onSaveEdit,
  onForkEdit,
  onRequestReaudit,
  onCompleteAndAudit,
  onSetFinal,
  hasDirtyFields,
  isSaving,
  revisionLocked,
  hasWorkingSidecar,
  workingHarnessResult,
  formatBlocked,
  formatRepairSession,
  onUpgradeFoundation,
  isUpgradingFoundation,
}: WorkshopFooterProps) {
  const showCompleteAndAudit = Boolean(
    onCompleteAndAudit && (formatBlocked || formatRepairSession),
  )
  const isFinal =
    finalIndex !== null &&
    finalIndex === activeIndex &&
    (activeDraft?.finalRevision ?? activeDraft?.activeRevision ?? 1) === activeRevision
  const updatesCurrentFinal =
    finalIndex !== null
    && finalIndex === activeIndex
    && activeDraft?.finalRevision !== undefined
    && activeDraft.finalRevision !== activeRevision
  const isChild = activeDraft?.parentIndex !== undefined
  const diffStats = activeDraft?.diffAgainstParent
  const harnessResult = diffStats ? checkHarness(diffStats) : null
  const isUnauditedManualEdit =
    activeDraft?.status === 'manual-edit' && activeDraft.auditReport === null
  const requiresHold = isUnauditedManualEdit && !isFinal
  const isGenerating = activeDraft?.status === 'generating'
  const setFinalBlockedBySidecar = hasWorkingSidecar === true && !isFinal

  const [holdProgress, setHoldProgress] = useState(0)
  const holdStartRef = useRef<number | null>(null)
  const rafRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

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
      cancelHold()
      onSetFinal()
    } else {
      rafRef.current = requestAnimationFrame(tick)
    }
  }, [cancelHold, onSetFinal])

  const startHold = useCallback(() => {
    holdStartRef.current = Date.now()
    rafRef.current = requestAnimationFrame(tick)
  }, [tick])

  const handleRequestReaudit = () => {
    // Spec §6 / Task 13: working revision + reaudit → confirm popup, then
    // auto-commit + audit. Without a sidecar we go straight to audit.
    if (hasWorkingSidecar) {
      const ok = window.confirm(
        '你还在编辑中，确定要先保存再提交审核吗？',
      )
      if (!ok) return
      // Issue save first (commits the sidecar). Audit follows the save chain
      // upstream via the existing flow.
      onSaveEdit()
      return
    }
    onRequestReaudit()
  }

  const handleSetFinal = () => {
    if (setFinalBlockedBySidecar) {
      window.alert('请先保存再定稿（当前有未保存编辑）')
      return
    }
    onSetFinal()
  }

  const wrapActions = (children: ReactNode): JSX.Element => {
    if (placement === 'header') {
      return (
        <header className="aw-header">
          <div className="aw-actions aw-actions-header" role="toolbar" aria-label="设定稿工作室控件">
            {children}
          </div>
        </header>
      )
    }
    return <footer className="aw-actions">{children}</footer>
  }

  if (mode === 'running' && placement === 'header') {
    return wrapActions(
      <>
        {onClose && (
          <button
            className="aw-btn"
            onClick={onClose}
            disabled
            title="当前任务完成后可返回写作"
          >
            <span aria-hidden>←</span>
            返回写作
          </button>
        )}
        {heading}
        <span className="aw-actions-spacer" />
      </>,
    )
  }

  if (mode === 'editing') {
    return wrapActions(
      <>
        {heading}
        {heading ? <span className="aw-actions-spacer" /> : null}
        {placement === 'footer' ? (
          <>
            <button
              className="aw-btn aw-btn-primary"
              onClick={onSaveEdit}
              disabled={running || revisionLocked || isSaving || !hasDirtyFields}
              title="把当前编辑作为新版本保存"
            >
              {isSaving ? (
                <span className="aw-spinner aw-spinner-chip" aria-hidden />
              ) : (
                <IconCheck size={13} />
              )}
              保存
            </button>
            <button
              className="aw-btn"
              onClick={onForkEdit ?? onSaveEdit}
              disabled={running || revisionLocked || isSaving || !hasDirtyFields}
              title="保存当前编辑为新版本，并指定版本名称"
            >
              <IconSparkle size={13} />
              保存为新版本
            </button>
          </>
        ) : null}
        {showCompleteAndAudit ? (
          <button
            className="aw-btn"
            onClick={onCompleteAndAudit}
            disabled={running || revisionLocked || isSaving || isGenerating}
            title="先结构化保存当前补全，再提交审核；格式门禁失败会留在待补全状态"
          >
            <IconEdit size={13} />
            补全并审核
          </button>
        ) : null}
        {supplementaryActions}
        {!heading ? <span className="aw-actions-spacer" /> : null}
        <button
          className="aw-btn"
          onClick={onCancelEdit}
          disabled={running || revisionLocked}
        >
          取消
        </button>
      </>,
    )
  }

  return wrapActions(
    <>
      {onClose && (
        <button
          className="aw-btn"
          onClick={onClose}
          disabled={running || isGenerating}
          title="返回写作（不会改变当前设定稿状态）"
        >
          {placement === 'header' ? <span aria-hidden>←</span> : <IconX size={13} />}
          返回写作
        </button>
      )}
      {heading}
      {heading ? <span className="aw-actions-spacer" /> : null}
      <button
        className="aw-btn"
        onClick={onRetry}
        disabled={running || revisionLocked || isGenerating}
        title={showCompleteAndAudit ? '重新起草整份设定稿（非本地重置）' : '重新起草一份新的设定稿'}
      >
        <IconRetry size={13} />
        {showCompleteAndAudit ? 'Retry 整稿' : 'Retry'}
      </button>
      {onUpgradeFoundation ? (
        <button
          className="aw-btn"
          onClick={onUpgradeFoundation}
          disabled={running || revisionLocked || isSaving || isUpgradingFoundation}
          title="保留当前 V1 草稿为历史，创建可继续生成的 V2 Codex 草稿；不会自动发起模型请求"
        >
          <IconSparkle size={13} />
          {isUpgradingFoundation ? '升级中…' : '升级 V2 Codex'}
        </button>
      ) : null}
      {showCompleteAndAudit ? (
        <button
          className="aw-btn aw-btn-primary"
          onClick={onCompleteAndAudit}
          disabled={running || revisionLocked || isSaving || isGenerating}
          title="先结构化保存当前补全，再提交审核；格式门禁失败会留在待补全状态"
        >
          <IconEdit size={13} />
          补全并审核
        </button>
      ) : (isUnauditedManualEdit && isChild) || hasWorkingSidecar ? (() => {
        // Pick the harness result that applies to the current entry path:
        // sidecar takes precedence (modern revision flow), legacy
        // manual-edit child falls back to the parent-vs-child diff harness.
        const activeHarness: HarnessResult | null =
          hasWorkingSidecar
            ? workingHarnessResult ?? null
            : harnessResult
        const harnessPassed = activeHarness?.passed ?? false
        const harnessReason =
          activeHarness?.reason ?? 'harness check pending'
        return (
          <button
            className="aw-btn"
            onClick={handleRequestReaudit}
            disabled={running || revisionLocked || isGenerating || !harnessPassed}
            title={
              harnessPassed
                ? hasWorkingSidecar
                  ? '保存当前编辑并提交重审'
                  : '把修订内容 + 上次反馈送 reviewer 重审（主分盲审 + 修订针对性独立维度）'
                : harnessReason
            }
          >
            <IconSparkle size={13} />
            申请重审
          </button>
        )
      })() : null}
      {supplementaryActions}
      {!heading ? <span className="aw-actions-spacer" /> : null}
      <button
        className={`aw-btn${showCompleteAndAudit ? '' : ' aw-btn-primary'}${requiresHold ? ' aw-btn-final-hold' : ''}${formatBlocked ? ' aw-btn-format-blocked' : ''}`}
        onClick={requiresHold ? undefined : handleSetFinal}
        onMouseDown={requiresHold && !running && !revisionLocked && !setFinalBlockedBySidecar ? startHold : undefined}
        onMouseUp={requiresHold ? cancelHold : undefined}
        onMouseLeave={requiresHold ? cancelHold : undefined}
        onTouchStart={requiresHold && !running && !revisionLocked && !setFinalBlockedBySidecar ? startHold : undefined}
        onTouchEnd={requiresHold ? cancelHold : undefined}
        onTouchCancel={requiresHold ? cancelHold : undefined}
        style={
          requiresHold
            ? ({ '--hold-progress': `${holdProgress * 100}%` } as React.CSSProperties)
            : undefined
        }
        disabled={
          !activeDraft ||
          (running && !requiresHold) ||
          revisionLocked ||
          isFinal ||
          isGenerating ||
          setFinalBlockedBySidecar
        }
        title={
          setFinalBlockedBySidecar
            ? '请先保存再定稿（有未保存编辑）'
            : formatBlocked || formatRepairSession
              ? '格式未通过时无法定稿；长按仅跳过审核，不能绕过格式门禁'
              : requiresHold
                ? '请先申请重审通过；或长按 1.5s 强制 finalize 跳过 audit'
                : isFinal
                  ? '已经是最终稿'
                  : updatesCurrentFinal
                    ? '采用当前 revision，并原子更新定稿简介'
                    : '将此稿作为正式 bookBible（写入磁盘 + 关闭工作室）'
        }
      >
        <IconCheck size={13} />
        {holdProgress > 0
          ? `强制 finalize 中... ${Math.floor(holdProgress * 100)}%`
          : isFinal
            ? '当前最终稿'
            : updatesCurrentFinal
              ? '采用并更新定稿'
              : '选为最终稿'}
      </button>
    </>,
  )
}
