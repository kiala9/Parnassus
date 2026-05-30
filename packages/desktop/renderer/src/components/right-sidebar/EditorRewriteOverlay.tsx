import { createPortal } from 'react-dom'
import { IconCheck, IconRetry, IconX } from '../icons'
import type { SelectionRect } from './EditorSelectionOverlay'

interface EditorRewriteOverlayProps {
  rect: SelectionRect | null
  onAccept: () => void
  onRetry: () => void
  onReject: () => void
  disabled?: boolean
}

export function EditorRewriteOverlay({
  rect,
  onAccept,
  onRetry,
  onReject,
  disabled = false,
}: EditorRewriteOverlayProps) {
  if (typeof document === 'undefined' || !rect) return null

  const style = {
    top: `${rect.top - 40}px`,
    left: `${rect.left + rect.width / 2}px`,
  }

  const node = (
    <div
      className="ed-toolbar ed-rewrite-toolbar"
      style={style}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        className="ed-tb-btn ed-rewrite-btn-accept"
        onClick={onAccept}
        disabled={disabled}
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
        disabled={disabled}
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
        disabled={disabled}
        title="放弃并还原"
        aria-label="放弃并还原"
        style={{ color: 'var(--text-3)' }}
      >
        <IconX size={13} />
        <span style={{ fontSize: '11px', marginLeft: '4px', fontWeight: 500 }}>还原</span>
      </button>
    </div>
  )

  return createPortal(node, document.body)
}
