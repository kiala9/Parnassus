/**
 * BoardsView reducer — the event-driven successor to run-view.ts for the
 * board-based transcript (spec: 2026-06-10-transcript-overhaul-design.md).
 *
 * Pure: (ordered events, meta) → BoardsView. Input order IS the total order —
 * history passes events.jsonl order; the live consumer sorts by `seq` before
 * reducing. State is read from explicit lifecycle events; nothing is inferred
 * from "is this the last stage" style stream position.
 *
 * Deliberately self-contained: copies run-view.ts's delta-binding rules
 * (stage+agent segmentation) instead of importing them, so the legacy reducer
 * can be deleted independently after the flag flips (spec D7).
 */
import type {
  AuditReport,
  RunArchiveEvent,
  RunMeta,
  RunStagedInfo,
} from '@muses/writing-contracts'

type DraftAttemptEvent = Extract<RunArchiveEvent, { type: 'draft-attempt' }>
type EditOpEvent = Extract<RunArchiveEvent, { type: 'edit-op' }>

export interface AttemptNode {
  attemptId: string
  seq: number
  agent: DraftAttemptEvent['agent']
  stage: DraftAttemptEvent['stage']
  status: DraftAttemptEvent['status']
  label: string // 稿N by rail position
  issueIds: string[]
  revision?: string
  parentAttemptId?: string
  reason?: string
  /** TBO Ship1 B4 — structured termination cause (additive; absent on old archives). */
  causeCategory?: DraftAttemptEvent['causeCategory']
  /** Legacy runs only: synthesized from a content stage, no real attemptId. */
  legacySynthetic?: boolean
}

export interface EditOpCard {
  opId: string
  seq: number
  attemptId: string
  state: EditOpEvent['state']
  tool: EditOpEvent['tool']
  issueIds: string[]
  summary: string
  range?: EditOpEvent['range']
  oldSnippet?: string
  newSnippet?: string
  stats?: EditOpEvent['stats']
  error?: EditOpEvent['error']
}

export interface StageBlock {
  stage: string
  agent: string
  anchorId: string
  /**
   * Reduce-position ordinal of the block's first event — timeline ordering
   * key. NOT wall time: live sessions mix archive-seeded events (t in
   * run-relative ms) with live-folded events (t = ipc seq counter), so raw
   * `t` values are mutually incomparable (boss bug 2026-06-12: 审读页乱序).
   */
  t: number
  textLines: string[]
  hasThinking: boolean
  thinkingTokens: number
  running: boolean
}

export interface ReviewAuditCard {
  /** Reduce-position ordinal — timeline ordering key + React key (see StageBlock.t). */
  seq: number
  report: AuditReport
  /** Audited attempt if explicit or inferable from event order; null when unknown. */
  againstAttemptId: string | null
  /** True when a newer head exists than the one this report was made against. */
  stale: boolean
}

export type BoardId = 'plan' | 'prose' | 'review'

/** One run-staged (later: run-error) occurrence — the fault modal renders the
 *  full history, the ticker renders the latest (vune v4.1 incident reel). */
export interface RunFault {
  /** Reduce-position ordinal — ordering key + React key (see StageBlock.t). */
  seq: number
  kind: 'staged' | 'errored'
  phase: string
  reason: string
  message?: string
  /** Wall-clock epoch ms when the event carried one (recorder ≥ Ship 2a). */
  at?: number
}

export interface BoardsView {
  runId: string
  bookId: string
  chapter: number
  status: RunMeta['status']
  /** Mirrors meta.recordingComplete — false ⇒ transcript shows the 录像不完整 warning. */
  recordingComplete: boolean
  /** ch32 E24 Bug C: latest stage-entered phase, INCLUDING non-content gate
   *  phases (awaiting_decisions / awaiting_continuity_acceptance) — the strip
   *  heartbeat needs to know a HUMAN holds the run, not the model. */
  livePhase: string | null
  staged?: RunStagedInfo
  plan: { blocks: StageBlock[] }
  prose: {
    legacy: boolean
    attempts: AttemptNode[]
    /** Edit-op cards per attemptId, ordered by seq; opId state updates in place. */
    editOps: Record<string, EditOpCard[]>
    headAttemptId: string | null
    /**
     * Accumulated stream text per attempt where the reducer has it:
     * the live writing attempt (new path) and every synthesized legacy node.
     * Absent ⇒ the component fetches the snapshot via drafts:read-attempt.
     */
    attemptText: Record<string, string[]>
    /** attemptId currently streaming (writing state), else null. */
    streamingAttemptId: string | null
  }
  review: {
    blocks: StageBlock[] // extractor / reconciler / auditor stages
    audits: ReviewAuditCard[]
  }
  faults: RunFault[]
  camera: { liveBoard: BoardId }
}

