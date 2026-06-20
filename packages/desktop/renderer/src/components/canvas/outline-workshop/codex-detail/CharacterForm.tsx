import type { CharacterCodexEntry } from '@muses/writing-contracts'

export interface CharacterFormProps {
  readonly data: CharacterCodexEntry['data']
  readonly onChange: (data: CharacterCodexEntry['data']) => void
}

export function CharacterForm(_props: CharacterFormProps) {
  return <div className="codex-form-stub">{/* TODO T4 */}</div>
}
