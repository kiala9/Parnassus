import { parsePlanMemo } from '../plan-memo.js'
import { PlanCards } from '../PlanCards.js'
import type { StageBlock } from './boards-view'

export function PlanBoard({ blocks }: { blocks: StageBlock[] }) {
  if (blocks.length === 0) {
    return <div className="tx-board-placeholder">尚无规划内容</div>
  }

  return (
    <div className="tx-plan-board">
      {blocks.map((block) => {
        const text = block.textLines.join('\n')
        const plan = text ? parsePlanMemo(text) : null
        return (
          <section key={block.anchorId} className="tx-plan-board-block">
            <span className="tx-board-agent-chip">{block.agent}</span>
            {plan ? (
              <PlanCards plan={plan} />
            ) : (
              <pre className="tx-board-prose">{text || '\u00a0'}</pre>
            )}
          </section>
        )
      })}
    </div>
  )
}