function emptyView(meta: RunMeta): BoardsView {
  return {
    runId: meta.runId,
    bookId: meta.bookId,
    chapter: meta.chapter,
    status: meta.status,
    recordingComplete: meta.recordingComplete,
    livePhase: null,
    ...(meta.status !== 'purged' && meta.staged ? { staged: meta.staged } : {}),
    plan: { blocks: [] },
    prose: {
      legacy: true,
      attempts: [],
      editOps: {},
      headAttemptId: null,
      attemptText: {},
      streamingAttemptId: null,
    },
    review: { blocks: [], audits: [] },
    faults: [],
    camera: { liveBoard: 'prose' },
  }
}

function editOpCardFrom(ev: EditOpEvent, firstSeq: number): EditOpCard {
  return {
    opId: ev.opId,
    seq: firstSeq,
    attemptId: ev.attemptId,
    state: ev.state,
    tool: ev.tool,
    issueIds: ev.issueIds,
    summary: ev.summary,
    ...(ev.range !== undefined ? { range: ev.range } : {}),
    ...(ev.oldSnippet !== undefined ? { oldSnippet: ev.oldSnippet } : {}),
    ...(ev.newSnippet !== undefined ? { newSnippet: ev.newSnippet } : {}),
    ...(ev.stats !== undefined ? { stats: ev.stats } : {}),
    ...(ev.error !== undefined ? { error: ev.error } : {}),
  }
}

function eventSeq(ev: { seq?: number | undefined; t: number }): number {
  return ev.seq ?? ev.t
}

function mergeEditOpCard(existing: EditOpCard, ev: EditOpEvent): EditOpCard {
  return {
    ...existing,
    state: ev.state,
    tool: ev.tool,
    issueIds: ev.issueIds,
    summary: ev.summary,
    ...(ev.range !== undefined ? { range: ev.range } : {}),
    ...(ev.oldSnippet !== undefined ? { oldSnippet: ev.oldSnippet } : {}),
    ...(ev.newSnippet !== undefined ? { newSnippet: ev.newSnippet } : {}),
    ...(ev.stats !== undefined ? { stats: ev.stats } : {}),
    ...(ev.error !== undefined ? { error: ev.error } : {}),
  }
}

/** Copied from run-view.ts — content phases that stream agent output. */
const CONTENT_PHASES: ReadonlySet<string> = new Set([
  'planning',
  'composing',
  'writing',
  'extracting',
  'reconciling',
  'auditing',
  'revising',
])

const PLAN_STAGES: ReadonlySet<string> = new Set(['planning', 'composing'])
const PROSE_STAGES: ReadonlySet<string> = new Set(['writing', 'revising'])
const REVIEW_STAGES: ReadonlySet<string> = new Set(['extracting', 'reconciling', 'auditing'])

function boardFor(stage: string): BoardId | null {
  if (PLAN_STAGES.has(stage)) return 'plan'
  if (PROSE_STAGES.has(stage)) return 'prose'
  if (REVIEW_STAGES.has(stage)) return 'review'
  return null
}

function draftAttemptNode(
  ev: DraftAttemptEvent,
  label: string,
  legacySynthetic?: boolean,
): AttemptNode {
  const base: AttemptNode = {
    attemptId: ev.attemptId,
    seq: eventSeq(ev),
    agent: ev.agent,
    stage: ev.stage,
    status: ev.status,
    label,
    issueIds: ev.issueIds,
    ...(ev.parentAttemptId !== undefined ? { parentAttemptId: ev.parentAttemptId } : {}),
    ...(legacySynthetic === true ? { legacySynthetic: true } : {}),
  }
  if (ev.status === 'committed') {
    return { ...base, revision: ev.revision }
  }
  if (ev.status === 'failed' || ev.status === 'aborted') {
    return {
      ...base,
      reason: ev.reason,
      ...(ev.causeCategory !== undefined ? { causeCategory: ev.causeCategory } : {}),
    }
  }
  return base
}

