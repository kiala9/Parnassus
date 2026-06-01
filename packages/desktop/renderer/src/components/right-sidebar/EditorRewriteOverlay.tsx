import { createPortal } from 'react-dom'
import { IconCheck, IconRetry, IconX, IconSquare } from '../icons'
import type { SelectionRect } from './EditorSelectionOverlay'

export type RewritePhase = 'streaming' | 'done' | 'error'

interface EditorRewriteOverlayProps {
  rect: SelectionRect | null
  phase: RewritePhase
  error?: string | null
  /** Display name of the model running this rewrite (shown while streaming). */
  model?: string | undefined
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
