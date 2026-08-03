import type { Session } from '../../../../shared/session'
import type { IpcRequest } from '../../../../shared/ipc-contract'
import { IconBook, IconChevronRight, IconRestore } from '../icons'

export interface AdoptToBookBannerProps {
  session: Session
  onAdopt: () => void
  onReview?: () => void
  onRecoverFoundation?: (
    command: IpcRequest['session:recover-foundation']['command'],
  ) => Promise<void>
  recoveryBusy?: boolean
  recoveryActionError?: string | null
}

export function AdoptToBookBanner({
  session,
  onAdopt,
  onReview,
  onRecoverFoundation,
  recoveryBusy = false,
  recoveryActionError,
}: AdoptToBookBannerProps) {
  const msgCount = session.messages.length
  const interview = session.foundationInterview
  const lifecycle = interview?.briefLifecycle
  const view = lifecycle?.view
  const operation = lifecycle?.operation
  const recovery = session.foundationRecovery
  const recoveryError = session.foundationRecoveryError
  const recoveryPending = Boolean(recovery || recoveryError)
  const canRestore = recovery?.backupStatus === 'verified' && Boolean(recovery.recoveryId)
  const canAdopt = !recoveryPending && (!interview || view?.adoptable === true)
  const title = recoveryPending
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
  const detail = recoveryPending
    ? recoveryActionError
      ? recoveryActionError
      : canRestore
        ? '已保留可验证隔离备份'
        : '隔离备份不可用，可从当前材料重开'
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
      role={recoveryPending ? 'alert' : 'status'}
      aria-live="polite"
    >
      <span className="adopt-banner-icon" aria-hidden="true">
        <IconBook />
      </span>
      <span className="adopt-banner-text">
        <strong>{title}</strong>
        <span className="adopt-banner-separator" aria-hidden="true">·</span>
        {detail}
      </span>
      {recoveryPending && canRestore && recovery?.recoveryId && onRecoverFoundation && (
        <button
          type="button"
          className="adopt-banner-btn adopt-banner-review-btn"
          disabled={recoveryBusy}
          onClick={() => {
            void onRecoverFoundation({ kind: 'restore', recoveryId: recovery.recoveryId! }).catch(() => {})
          }}
        >
          <IconRestore aria-hidden="true" />
          尝试恢复
        </button>
      )}
      {recoveryPending && onRecoverFoundation && (
        <button
          type="button"
          className="adopt-banner-btn"
          disabled={recoveryBusy}
          onClick={() => {
            const confirmed = window.confirm(
              '将清除当前异常 Foundation 状态，并用现有 Scratch 对话重新开始访谈。隔离备份仍会保留。是否继续？',
            )
            if (!confirmed) return
            void onRecoverFoundation({
              kind: 'restart',
              confirmed: true,
              ...(recovery?.recoveryId ? { expectedRecoveryId: recovery.recoveryId } : {}),
            }).catch(() => {})
          }}
        >
          以当前材料重新开始
          <IconChevronRight aria-hidden="true" />
        </button>
      )}
      {!recoveryPending && interview && onReview && (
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
