interface Props {
  readonly chapter: number
  readonly onCertifyAndBegin: () => void
  readonly onBeginAnyway: () => void
  readonly onCancel: () => void
  readonly error?: string
}
export function PipelineCertGuardModal({ chapter, onCertifyAndBegin, onBeginAnyway, onCancel, error }: Props) {
  return (
    <div className="pipe-guard-scrim" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onCancel() }}>
      <div className="pipe-guard" role="dialog" aria-label={`第 ${chapter} 章大纲尚未认证`}>
        <div className="pipe-guard-title">第 {chapter} 章大纲尚未认证</div>
        <div className="pipe-guard-body">未认证的大纲不会作为 Pipeline 的依据——直接进入可能让模型跑飞。</div>
        {error && <div className="pipe-guard-error">{error}</div>}
        <div className="pipe-guard-foot">
          <button type="button" className="pipe-guard-cancel" onClick={onCancel}>取消</button>
          <button type="button" className="pipe-guard-anyway" onClick={onBeginAnyway}>仍然进入</button>
          <button type="button" className="pipe-guard-go" onClick={onCertifyAndBegin}>认证并进入</button>
        </div>
      </div>
    </div>
  )
}
