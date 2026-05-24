import { useState } from 'react'
import { IconFileText } from '../icons'

type Mode = 'unified' | 'split'

const DIFF_TEXT = `  列车缓缓动了，他才意识到自己一直在看那个出口。
  他把目光收回来，放到手边的茶杯上。
- 她不会来。他不是不知道。
+ 杯里的水纹还没平。

  对面的座位空着。
- 他把外套搭在椅背上，掏出钢笔。
+ 他把外套搭在椅背上，掏出钢笔——又放回去。
+ 窗外，城市在一格一格地后退。`

export function DiffDivision() {
  const [mode, setMode] = useState<Mode>('unified')

  return (
    <div className="rs-diff">
      <div className="rs-diff-bar">
        <div className="rs-diff-file">
          <IconFileText size={11} />
          <span>第三章.md</span>
          <span className="rs-diff-stats">
            <span className="rs-diff-add">+3</span>
            <span className="rs-diff-rem">−2</span>
          </span>
        </div>
        <div className="rs-diff-mode">
          <button
            className={mode === 'unified' ? 'is-active' : ''}
            onClick={() => setMode('unified')}
          >
            Unified
          </button>
          <button
            className={mode === 'split' ? 'is-active' : ''}
            onClick={() => setMode('split')}
          >
            Split
          </button>
        </div>
      </div>
      <div className="rs-diff-body">
        <div className="rs-diff-hunk">@@ 第三章 · 第 9 段 @@</div>
        <pre className="rs-diff-content">{DIFF_TEXT}</pre>
      </div>
    </div>
  )
}
