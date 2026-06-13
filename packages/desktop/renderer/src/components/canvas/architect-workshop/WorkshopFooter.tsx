import { useCallback, useEffect, useRef, useState } from 'react'
import type { BookBibleDraftWithDiff } from '../../../../../shared/ipc-contract'
import { checkHarness } from '../../../../../shared/bookbible-diff'
import {
  IconCheck,
  IconEdit,
  IconRetry,
  IconSparkle,
  IconX,
} from '../../icons'

const HOLD_DURATION_MS = 1500

export interface WorkshopFooterProps {
  editing: boolean
  running: boolean
  activeDraft: BookBibleDraftWithDiff | null
  activeIndex: number | null
  finalIndex: number | null
  onClose?: () => void
  onRetry: () => void
  onStartEdit: () => void
  onCancelEdit: () => void
  onSaveEdit: () => void
  onRequestReaudit: () => void
  onSetFinal: () => void
}

export function WorkshopFooter({
  editing,
  running,
  activeDraft,
  activeIndex,
  finalIndex,
  onClose,
  onRetry,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onRequestReaudit,
  onSetFinal,
}: WorkshopFooterProps) {
  const isFinal = finalIndex !== null && finalIndex === activeIndex
  const isChild = activeDraft?.parentIndex !== undefined
  const diffStats = activeDraft?.diffAgainstParent
  const harnessResult = diffStats ? checkHarness(diffStats) : null
  const isUnauditedManualEdit =
    activeDraft?.status === 'manual-edit' && activeDraft.auditReport === null
  const requiresHold = isUnauditedManualEdit && !isFinal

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

  if (editing) {
    return (
      <footer className="aw-actions">
        <button
          className="aw-btn aw-btn-primary"
          onClick={onSaveEdit}
          disabled={running}
        >
          <IconCheck size={13} />
          保存为新稿
        </button>
        <button
          className="aw-btn"
          onClick={onCancelEdit}
          disabled={running}
        >
          取消
        </button>
      </footer>
    )
  }

  return (
    <footer className="aw-actions">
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
        onClick={onRetry}
        disabled={running}
        title="重新起草一份新的设定稿"
      >
        <IconRetry size={13} />
        Retry
      </button>
      <button
        className="aw-btn"
        onClick={onStartEdit}
        disabled={!activeDraft || running}
        title="基于当前稿手动编辑，保存为新稿"
      >
        <IconEdit size={13} />
        手动编辑
      </button>
      {isUnauditedManualEdit && isChild && (
        <button
          className="aw-btn"
          onClick={onRequestReaudit}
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
        onClick={requiresHold ? undefined : onSetFinal}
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
    </footer>
  )
}
