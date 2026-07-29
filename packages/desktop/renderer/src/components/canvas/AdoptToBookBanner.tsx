import type { Session } from '../../../../shared/session'
import { IconBook, IconChevronRight } from '../icons'

export interface AdoptToBookBannerProps {
  session: Session
  onAdopt: () => void
}

export function AdoptToBookBanner({ session, onAdopt }: AdoptToBookBannerProps) {
  const msgCount = session.messages.length
  const interview = session.foundationInterview
  const canAdopt = !interview || interview.status === 'confirmed'
  return (
    <div className="adopt-banner" aria-label="草稿会话状态">
      <span className="adopt-banner-icon" aria-hidden="true">
        <IconBook />
      </span>
      <span className="adopt-banner-text">
        <strong>{interview?.confirmedBrief ? 'Foundation Brief 已确认' : '草稿会话'}</strong>
        <span className="adopt-banner-separator" aria-hidden="true">·</span>
        {interview && !interview.confirmedBrief
          ? `立项访谈${interview.status === 'paused' ? '已暂停' : '进行中'}`
          : `${msgCount} 条消息`}
      </span>
      {canAdopt && (
        <button type="button" className="adopt-banner-btn" onClick={onAdopt}>
          转为新书
          <IconChevronRight aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
