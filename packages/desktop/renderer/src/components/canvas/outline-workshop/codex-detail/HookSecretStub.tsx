import type { CodexEntry } from '@muses/writing-contracts'
import { IconClock } from '../../../icons.js'

export interface HookSecretStubProps {
  readonly entry: CodexEntry
}

export function HookSecretStub({ entry }: HookSecretStubProps) {
  const revealHint =
    entry.revealChapter && entry.revealChapter > 0
      ? ` · 第 ${entry.revealChapter} 章揭示`
      : ''

  return (
    <div className="codex-kind-stub">
      <div className="field">
        <div className="label">基本字段（只读展示）</div>
        <div className="kv">
          <span className="k">name</span>
          <span className="v">{entry.name}</span>
        </div>
        <div className="kv">
          <span className="k">status</span>
          <span className="v">
            {entry.status}
            {revealHint}
          </span>
        </div>
        {entry.description && (
          <div className="kv">
            <span className="k">description</span>
            <span className="v">{entry.description}</span>
          </div>
        )}
      </div>

      <div className="stub">
        <div className="si" aria-hidden="true">
          <IconClock size={20} />
        </div>
        <b>伏笔 / 秘密主要由 AI · pipeline 维护</b>
        <br />
        本版仅展示基本字段；完整编辑器（含 clues 线索数组）日后单独立项。
      </div>
    </div>
  )
}
