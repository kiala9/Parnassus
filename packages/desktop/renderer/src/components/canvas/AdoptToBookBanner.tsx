import type { Session } from '../../../../shared/session'

export interface AdoptToBookBannerProps {
  session: Session
  onAdopt: () => void
}

export function AdoptToBookBanner({ session, onAdopt }: AdoptToBookBannerProps) {
  const msgCount = session.messages.length
  return (
    <div className="adopt-banner">
      <span className="adopt-banner-icon" aria-hidden="true">🌱</span>
      <span className="adopt-banner-text">
        草稿会话 · 已有 {msgCount} 条消息
      </span>
      <button type="button" className="adopt-banner-btn" onClick={onAdopt}>
        转为新书
      </button>
    </div>
  )
}
