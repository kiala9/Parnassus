import type { SectionRewriteTarget } from './useSectionRewrite'
import { SectionRewriteToolbar } from './SectionRewriteToolbar'

export interface SemanticRewriteReviewProps {
  target: SectionRewriteTarget
}

/**
 * Accept/restore/stop surface for Hook/volume semantic revision sessions.
 * Does not mount CM6 or any raw source editor — preview is canonical text only.
 */
export function SemanticRewriteReview({
  target,
}: SemanticRewriteReviewProps): JSX.Element {
  const { slot } = target
  const declined = slot.declined
  const preview = slot.view === 'old' ? slot.originalText : slot.candidate
  const empty = preview.trim().length === 0

  return (
    <div
      className="aw-semantic-rewrite-review"
      data-phase={slot.phase}
      role="region"
      aria-label="语义改写审阅"
    >
      <div className="aw-semantic-rewrite-head">
        <strong>语义改写审阅</strong>
        <span>
          {slot.phase === 'streaming'
            ? '生成中…'
            : slot.phase === 'error'
              ? '改写失败'
              : declined
                ? '模型判断无需修改'
                : '待确认采纳'}
        </span>
      </div>
      <pre
        className={`aw-semantic-rewrite-preview${empty && !declined ? ' is-empty' : ''}`}
        data-view={slot.view}
        data-declined={declined ? 'true' : undefined}
      >
        {declined
          ? declined.reason
          : empty
            ? (slot.phase === 'streaming' ? '等待语义改写结果…' : '（改动未产生可预览的文本差异）')
            : preview}
      </pre>
      <SectionRewriteToolbar
        phase={slot.phase}
        charCount={slot.charCount}
        error={slot.error}
        view={slot.view}
        onToggleView={target.onToggleView}
        onAccept={target.onAccept}
        onRestore={target.onRestore}
        onStop={target.onStop}
        onRetry={target.onRetry}
        acceptDisabled={slot.acceptDisabled}
      />
    </div>
  )
}