function agentForProseStage(stage: string, agent: string): DraftAttemptEvent['agent'] {
  if (stage === 'writing') return 'writer'
  if (stage === 'revising') return 'reviser'
  return agent as DraftAttemptEvent['agent']
}

function appendAttemptText(
  attemptText: Record<string, string[]>,
  attemptId: string,
  buf: string,
): void {
  const lines = buf.replace(/\n$/, '').split('\n')
  attemptText[attemptId] = lines
}

function previousCommittedAttemptId(attempts: AttemptNode[], beforeAttemptId: string): string | null {
  const idx = attempts.findIndex((a) => a.attemptId === beforeAttemptId)
  if (idx <= 0) return null
  for (let i = idx - 1; i >= 0; i--) {
    if (attempts[i]!.status === 'committed') return attempts[i]!.attemptId
  }
  return null
}

function failLegacyAttempt(
  attempts: AttemptNode[],
  attemptIndex: Map<string, number>,
  attemptId: string,
  reason: string,
): void {
  const idx = attemptIndex.get(attemptId)
  if (idx === undefined) return
  const prev = attempts[idx]!
  // TBO Ship1 B4 — the ONLY intentional replay change: a user-cancelled run's
  // synthetic legacy attempt is an abort, not a failure ("修订失败" mislabel).
  // Every other reason keeps the historical 'failed' classification.
  if (reason === 'user-cancelled') {
    attempts[idx] = { ...prev, status: 'aborted', reason, causeCategory: 'cancelled' }
    return
  }
  attempts[idx] = { ...prev, status: 'failed', reason }
}

function isMaxRoundsNoFinishReason(reason: string): boolean {
  return /(?:max[_ -]?rounds|轮内).*finish_revision/i.test(reason)
    || /finish_revision.*(?:max[_ -]?rounds|轮内)/i.test(reason)
}

