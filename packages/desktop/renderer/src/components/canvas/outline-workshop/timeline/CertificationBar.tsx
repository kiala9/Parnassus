import type { OutlineNode } from '@muses/writing-contracts'

interface CertificationBarProps {
  readonly node: OutlineNode
  readonly hasDirtyEdits: boolean
  readonly onCertify?: () => void
  readonly onMarkStale?: () => void
}

export function CertificationBar({
  node,
  hasDirtyEdits,
  onCertify,
  onMarkStale,
}: CertificationBarProps) {
  const isCertified = node.synopsis.reviewState === 'certified'
  // Block certification while there are unsaved edits — certifying a
  // version the author has not committed would mis-attribute the
  // certification snapshot. The author has to save (or discard) first.
  const certifyDisabled = !onCertify || hasDirtyEdits

  return (
    <div className={`ow-cert-bar${isCertified ? ' certified' : ''}`}>
      <span className="ow-cert-lead">
        <span className="ow-cert-icon" aria-hidden="true">
          {isCertified ? '✓' : '○'}
        </span>
        <span className={`ow-cert-text${isCertified ? ' certified' : ''}`}>
          {isCertified ? '本章大纲已认证 (APPROVED)' : '本章大纲待认证 (PENDING)'}
        </span>
      </span>
      {isCertified ? (
        onMarkStale && (
          <button
            type="button"
            className="ow-cert-btn"
            onClick={onMarkStale}
            disabled={hasDirtyEdits}
            title={hasDirtyEdits ? '先保存或丢弃当前编辑再重开' : undefined}
          >
            重开编辑
          </button>
        )
      ) : (
        onCertify && (
          <button
            type="button"
            className="ow-cert-btn primary"
            onClick={onCertify}
            disabled={certifyDisabled}
            title={hasDirtyEdits ? '先保存当前编辑再认证' : undefined}
          >
            认证大纲
          </button>
        )
      )}
      {!isCertified && (
        <div className="ow-cert-gate">认证后方可启动 Pipeline</div>
      )}
    </div>
  )
}
