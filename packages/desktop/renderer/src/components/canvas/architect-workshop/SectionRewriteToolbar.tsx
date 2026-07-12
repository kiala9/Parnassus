import { IconCheck, IconRetry, IconSquare, IconX } from '../../icons'
import type { RxView } from '../../right-sidebar/transcript/boards/redaction-lifecycle'

export interface SectionRewriteToolbarProps {
  phase: 'streaming' | 'done' | 'error'
  charCount: number
  error?: string | undefined
  view: RxView
  onToggleView: () => void
  onAccept: () => void
  onRestore: () => void
  onStop: () => void
  onRetry: () => void
}

function ViewButton({
  view,
  onToggleView,
}: Pick<SectionRewriteToolbarProps, 'view' | 'onToggleView'>) {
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

export function SectionRewriteToolbar(
  props: SectionRewriteToolbarProps,
): JSX.Element {
  if (props.phase === 'streaming') {
    return (
      <div className="rx-toolbar" role="toolbar" aria-label="AI 润色">
        <span className="stat"><span className="sp" aria-hidden="true" />显影中 · {props.charCount} 字</span>
        <button className="rx-btn" onClick={props.onStop} title="停止生成" aria-label="停止生成">
          <IconSquare size={11} />停止
        </button>
      </div>
    )
  }

  if (props.phase === 'error') {
    return (
      <div className="rx-toolbar" role="toolbar" aria-label="AI 润色">
        <span className="rx-error" title={props.error}>生成失败{props.error ? `：${props.error}` : ''}</span>
        <button className="rx-btn" onClick={props.onRetry} title="重试生成" aria-label="重试生成"><IconRetry size={12} />重试</button>
        <button className="rx-btn rej" onClick={props.onRestore} title="关闭" aria-label="关闭"><IconX size={13} />关闭</button>
      </div>
    )
  }

  return (
    <div className="rx-toolbar" role="toolbar" aria-label="AI 润色">
      <ViewButton view={props.view} onToggleView={props.onToggleView} />
      <button className="rx-btn acc" onClick={props.onAccept} title="接受修改" aria-label="接受修改"><IconCheck size={13} />接受</button>
      <button className="rx-btn" onClick={props.onRetry} title="重试生成" aria-label="重试生成"><IconRetry size={12} />重试</button>
      <button className="rx-btn rej" onClick={props.onRestore} title="放弃并还原" aria-label="放弃并还原"><IconX size={13} />还原</button>
    </div>
  )
}