export function reduceBoardsView(events: readonly RunArchiveEvent[], meta: RunMeta): BoardsView {
  const view = emptyView(meta)
  const legacy = !events.some((e) => e.type === 'draft-attempt')
  view.prose.legacy = legacy
  const attemptsWithEditOps = new Set<string>()
  for (const ev of events) {
    if (ev.type === 'edit-op') attemptsWithEditOps.add(ev.attemptId)
  }

  const attemptIndex = new Map<string, number>()
  const fallbackParentByAttemptId = new Map<string, string>()
  let headAttemptId: string | null = null
  let lastCommittedAttemptId: string | null = null
  let streamingAttemptId: string | null = null

  let curPlanIdx = -1
  let curReviewIdx = -1
  const planTextBuf = new Map<number, string>()
  const reviewTextBuf = new Map<number, string>()
  const proseAttemptTextBuf = new Map<string, string>()
  let pendingWriterTextBuf = ''

  let legacyStageCounter = 0
  let activeLegacyAttemptId: string | null = null
  /** Survives stage-exited until the next content stage-entered (run-staged接棒). */
  let lastClosedLegacyAttemptId: string | null = null
  let lastClosedLegacyStage: string | null = null
  const legacyTextBuf = new Map<string, string>()

  let tombstoned = meta.status === 'purged'

  const ensureBlock = (blocks: StageBlock[], stage: string, agent: string, t: number): number => {
    const idx = blocks.length
    blocks.push({
      stage,
      agent,
      anchorId: `stage-${stage}-${idx}`,
      t,
      textLines: [],
      hasThinking: false,
      thinkingTokens: 0,
      running: true,
    })
    return idx
  }
  /** Bind a delta to its block: reuse the cursor when it matches, else the
   *  latest still-running block of the same (stage, agent) — concurrent
   *  streams (double extraction chain, auditor + auditor-consistency)
   *  interleave chunk by chunk, and a lone cursor would open a new block on
   *  every flip (boss bug 2026-07-02: 重试后思考 UI 碎块爆炸). */
  const bindBlock = (blocks: StageBlock[], curIdx: number, stage: string, agent: string, t: number): number => {
    const cur = curIdx >= 0 ? blocks[curIdx] : undefined
    if (cur && cur.stage === stage && cur.agent === agent) return curIdx
    for (let i = blocks.length - 1; i >= 0; i--) {
      const b = blocks[i]!
      if (b.stage === stage && b.agent === agent && b.running) return i
    }
    return ensureBlock(blocks, stage, agent, t)
  }
  /** Stages are sequential per pipeline: a fresh stage-entered means any
   *  still-running block of the same stage leaked (resume re-entry never
   *  records the old block's stage-exited). */
  const closeRunning = (blocks: StageBlock[], stage: string): void => {
    for (const b of blocks) {
      if (b.stage === stage && b.running) b.running = false
    }
  }

  const openLegacyAttempt = (stage: string, agent: string, t: number): void => {
    legacyStageCounter += 1
    const legacyId = `legacy-stage-${legacyStageCounter}`
    activeLegacyAttemptId = legacyId
    // The synthetic working attempt IS the live stream: without claiming
    // streamingAttemptId the follow viewport (streaming → working reviser →
    // head) resolves to nothing and the board shows 暂无正文 while the
    // writer's text is already buffered (boss bug 2026-06-10).
    streamingAttemptId = legacyId
    legacyTextBuf.set(legacyId, '')
    const synth = draftAttemptNode(
      {
        type: 'draft-attempt',
        t,
        runId: meta.runId,
        chapter: meta.chapter,
        attemptId: legacyId,
        seq: t,
        agent: agentForProseStage(stage, agent),
        stage: stage as DraftAttemptEvent['stage'],
        status: 'working',
        issueIds: [],
      },
      `稿${view.prose.attempts.length + 1}`,
      true,
    )
    attemptIndex.set(legacyId, view.prose.attempts.length)
    view.prose.attempts.push(synth)
  }

  /** Reduce-position clock for timeline ordering keys (see StageBlock.t). */
  let ord = 0
  for (const ev of events) {
    ord += 1
    switch (ev.type) {
      case 'draft-attempt': {
        const shouldCommitFailedEditAttempt =
          ev.status === 'failed'
          && attemptsWithEditOps.has(ev.attemptId)
          && isMaxRoundsNoFinishReason(ev.reason)
        const effectiveStatus = shouldCommitFailedEditAttempt ? 'committed' : ev.status
        const existingIdx = attemptIndex.get(ev.attemptId)
        const label =
          existingIdx !== undefined
            ? view.prose.attempts[existingIdx]!.label
            : `稿${view.prose.attempts.length + 1}`
        let node = draftAttemptNode(ev, label)
        if (shouldCommitFailedEditAttempt) {
          const { reason: _reason, ...committedNode } = node
          node = { ...committedNode, status: 'committed' }
          if (ev.parentAttemptId !== undefined) {
            fallbackParentByAttemptId.set(ev.attemptId, ev.parentAttemptId)
          }
        }

        if (existingIdx !== undefined) {
          view.prose.attempts[existingIdx] = node
        } else {
          attemptIndex.set(ev.attemptId, view.prose.attempts.length)
          view.prose.attempts.push(node)
        }

        if (effectiveStatus === 'working' && ev.stage === 'writing') {
          streamingAttemptId = ev.attemptId
        } else if (ev.attemptId === streamingAttemptId && effectiveStatus !== 'working') {
          streamingAttemptId = null
        }

        if (
          effectiveStatus === 'committed'
          && ev.agent === 'writer'
          && ev.stage === 'writing'
          && pendingWriterTextBuf.length > 0
        ) {
          proseAttemptTextBuf.set(ev.attemptId, pendingWriterTextBuf + (proseAttemptTextBuf.get(ev.attemptId) ?? ''))
          pendingWriterTextBuf = ''
        }

        if (effectiveStatus === 'committed') {
          headAttemptId = ev.attemptId
          lastCommittedAttemptId = ev.attemptId
        }
        break
      }

      case 'edit-op': {
        if (legacy) break
        const cards = view.prose.editOps[ev.attemptId] ?? []
        const cardIdx = cards.findIndex((c) => c.opId === ev.opId)
        if (cardIdx >= 0) {
          cards[cardIdx] = mergeEditOpCard(cards[cardIdx]!, ev)
        } else {
          cards.push(editOpCardFrom(ev, eventSeq(ev)))
        }
        view.prose.editOps[ev.attemptId] = cards
        break
      }

      case 'stage-entered': {
        view.livePhase = ev.stage
        if (!CONTENT_PHASES.has(ev.stage)) break
        lastClosedLegacyAttemptId = null
        lastClosedLegacyStage = null
        const board = boardFor(ev.stage)
        if (board !== null) {
          view.camera.liveBoard = board
        }
        if (board === 'plan') {
          closeRunning(view.plan.blocks, ev.stage)
          curPlanIdx = ensureBlock(view.plan.blocks, ev.stage, ev.agent, ord)
        } else if (board === 'review') {
          closeRunning(view.review.blocks, ev.stage)
          curReviewIdx = ensureBlock(view.review.blocks, ev.stage, ev.agent, ord)
        } else if (legacy && PROSE_STAGES.has(ev.stage)) {
          const activeIdx = activeLegacyAttemptId !== null
            ? attemptIndex.get(activeLegacyAttemptId)
            : undefined
          const activeNode = activeIdx !== undefined ? view.prose.attempts[activeIdx] : undefined
          if (activeNode?.stage === ev.stage && activeNode.status === 'working') {
            break
          }
          openLegacyAttempt(ev.stage, ev.agent, ev.t)
        }
        break
      }

      case 'delta': {
        const board = boardFor(ev.stage)
        if (board === 'plan') {
          curPlanIdx = bindBlock(view.plan.blocks, curPlanIdx, ev.stage, ev.agent, ord)
          if (ev.kind === 'text') {
            planTextBuf.set(curPlanIdx, (planTextBuf.get(curPlanIdx) ?? '') + ev.text)
          } else {
            const s = view.plan.blocks[curPlanIdx]!
            s.hasThinking = true
            s.thinkingTokens += ev.text.length
          }
        } else if (board === 'review') {
          curReviewIdx = bindBlock(view.review.blocks, curReviewIdx, ev.stage, ev.agent, ord)
          if (ev.kind === 'text') {
            reviewTextBuf.set(curReviewIdx, (reviewTextBuf.get(curReviewIdx) ?? '') + ev.text)
          } else {
            const s = view.review.blocks[curReviewIdx]!
            s.hasThinking = true
            s.thinkingTokens += ev.text.length
          }
        } else if (PROSE_STAGES.has(ev.stage) && ev.kind === 'text') {
          if (legacy) {
            if (activeLegacyAttemptId === null) openLegacyAttempt(ev.stage, ev.agent, ev.t)
            legacyTextBuf.set(
              activeLegacyAttemptId!,
              (legacyTextBuf.get(activeLegacyAttemptId!) ?? '') + ev.text,
            )
          } else if (!legacy && ev.stage === 'writing' && streamingAttemptId !== null) {
            proseAttemptTextBuf.set(
              streamingAttemptId,
              (proseAttemptTextBuf.get(streamingAttemptId) ?? '') + ev.text,
            )
          } else if (!legacy && ev.stage === 'writing') {
            // Some pre-fix DraftStore archives streamed the writer text before
            // the writer draft-attempt lifecycle event. Keep that text so old
            // rescued attempts can safely fall back to their parent prose.
            pendingWriterTextBuf += ev.text
          }
        }
        break
      }

      case 'stage-exited': {
        // Close every running block of the stage: a delta-spawned concurrent
        // agent block (e.g. auditor-consistency) exits with its stage too.
        if (PLAN_STAGES.has(ev.stage)) closeRunning(view.plan.blocks, ev.stage)
        if (REVIEW_STAGES.has(ev.stage)) closeRunning(view.review.blocks, ev.stage)

        if (legacy && PROSE_STAGES.has(ev.stage) && activeLegacyAttemptId !== null) {
          const idx = attemptIndex.get(activeLegacyAttemptId)
          if (idx !== undefined) {
            const prev = view.prose.attempts[idx]!
            view.prose.attempts[idx] = { ...prev, status: 'committed' }
            headAttemptId = activeLegacyAttemptId
            lastCommittedAttemptId = activeLegacyAttemptId
          }
          appendAttemptText(view.prose.attemptText, activeLegacyAttemptId, legacyTextBuf.get(activeLegacyAttemptId) ?? '')
          lastClosedLegacyAttemptId = activeLegacyAttemptId
          lastClosedLegacyStage = ev.stage
          if (streamingAttemptId === activeLegacyAttemptId) streamingAttemptId = null
          activeLegacyAttemptId = null
        }
        break
      }

      case 'audit-report': {
        const auditAttemptId = (ev as { attemptId?: string }).attemptId
        view.review.audits.push({
          seq: ord,
          report: ev.report,
          againstAttemptId: auditAttemptId ?? lastCommittedAttemptId,
          stale: false,
        })
        break
      }

      case 'run-staged': {
        // Fault log is historical too — every staging is an incident entry.
        view.faults.push({
          seq: ord,
          kind: 'staged',
          phase: ev.phase,
          reason: ev.reason,
          ...(ev.message !== undefined ? { message: ev.message } : {}),
          ...(ev.at !== undefined ? { at: ev.at } : {}),
        })
        // Legacy attempt bookkeeping is historical — runs even when meta is purged.
        const stagedReason = ev.message ?? ev.reason
        if (legacy && activeLegacyAttemptId !== null) {
          failLegacyAttempt(view.prose.attempts, attemptIndex, activeLegacyAttemptId, stagedReason)
          appendAttemptText(view.prose.attemptText, activeLegacyAttemptId, legacyTextBuf.get(activeLegacyAttemptId) ?? '')
          if (streamingAttemptId === activeLegacyAttemptId) streamingAttemptId = null
          activeLegacyAttemptId = null
        } else if (
          legacy
          && lastClosedLegacyAttemptId !== null
          && lastClosedLegacyStage !== null
          && ev.phase === lastClosedLegacyStage
        ) {
          failLegacyAttempt(view.prose.attempts, attemptIndex, lastClosedLegacyAttemptId, stagedReason)
          const rolled = previousCommittedAttemptId(view.prose.attempts, lastClosedLegacyAttemptId)
          if (rolled !== null) headAttemptId = rolled
        }
        if (tombstoned) break
        view.status = 'staged'
        view.staged = {
          reason: ev.reason,
          phase: ev.phase,
          ...(ev.message !== undefined ? { message: ev.message } : {}),
          recoverable: ev.recoverable,
          availableActions: ev.availableActions,
        }
        break
      }

      case 'stage-resume-started':
      case 'stage-retry-started': {
        if (tombstoned) break
        view.status = 'running'
        delete view.staged
        break
      }

      case 'run-purged': {
        tombstoned = true
        view.status = 'purged'
        delete view.staged
        break
      }

      case 'run-ended': {
        if (tombstoned) break
        view.status = ev.terminated
        if (ev.terminated === 'purged') {
          tombstoned = true
          delete view.staged
        }
        break
      }

      default:
        break
    }
  }

  for (const [idx, buf] of planTextBuf) {
    view.plan.blocks[idx]!.textLines = buf.replace(/\n$/, '').split('\n')
  }
  for (const [idx, buf] of reviewTextBuf) {
    view.review.blocks[idx]!.textLines = buf.replace(/\n$/, '').split('\n')
  }
  for (const [attemptId, buf] of proseAttemptTextBuf) {
    appendAttemptText(view.prose.attemptText, attemptId, buf)
  }
  for (const [attemptId, parentAttemptId] of fallbackParentByAttemptId) {
    if (view.prose.attemptText[attemptId] !== undefined) continue
    const parentLines = view.prose.attemptText[parentAttemptId]
    if (parentLines !== undefined) {
      view.prose.attemptText[attemptId] = [...parentLines]
    }
  }
  if (legacy && activeLegacyAttemptId !== null) {
    appendAttemptText(view.prose.attemptText, activeLegacyAttemptId, legacyTextBuf.get(activeLegacyAttemptId) ?? '')
  }

  view.prose.headAttemptId = headAttemptId
  view.prose.streamingAttemptId = streamingAttemptId

  const finalHead = headAttemptId
  for (const card of view.review.audits) {
    card.stale = card.againstAttemptId !== null && card.againstAttemptId !== finalHead
  }

  return view
}
