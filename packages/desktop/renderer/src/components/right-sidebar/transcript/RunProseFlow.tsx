import { IconActivity } from '../../icons.js'
import { AuditCard } from './AuditCard.js'
import { ProseLines } from './ProseLines.js'
import { StageMark } from './StageMark.js'
import type { AnchoredIssue, RunView, StageView } from './run-view.js'

function issuesByLine(issues: AnchoredIssue[]): Map<number, AnchoredIssue[]> {
  const byLine = new Map<number, AnchoredIssue[]>()
  for (const anchored of issues) {
    if (anchored.line == null) continue
    byLine.set(anchored.line, [...(byLine.get(anchored.line) ?? []), anchored])
  }
  return byLine
}

function StageBlock({ stage, live, isLastStage }: { stage: StageView; live: boolean; isLastStage: boolean }) {
  const flagged = stage.inlineIssues.map((ai) => ai.line).filter((line): line is number => line != null)
  const byLine = issuesByLine(stage.inlineIssues)

  return (
    <section className="tx-stage-block" aria-label={`${stage.agent} ${stage.stage}`}>
      <StageMark stage={stage.stage} agent={stage.agent} anchorId={stage.anchorId} />
      {stage.hasThinking && (
        <button className="tx-think-chip" type="button" title="思考详情（后续版本在抽屉展开）">
          <IconActivity size={11} />
          <span>思考 · {stage.thinkingTokens} tok</span>
        </button>
      )}
      <ProseLines
        lines={stage.textLines}
        flaggedLines={flagged}
        cursorOnLast={live && stage.running && isLastStage}
        lineAfter={(line) =>
          byLine.get(line)?.map((anchored) => (
            <AuditCard key={anchored.issue.id} issue={anchored.issue} />
          ))
        }
      />
    </section>
  )
}

export function RunProseFlow({ view, live }: { view: RunView; live: boolean }) {
  return (
    <div className="tx-prose-flow">
      {view.stages.map((stage, index) => (
        <StageBlock key={stage.anchorId} stage={stage} live={live} isLastStage={index === view.stages.length - 1} />
      ))}
      {view.unplacedIssues.length > 0 && (
        <section className="tx-unplaced" aria-label="未定位评论">
          <div className="tx-unplaced-head">未定位评论 · {view.unplacedIssues.length}</div>
          {view.unplacedIssues.map((anchored) => (
            <AuditCard key={anchored.issue.id} issue={anchored.issue} />
          ))}
        </section>
      )}
    </div>
  )
}
