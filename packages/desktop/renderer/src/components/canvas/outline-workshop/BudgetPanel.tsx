import { useState } from 'react'

export interface BudgetPanelProps {
  readonly volumeTitle: string
  readonly currentCount: number
  readonly targetChapterCount?: number
  readonly onConfirm: (expectedChapterCount: number) => void
  readonly onCancel: () => void
}

const THRESHOLD = 15
const SLIDER_MAX = 30

export function BudgetPanel({
  volumeTitle,
  currentCount,
  targetChapterCount,
  onConfirm,
  onCancel,
}: BudgetPanelProps) {
  const remaining = targetChapterCount !== undefined ? targetChapterCount - currentCount : undefined
  const defaultExpected = remaining !== undefined ? Math.min(remaining, 10) : 10
  const [expected, setExpected] = useState(Math.max(1, defaultExpected))
  const [stage2, setStage2] = useState(false)

  const overThreshold = expected > THRESHOLD
  const projectedTotal = currentCount + expected

  const handleStart = () => {
    if (overThreshold) {
      setStage2(true)
      return
    }
    onConfirm(expected)
  }

  const handleConfirmStage2 = () => {
    onConfirm(expected)
  }

  if (stage2) {
    return (
      <div
        className="ow-draft-guard-scrim"
        onClick={(e) => {
          if (e.target === e.currentTarget) setStage2(false)
        }}
      >
        <div className="ow-budget-stage2" role="dialog" aria-modal="true">
          <div className="ow-budget-stage2-title">一次展开 {expected} 章,确定?</div>
          <div className="ow-budget-stage2-body">
            一次生成这么多章,AI 要在<b>很长的上下文</b>里连续往下写 —— 越到后面注意力越分散,<b>后段章节质量容易下滑</b>;同时这一批的 <b>token 支出</b>也明显更高。分两三波展开通常更稳。
          </div>
          <div className="ow-budget-stage2-est">
            <div className="ow-budget-stage2-est-item">
              <div className="ow-budget-stage2-est-key">本次新增</div>
              <div className="ow-budget-stage2-est-val">{expected} 章</div>
            </div>
            <div className="ow-budget-stage2-est-item">
              <div className="ow-budget-stage2-est-key">上下文</div>
              <div className="ow-budget-stage2-est-val">长 · 偏高</div>
            </div>
            <div className="ow-budget-stage2-est-item">
              <div className="ow-budget-stage2-est-key">支出</div>
              <div className="ow-budget-stage2-est-val">~1.5×</div>
            </div>
          </div>
          <div className="ow-draft-guard-foot">
            <button
              type="button"
              className="ow-draft-guard-cancel"
              onClick={() => setStage2(false)}
            >
              回去改小
            </button>
            <button
              type="button"
              className="ow-draft-guard-go"
              onClick={handleConfirmStage2}
            >
              仍要展开 {expected} 章
            </button>
          </div>
        </div>
      </div>
    )
  }

  const targetDisplay = targetChapterCount !== undefined ? targetChapterCount : '—'
  const targetPct = targetChapterCount !== undefined && targetChapterCount > 0
    ? Math.min(100, Math.round((currentCount / targetChapterCount) * 100))
    : 0
  const remainingDisplay = remaining !== undefined ? `剩余 ${remaining}` : '未设目标'

  return (
    <div
      className="ow-draft-guard-scrim"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div className="ow-budget-panel" role="dialog" aria-modal="true">
        <div className="ow-budget-head">
          <div className="ow-budget-head-title">
            <span className="ow-budget-spark">✦</span> 展开本卷 · 章数预算
          </div>
          <div className="ow-budget-head-vol">{volumeTitle}</div>
        </div>

        <div className="ow-budget-row">
          <div className="ow-budget-row-lbl">
            <span>本卷目标</span>
            <span className="ow-budget-row-hint">只读 · 在卷头/起新卷处改</span>
          </div>
          <div className="ow-budget-target">
            <span className="ow-budget-target-now">{currentCount}</span>
            <span className="ow-budget-target-sep">/</span>
            <span className="ow-budget-target-now">{targetDisplay}</span>
            {targetChapterCount !== undefined && targetChapterCount > 0 && (
              <span className="ow-budget-target-bar" aria-hidden="true">
                <i style={{ width: `${targetPct}%` }} />
              </span>
            )}
            <span className="ow-budget-target-remaining">{remainingDisplay}</span>
          </div>
        </div>

        <div className="ow-budget-row">
          <div className="ow-budget-row-lbl">
            <span>本次预计章数</span>
            <span className="ow-budget-row-hint">单批 · 一次性</span>
          </div>
          <div className="ow-budget-slider-wrap">
            <input
              type="range"
              className="ow-budget-slider"
              min={1}
              max={SLIDER_MAX}
              value={expected}
              onChange={(e) => setExpected(Number(e.target.value))}
              aria-valuenow={expected}
              aria-valuemin={1}
              aria-valuemax={SLIDER_MAX}
            />
            <div className="ow-budget-scale">
              <span>1</span>
              <span>{THRESHOLD}</span>
              <span>{SLIDER_MAX}</span>
            </div>
          </div>
          <div className="ow-budget-proj">
            本次展开 <b>~{expected} 章</b>
            <span className="ow-budget-proj-arrow">→</span>
            本卷 <b>{currentCount}</b> → <b>{projectedTotal} / {targetDisplay}</b>
            {targetChapterCount !== undefined && projectedTotal < targetChapterCount
              ? '(未达目标,卷不收束,可再展开)'
              : targetChapterCount !== undefined && projectedTotal >= targetChapterCount
                ? '(达到目标,本次后卷可收束)'
                : ''}
          </div>
          {overThreshold && (
            <div className="ow-budget-inwarn">
              <b>本次 {expected} 章 偏大。</b>单批展开过多,AI 在长上下文里持续输出,后段章节质量易下滑;这一批 token 支出也更高。建议拆成两三波。
            </div>
          )}
        </div>

        <div className="ow-draft-guard-foot">
          <button type="button" className="ow-draft-guard-cancel" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className={`ow-draft-guard-go${overThreshold ? ' ow-budget-go-over' : ''}`}
            onClick={handleStart}
          >
            ✦ 开始展开
          </button>
        </div>
      </div>
    </div>
  )
}
