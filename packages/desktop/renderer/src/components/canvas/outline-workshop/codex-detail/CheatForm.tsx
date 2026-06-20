import type { CheatCodexEntry } from '@muses/writing-contracts'

export interface CheatFormProps {
  readonly data: CheatCodexEntry['data']
  readonly onChange: (data: CheatCodexEntry['data']) => void
}

export function CheatForm(_props: CheatFormProps) {
  return <div className="codex-form-stub">{/* TODO T6 */}</div>
}
