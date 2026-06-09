import { useEffect, useMemo, useRef, useState } from 'react'
import { IconActivity } from '../../icons.js'
import { AuditCard } from './AuditCard.js'
import { PlanCards, PlanSkeleton } from './PlanCards.js'
import { parsePlanMemo } from './plan-memo.js'
import { ProseLines } from './ProseLines.js'
import { StageMark } from './StageMark.js'
import { capsuleState } from './capsule-state.js'
import type { AnchoredIssue, RunView, StageView } from './run-view.js'

/** Idle if the stage's streamed content hasn't grown for this long. */
const STREAM_IDLE_MS = 1200

/**
 * Tracks whether a stage is actively streaming (content growing) or has gone
 * idle. `size` is any monotonically-growing measure of streamed content; when
 * it grows we flip to 'online' and arm a debounce that drops back to 'idle'.
 * Disabled stages (not the live tail) report 'idle'.
 */
function useStreamingActivity(size: number, enabled: boolean): 'online' | 'idle' {
  const [activity, setActivity] = useState<'online' | 'idle'>('idle')
  const prevSize = useRef(size)
  useEffect(() => {
    if (!enabled) {
      setActivity('idle')
      return
    }
    if (size > prevSize.current) {
      prevSize.current = size
      setActivity('online')
      const timer = setTimeout(() => setActivity('idle'), STREAM_IDLE_MS)
      return () => clearTimeout(timer)
    }
    return
  }, [size, enabled])
  return activity
}

function issuesByLine(issues: AnchoredIssue[]): Map<number, AnchoredIssue[]> {
  const byLine = new Map<number, AnchoredIssue[]>()
  for (const anchored of issues) {
    if (anchored.line == null) continue
    byLine.set(anchored.line, [...(byLine.get(anchored.line) ?? []), anchored])
  }
  return byLine
}

function UnplacedIssues({ issues }: { issues: AnchoredIssue[] }) {
  if (issues.length === 0) return null
  return (
    <section className="tx-unplaced" aria-label="未定位评论">
      <div className="tx-unplaced-head">未定位评论 · {issues.length}</div>
      {issues.map((anchored) => (
        <AuditCard key={anchored.issue.id} issue={anchored.issue} />
      ))}
    </section>
  )
}

function StageBlock({
  stage,
  live,
  isLastStage,
  unplacedIssues = [],
}: {
  stage: StageView
  live: boolean
  isLastStage: boolean
  unplacedIssues?: AnchoredIssue[]
}) {
  const flagged = stage.inlineIssues.map((ai) => ai.line).filter((line): line is number => line != null)
  const byLine = issuesByLine(stage.inlineIssues)

  // Planner memo → structured cards. Parse is memoized on the joined text so a
  // completed planner stage isn't re-parsed on every delta of later stages.
  const isPlanner = stage.agent === 'planner'
  const planText = isPlanner ? stage.textLines.join('\n') : ''
  const plan = useMemo(
    () => (isPlanner && planText ? parsePlanMemo(planText) : null),
    [isPlanner, planText],
  )
  // Live runs never emit `stage-exited`, so `stage.running` stays true for the
  // whole run — it alone can't tell us the planner finished. Show the skeleton
  // only while the planner is the actively-streaming tail (mirrors how the
  // blinking cursor gates on `running && isLastStage`); once a later stage
  // starts (or in replayed history) the parsed memo renders as cards.
  const plannerStreaming = isPlanner && stage.running && isLastStage

  // Streaming capsule feedback: pulse while reasoning, "·输出中…" while text
  // streams (orange online / grey idle), "·已完成" once settled. `settled`
  // marks a terminal stage — an auditing stage whose report has landed.
  const hasText = stage.textLines.some((line) => line.length > 0)
  const settled = stage.audit != null
  // The common auditor runs concurrently with the continuity sidecar, which
  // becomes the tail below it — so it can't use "lost the tail" as done. Its
  // completion is its own report landing (settled); treat it as a live tail for
  // streaming-activity + capsule purposes until then.
  const awaitsSettle = stage.stage === 'auditing' && stage.agent === 'auditor'
  const isLiveTail = live && (isLastStage || awaitsSettle) && !settled && stage.running
  const streamSize =
    stage.thinkingTokens + stage.textLines.reduce((sum, line) => sum + line.length, 0)
  const activity = useStreamingActivity(streamSize, isLiveTail)
  const cap = capsuleState({
    live,
    isLastStage,
    settled,
    running: stage.running,
    hasText,
    activity,
    awaitsSettle,
  })

  return (
    <section className="tx-stage-block" aria-label={`${stage.agent} ${stage.stage}`}>
      <StageMark stage={stage.stage} agent={stage.agent} anchorId={stage.anchorId} />
      {stage.hasThinking ? (
        <button
          className={`tx-think-chip${
            cap.kind === 'thinking' ? ` is-thinking is-${cap.activity}` : ''
          }`}
          type="button"
          title="思考详情（后续版本在抽屉展开）"
        >
          <IconActivity size={11} />
          <span>思考 · {stage.thinkingTokens} tok</span>
          {cap.kind === 'outputting' && (
            <span className={`tx-chip-status is-output is-${cap.activity}`}>·输出中…</span>
          )}
          {cap.kind === 'done' && <span className="tx-chip-status is-done">·已完成</span>}
        </button>
      ) : cap.kind === 'outputting' || cap.kind === 'done' ? (
        // Non-reasoning content stages (extractor / reconciler / writer) get the
        // same output-state feedback without a "思考" chip to hang it on.
        <span className="tx-stream-chip" aria-live="polite">
          <IconActivity size={11} />
          {cap.kind === 'outputting' ? (
            <span className={`tx-chip-status is-output is-${cap.activity}`}>输出中…</span>
          ) : (
            <span className="tx-chip-status is-done">已完成</span>
          )}
        </span>
      ) : null}
      <UnplacedIssues issues={unplacedIssues} />
      {plannerStreaming ? (
        <PlanSkeleton />
      ) : plan ? (
        <PlanCards plan={plan} />
      ) : (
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
      )}
    </section>
  )
}

export function RunProseFlow({ view, live }: { view: RunView; live: boolean }) {
  const unplacedStageIndex = (() => {
    if (view.unplacedIssues.length === 0) return -1
    for (let i = view.stages.length - 1; i >= 0; i -= 1) {
      const stage = view.stages[i]!.stage
      if (stage === 'writing' || stage === 'revising') return i
    }
    return -1
  })()

  return (
    <div className="tx-prose-flow">
      {unplacedStageIndex < 0 && <UnplacedIssues issues={view.unplacedIssues} />}
      {view.stages.map((stage, index) => (
        <StageBlock
          key={stage.anchorId}
          stage={stage}
          live={live}
          isLastStage={index === view.stages.length - 1}
          unplacedIssues={index === unplacedStageIndex ? view.unplacedIssues : []}
        />
      ))}
    </div>
  )
}
