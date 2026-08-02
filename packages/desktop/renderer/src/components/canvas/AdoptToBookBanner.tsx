import type { Session } from '../../../../shared/session'
import { IconBook, IconChevronRight } from '../icons'

export interface AdoptToBookBannerProps {
  session: Session
  onAdopt: () => void
  onReview?: () => void
}

export function AdoptToBookBanner({ session, onAdopt, onReview }: AdoptToBookBannerProps) {
  const msgCount = session.messages.length
  const interview = session.foundationInterview
  const lifecycle = interview?.briefLifecycle
  const view = lifecycle?.view
  const operation = lifecycle?.operation
  const recoveryError = session.foundationRecoveryError
  const canAdopt = !recoveryError && (!interview || view?.adoptable === true)
  const title = recoveryError
    ? 'Foundation 数据待恢复'
    : !interview
    ? '草稿会话'
    : operation?.kind === 'generating'
      ? 'Foundation Brief 更新中'
      : view?.phase === 'candidate' && view.candidateState === 'ready'
        ? '新版 Foundation Brief 待确认'
        : view?.freshness === 'stale'
          ? 'Foundation Brief 待复核'
          : view?.freshness === 'fresh'
            ? 'Foundation Brief 已确认'
            : '立项访谈进行中'
  const detail = recoveryError
    ? '异常状态已隔离备份'
    : !interview
    ? `${msgCount} 条消息`
    : view?.phase === 'candidate' && view.candidateState === 'ready'
      ? '请复核后确认'
      : view?.freshness === 'stale'
        ? '已保留旧稿'
        : view?.commentGate.kind === 'unresolved'
        ? `${view.commentGate.commentIds.length} 条 Comment 待确认`
        : interview.status === 'paused'
            ? '已暂停'
            : `${msgCount} 条消息`
  return (
    <div
      className="adopt-banner"
      aria-label="草稿会话状态"
      role={recoveryError ? 'alert' : 'status'}
      aria-live="polite"
      {...(recoveryError ? { title: recoveryError } : {})}
    >
      <span className="adopt-banner-icon" aria-hidden="true">
        <IconBook />
      </span>
      <span className="adopt-banner-text">
        <strong>{title}</strong>
        <span className="adopt-banner-separator" aria-hidden="true">·</span>
        {detail}
      </span>
      {interview && onReview && (
        <button type="button" className="adopt-banner-btn adopt-banner-review-btn" onClick={onReview}>
          复核 Brief
          <IconChevronRight aria-hidden="true" />
        </button>
      )}
      {canAdopt && (
        <button type="button" className="adopt-banner-btn" onClick={onAdopt}>
          转为新书
          <IconChevronRight aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
