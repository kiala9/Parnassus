import { IconCheck, IconRetry, IconSquare, IconX } from '../icons'
import type { RxView } from './transcript/boards/redaction-lifecycle'

export type RedactionToolbarProps = {
  phase: 'streaming' | 'done' | 'error'
  charCount: number
  modelLabel?: string | undefined
  error?: string | null | undefined
  errorDisplay?: 'message' | 'icon' | undefined
  view: RxView
  onToggleView: () => void
  onAccept: () => void
  onReject: () => void
  onStop: () => void
  onRetry: () => void
  /** When true, Accept stays visible but cannot re-submit (typed format block). */
  acceptDisabled?: boolean | undefined
  /** When true, Retry stays visible but cannot start a duplicate generation. */
  retryDisabled?: boolean | undefined
  ariaLabel?: string | undefined
  acceptLabel?: string | undefined
  retryLabel?: string | undefined
  rejectLabel?: string | undefined
}

function ViewButton({ view, onToggleView }: Pick<RedactionToolbarProps, 'view' | 'onToggleView'>) {
  return (
    <button
      className="rx-btn rx-btn-view"
      onClick={onToggleView}
      title={view === 'new' ? '原地查看原文（纯视图，接受仍落改文）' : '切回改文'}
      aria-label={view === 'new' ? '看原文' : '看改文'}
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M8 3 4 7l4 4" />
        <path d="M4 7h16" />
        <path d="m16 21 4-4-4-4" />
        <path d="M20 17H4" />
      </svg>
      {view === 'new' ? '看原文' : '看改文'}
    </button>
  )
}

export function RedactionToolbar(props: RedactionToolbarProps) {
  const ariaLabel = props.ariaLabel ?? 'AI 润色'
  const acceptLabel = props.acceptLabel ?? '接受'
  const acceptActionLabel = props.acceptLabel ?? '接受修改'
  const retryLabel = props.retryLabel ?? '重试'
  const retryActionLabel = props.retryLabel ?? '重试生成'
  const rejectLabel = props.rejectLabel ?? '还原'
  const rejectActionLabel = props.rejectLabel ?? '放弃并还原'
  const model = props.modelLabel && (
    <span className="rx-model" data-testid="ed-rw-model" title={props.modelLabel}>{props.modelLabel}</span>
  )
  const error = props.error
    ? props.errorDisplay === 'icon'
      ? (
          <span
            className="rx-error-icon"
            role="img"
            tabIndex={0}
            aria-label={props.error}
            title={props.error}
          >
            !
          </span>
        )
      : <span className="rx-error" role="alert" title={props.error}>{props.error}</span>
    : null

  if (props.phase === 'streaming') {
    return (
      <div className="rx-toolbar" data-phase="streaming" role="toolbar" aria-label={ariaLabel}>
        {model}
        <span className="stat"><span className="sp" aria-hidden="true" />显影中 · {props.charCount} 字</span>
        <button className="rx-btn" onClick={props.onStop} title="停止生成" aria-label="停止生成">
          <IconSquare size={11} />停止
        </button>
      </div>
    )
  }

  if (props.phase === 'error') {
    return (
      <div className="rx-toolbar" data-phase="error" role="toolbar" aria-label={ariaLabel}>
        <span className="rx-error" role="alert" title={props.error ?? undefined}>生成失败{props.error ? `：${props.error}` : ''}</span>
        <button className="rx-btn" onClick={props.onRetry} disabled={Boolean(props.retryDisabled)} title={retryActionLabel} aria-label={retryActionLabel}><IconRetry size={12} />{retryLabel}</button>
        <button className="rx-btn rej" onClick={props.onReject} title="关闭" aria-label="关闭"><IconX size={13} />关闭</button>
      </div>
    )
  }

  return (
    <div className="rx-toolbar" data-phase="done" role="toolbar" aria-label={ariaLabel}>
      {model}
      {error}
      <ViewButton view={props.view} onToggleView={props.onToggleView} />
      <button
        className="rx-btn acc"
        onClick={props.onAccept}
        disabled={Boolean(props.acceptDisabled)}
        title={props.acceptDisabled ? (props.error ?? '无法接受修改') : acceptActionLabel}
        aria-label={acceptActionLabel}
      >
        <IconCheck size={13} />{acceptLabel}
      </button>
      <button className="rx-btn" onClick={props.onRetry} disabled={Boolean(props.retryDisabled)} title={retryActionLabel} aria-label={retryActionLabel}><IconRetry size={12} />{retryLabel}</button>
      <button className="rx-btn rej" onClick={props.onReject} title={rejectActionLabel} aria-label={rejectActionLabel}><IconX size={13} />{rejectLabel}</button>
    </div>
  )
}
