import type { WorldRuleCodexEntry } from '@muses/writing-contracts'

export interface WorldRuleFormProps {
  readonly data: WorldRuleCodexEntry['data']
  readonly onChange: (data: WorldRuleCodexEntry['data']) => void
}

export function WorldRuleForm(_props: WorldRuleFormProps) {
  return <div className="codex-form-stub">{/* TODO T5 */}</div>
}
