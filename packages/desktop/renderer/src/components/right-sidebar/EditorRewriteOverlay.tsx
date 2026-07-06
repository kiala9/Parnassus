import { createPortal } from 'react-dom'
import { IconCheck, IconRetry, IconX, IconSquare } from '../icons'
import type { SelectionRect } from './EditorSelectionOverlay'

export type RewritePhase = 'streaming' | 'done' | 'error'

interface EditorRewriteOverlayProps {
  rect: SelectionRect | null
  phase: RewritePhase
  error?: string | null
  /** Display name of the model running this rewrite (streaming AND done —
   *  the done phase used to drop it; boss device review 2026-07-06). */
  model?: string | undefined
  /** RX 原文↔改文 view toggle (done phase; pure view — accept lands 改文). */
  view?: 'new' | 'old'
  onToggleView?: (() => void) | undefined
  onStop: () => void
  onAccept: () => void
  onRetry: () => void
  onReject: () => void
}

/**
 * Phase-aware floating toolbar for an in-place rewrite, anchored to the bound
 * region (not the live selection) so it neither jitters as text streams in nor
 * follows an unrelated selection afterwards.
 *
 * - streaming: spinner + Stop (Retry/Discard are inapplicable mid-flight)
 * - done:      Accept / Retry / Revert
 * - error:     message + Retry / Dismiss
 */
export function EditorRewriteOverlay({
  rect,
  phase,
  error,
  model,
  view = 'new',
  onToggleView,
  onStop,
  onAccept,
  onRetry,
  onReject,
}: EditorRewriteOverlayProps) {
  if (typeof document === 'undefined' || !rect) return null

  const style = {
    top: `${rect.top - 44}px`,
    left: `${rect.left}px`,
  }

  let body: React.ReactNode
  if (phase === 'streaming') {
    body = (
      <>
        <span className="ed-rw-status">
          <span className="ed-rw-dot" aria-hidden="true">●</span>
          <span>生成中</span>
          {model && (
            <span className="ed-rw-model" data-testid="ed-rw-model" title={model}>
              {model}
            </span>
          )}
        </span>
        <span className="ed-tb-sep" />
        <button
          className="ed-tb-btn ed-rewrite-btn-stop"
          onClick={onStop}
          title="停止生成"
          aria-label="停止生成"
        >
          <IconSquare size={11} />
          <span style={{ fontSize: '11px', marginLeft: '4px', fontWeight: 500 }}>停止</span>
        </button>
      </>
    )
  } else if (phase === 'error') {
    body = (
      <>
        <span className="ed-rw-error" title={error ?? undefined}>
          生成失败{error ? `：${error}` : ''}
        </span>
        <span className="ed-tb-sep" />
        <button
          className="ed-tb-btn ed-rewrite-btn-retry"
          onClick={onRetry}
          title="重试生成"
          aria-label="重试生成"
          style={{ color: 'var(--brand)' }}
        >
          <IconRetry size={12} />
          <span style={{ fontSize: '11px', marginLeft: '4px', fontWeight: 500 }}>重试</span>
        </button>
        <button
          className="ed-tb-btn ed-rewrite-btn-reject"
          onClick={onReject}
          title="关闭"
          aria-label="关闭"
          style={{ color: 'var(--text-3)' }}
        >
          <IconX size={13} />
          <span style={{ fontSize: '11px', marginLeft: '4px', fontWeight: 500 }}>关闭</span>
        </button>
      </>
    )
  } else {
    body = (
      <>
        {model && (
          <>
            <span className="ed-rw-model" data-testid="ed-rw-model" title={model}>
              {model}
            </span>
            <span className="ed-tb-sep" />
          </>
        )}
        {onToggleView && (
          <button
            className="ed-tb-btn ed-rewrite-btn-view"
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
            <span style={{ fontSize: '11px', marginLeft: '4px', fontWeight: 500 }}>
              {view === 'new' ? '看原文' : '看改文'}
            </span>
          </button>
        )}
        <button
          className="ed-tb-btn ed-rewrite-btn-accept"
          onClick={onAccept}
          title="接受修改"
          aria-label="接受修改"
          style={{ color: '#3aa66f' }}
        >
          <IconCheck size={13} />
          <span style={{ fontSize: '11px', marginLeft: '4px', fontWeight: 500 }}>接受</span>
        </button>
        <button
          className="ed-tb-btn ed-rewrite-btn-retry"
          onClick={onRetry}
          title="重试生成"
          aria-label="重试生成"
          style={{ color: 'var(--brand)' }}
        >
          <IconRetry size={12} />
          <span style={{ fontSize: '11px', marginLeft: '4px', fontWeight: 500 }}>重试</span>
        </button>
        <span className="ed-tb-sep" />
        <button
          className="ed-tb-btn ed-rewrite-btn-reject"
          onClick={onReject}
          title="放弃并还原"
          aria-label="放弃并还原"
          style={{ color: 'var(--text-3)' }}
        >
          <IconX size={13} />
          <span style={{ fontSize: '11px', marginLeft: '4px', fontWeight: 500 }}>还原</span>
        </button>
      </>
    )
  }

  const node = (
    <div
      className="ed-toolbar ed-rewrite-toolbar"
      style={style}
      onMouseDown={(e) => e.preventDefault()}
    >
      {body}
    </div>
  )

  return createPortal(node, document.body)
}
