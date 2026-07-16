import { RedactionToolbar } from '../../right-sidebar/RedactionToolbar'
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
  acceptDisabled?: boolean | undefined
}

export function SectionRewriteToolbar(
  props: SectionRewriteToolbarProps,
): JSX.Element {
  return (
    <RedactionToolbar
      phase={props.phase}
      charCount={props.charCount}
      error={props.error}
      view={props.view}
      onToggleView={props.onToggleView}
      onAccept={props.onAccept}
      onReject={props.onRestore}
      onStop={props.onStop}
      onRetry={props.onRetry}
      acceptDisabled={props.acceptDisabled}
    />
  )
}
