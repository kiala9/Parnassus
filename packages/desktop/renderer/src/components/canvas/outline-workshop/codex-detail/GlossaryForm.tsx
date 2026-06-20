import type { GlossaryCodexEntry } from '@muses/writing-contracts'

export interface GlossaryFormProps {
  readonly data: GlossaryCodexEntry['data']
  readonly onChange: (data: GlossaryCodexEntry['data']) => void
}

export function GlossaryForm(_props: GlossaryFormProps) {
  return <div className="codex-form-stub">{/* TODO T6 */}</div>
}
