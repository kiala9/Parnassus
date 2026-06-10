import { useMemo } from 'react'
import { parsePlanMemo } from '../plan-memo.js'
import { PlanCards, PlanSkeleton } from '../PlanCards.js'
import { StageStatusBadge } from './StageStatusBadge'
import type { StageBlock } from './boards-view'

function PlanBlock({ block, live, isLast }: { block: StageBlock; live: boolean; isLast: boolean }) {
  const text = block.textLines.join('\n')
  const plan = useMemo(
    () => (block.agent === 'planner' && text ? parsePlanMemo(text) : null),
    [block.agent, text],
  )
  const plannerStreaming = block.agent === 'planner' && block.running && live && isLast

  return (
    <section className="tx-plan-board-block">
      <span className="tx-board-agent-chip">{block.agent}</span>
      <StageStatusBadge
        running={block.running}
        live={live}
        activitySignal={block.thinkingTokens + block.textLines.length}
      />
      {plannerStreaming ? (
        <PlanSkeleton />
      ) : plan ? (
        <PlanCards plan={plan} />
      ) : (
        <pre className="tx-board-prose">{text || '\u00a0'}</pre>
      )}
    </section>
  )
}

export function PlanBoard({ blocks, live }: { blocks: StageBlock[]; live: boolean }) {
  if (blocks.length === 0) {
    return <div className="tx-board-placeholder">尚无规划内容</div>
  }

  const lastIdx = blocks.length - 1

  return (
    <div className="tx-plan-board">
      {blocks.map((block, idx) => (
        <PlanBlock key={block.anchorId} block={block} live={live} isLast={idx === lastIdx} />
      ))}
    </div>
  )
}
