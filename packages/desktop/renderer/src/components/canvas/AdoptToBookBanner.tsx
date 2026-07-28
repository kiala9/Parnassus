import type { Session } from '../../../../shared/session'
import { IconBook, IconChevronRight } from '../icons'

export interface AdoptToBookBannerProps {
  session: Session
  onAdopt: () => void
}

export function AdoptToBookBanner({ session, onAdopt }: AdoptToBookBannerProps) {
  const msgCount = session.messages.length
  return (
    <div className="adopt-banner" aria-label="草稿会话状态">
      <span className="adopt-banner-icon" aria-hidden="true">
        <IconBook />
      </span>
      <span className="adopt-banner-text">
        <strong>草稿会话</strong>
        <span className="adopt-banner-separator" aria-hidden="true">·</span>
        {msgCount} 条消息
      </span>
      <button type="button" className="adopt-banner-btn" onClick={onAdopt}>
        转为新书
        <IconChevronRight aria-hidden="true" />
      </button>
    </div>
  )
}
