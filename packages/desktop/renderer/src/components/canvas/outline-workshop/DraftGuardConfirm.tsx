interface DraftGuardConfirmProps {
  readonly lastTitle: string
  readonly onProceed: () => void
  readonly onCancel: () => void
}

export function DraftGuardConfirm({ lastTitle, onProceed, onCancel }: DraftGuardConfirmProps) {
  return (
    <div
      className="ow-draft-guard-scrim"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div className="ow-draft-guard" role="dialog" aria-modal="true">
        <div className="ow-draft-guard-title">最后一章还是未认证草稿</div>
        <div className="ow-draft-guard-body">
          「{lastTitle}」尚未认证。确定再起下一章？也可以先去完善它。
        </div>
        <div className="ow-draft-guard-foot">
          <button type="button" className="ow-draft-guard-cancel" onClick={onCancel}>
            取消
          </button>
          <button type="button" className="ow-draft-guard-go" onClick={onProceed}>
            继续起下一章
          </button>
        </div>
      </div>
    </div>
  )
}
