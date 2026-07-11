import { IconCheck, IconRetry, IconSquare, IconX } from '../icons'
import type { EditOpCard } from './transcript/boards/boards-view'
import { issueChip, TOOL_LABEL } from './transcript/boards/EditOpCard'
import type { RxView } from './transcript/boards/redaction-lifecycle'

type EditorProps = {
  mode: 'editor'
  phase: 'streaming' | 'done' | 'error'
  charCount: number
  modelLabel?: string | undefined
  error?: string | null | undefined
  view: RxView
  onToggleView: () => void
  onAccept: () => void
  onReject: () => void
  onStop: () => void
  onRetry: () => void
}

type ReviseProps = {
  mode: 'revise'
  view: RxView
  onToggleView: () => void
  tool: EditOpCard['tool']
  range: EditOpCard['range']
  issueIds: readonly string[]
  state: EditOpCard['state']
  error?: EditOpCard['error'] | undefined
}

export type RedactionToolbarProps = EditorProps | ReviseProps

function ViewButton({ view, onToggleView }: Pick<EditorProps, 'view' | 'onToggleView'>) {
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
  if (props.mode === 'revise') {
    const start = props.range?.lineStart
    const end = props.range?.lineEnd
    const range = start === undefined ? null : `L${start}${end !== undefined && end !== start ? `–${end}` : ''}`
    return (
      <div className="rx-pill" role="toolbar" aria-label="修订痕迹">
        <ViewButton view={props.view} onToggleView={props.onToggleView} />
        <span className="tool">{TOOL_LABEL[props.tool]}</span>
        {range && <span className="rng">{range}</span>}
        {props.issueIds.map((id) => <span key={id} className="iss">{issueChip(id)}</span>)}
        <span className="st" title={props.error ? `${props.error.code}: ${props.error.message}` : undefined}>
          {props.state === 'applied' ? '已应用' : props.state}
        </span>
      </div>
    )
  }

  const model = props.modelLabel && (
    <span className="rx-model" data-testid="ed-rw-model" title={props.modelLabel}>{props.modelLabel}</span>
  )

  if (props.phase === 'streaming') {
    return (
      <div className="rx-toolbar" role="toolbar" aria-label="AI 润色">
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
      <div className="rx-toolbar" role="toolbar" aria-label="AI 润色">
        <span className="rx-error" title={props.error ?? undefined}>生成失败{props.error ? `：${props.error}` : ''}</span>
        <button className="rx-btn" onClick={props.onRetry} title="重试生成" aria-label="重试生成"><IconRetry size={12} />重试</button>
        <button className="rx-btn rej" onClick={props.onReject} title="关闭" aria-label="关闭"><IconX size={13} />关闭</button>
      </div>
    )
  }

  return (
    <div className="rx-toolbar" role="toolbar" aria-label="AI 润色">
      {model}
      <ViewButton view={props.view} onToggleView={props.onToggleView} />
      <button className="rx-btn acc" onClick={props.onAccept} title="接受修改" aria-label="接受修改"><IconCheck size={13} />接受</button>
      <button className="rx-btn" onClick={props.onRetry} title="重试生成" aria-label="重试生成"><IconRetry size={12} />重试</button>
      <button className="rx-btn rej" onClick={props.onReject} title="放弃并还原" aria-label="放弃并还原"><IconX size={13} />还原</button>
    </div>
  )
}
