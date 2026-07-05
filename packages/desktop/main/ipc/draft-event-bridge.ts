/**
 * Bridge Pipeline draft events (Ship 5) into the RunRecorder, which owns
 * runId/t/seq stamping plus the events.jsonl append and the live IPC mirror.
 *
 * The recorder's edit-op schema requires a per-run numeric `attempt`
 * (transcript display/order field). We derive it here: every reviser
 * `working` draft-attempt starts a new attempt number; edit-ops carry the
 * current one. `attemptId` stays the durable DraftStore key.
 */
import type { PipelineDraftEvent } from '@muses/writing-core'
import type { RunRecorder } from './run-recorder.js'

export type DraftEventRecorder = Pick<RunRecorder, 'editOp' | 'draftAttempt'>

export function bridgeDraftEventsToRecorder(
  recorder: DraftEventRecorder,
): (event: PipelineDraftEvent) => void {
  let attemptCounter = 0
  let currentAttemptNo = 1
  return (event) => {
    if (event.kind === 'draft-attempt') {
      if (event.status === 'working') {
        attemptCounter += 1
        currentAttemptNo = attemptCounter
      }
      recorder.draftAttempt({
        chapter: event.chapter,
        attemptId: event.attemptId,
        ...(event.parentAttemptId !== undefined ? { parentAttemptId: event.parentAttemptId } : {}),
        ...(event.revision !== undefined ? { revision: event.revision } : {}),
        ...(event.parentRevision !== undefined ? { parentRevision: event.parentRevision } : {}),
        agent: event.agent,
        stage: event.stage,
        status: event.status,
        issueIds: [...event.issueIds],
        ...(event.reason !== undefined ? { reason: event.reason } : {}),
        ...(event.causeCategory !== undefined ? { causeCategory: event.causeCategory } : {}),
      } as Parameters<DraftEventRecorder['draftAttempt']>[0])
      return
    }
    recorder.editOp({
      stage: 'revising',
      agent: 'reviser',
      attemptId: event.attemptId,
      attempt: Math.max(1, currentAttemptNo),
      opId: event.opId,
      state: event.state,
      tool: event.tool,
      issueIds: [...event.issueIds],
      summary: event.summary,
      ...(event.range !== undefined
        ? {
            range: {
              baselineRevision: event.range.baselineRevision,
              charStart: event.range.charStart,
              charEnd: event.range.charEnd,
              ...(event.range.lineStart !== undefined ? { lineStart: event.range.lineStart } : {}),
              ...(event.range.lineEnd !== undefined ? { lineEnd: event.range.lineEnd } : {}),
            },
          }
        : {}),
      ...(event.oldSnippet !== undefined ? { oldSnippet: event.oldSnippet } : {}),
      ...(event.newSnippet !== undefined ? { newSnippet: event.newSnippet } : {}),
      ...(event.stats !== undefined ? { stats: event.stats } : {}),
      ...(event.error !== undefined ? { error: event.error } : {}),
    })
  }
}
