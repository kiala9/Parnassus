interface Props {
  readonly chapter: number
  /** Use the already-generated plan (run honors it via skipPlanning). */
  readonly onUsePlan: () => void
  /** Ignore the persisted plan; let the run do its own internal planning. */
  readonly onIgnorePlan: () => void
  readonly onCancel: () => void
}

// Pre-launch gate shown when "开始第X章" is pressed on a chapter that
// already has an approved execution plan but the plan is stale/outdated.
// Clones PipelineCertGuardModal's scrim/dialog shape and reuses its
// .pipe-guard-* CSS (globals.css) — three choices: 取消 / 不使用此纲 / 用旧计划.
export function PipelinePlanGateModal({ chapter, onUsePlan, onIgnorePlan, onCancel }: Props) {
  return (
    <div
      className="pipe-guard-scrim"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div className="pipe-guard" role="dialog" aria-label={`第 ${chapter} 章执行计划已过时`}>
        <div className="pipe-guard-title">第 {chapter} 章执行计划已过时</div>
        <div className="pipe-guard-body">
          大纲在此计划生成后发生过改动。是用已生成的旧计划来跑，还是让 pipeline 重新落实新计划？
        </div>
        <div className="pipe-guard-foot">
          <button type="button" className="pipe-guard-cancel" onClick={onCancel}>
            取消
          </button>
          <button type="button" className="pipe-guard-anyway" onClick={onIgnorePlan}>
            不使用此纲
          </button>
          <button type="button" className="pipe-guard-go" onClick={onUsePlan}>
            用旧计划
          </button>
        </div>
      </div>
    </div>
  )
}
