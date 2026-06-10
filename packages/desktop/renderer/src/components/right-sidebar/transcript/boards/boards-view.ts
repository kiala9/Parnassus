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
  textLines: string[]
  hasThinking: boolean
  thinkingTokens: number
  running: boolean
}

export interface ReviewAuditCard {
  seq: number
  report: AuditReport
  /** Head attempt at the moment the report landed (null in legacy runs). */
  againstAttemptId: string | null
  /** True when a newer head exists than the one this report was made against. */
  stale: boolean
}

export type BoardId = 'plan' | 'prose' | 'review'

export interface BoardsView {
  runId: string
  chapter: number
  status: RunMeta['status']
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
  camera: { liveBoard: BoardId }
}

function emptyView(meta: RunMeta): BoardsView {
  return {
    runId: meta.runId,
    chapter: meta.chapter,
    status: meta.status,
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

function draftAttemptNode(ev: DraftAttemptEvent, label: string): AttemptNode {
  const base: AttemptNode = {
    attemptId: ev.attemptId,
    seq: ev.seq,
    agent: ev.agent,
    stage: ev.stage,
    status: ev.status,
    label,
    issueIds: ev.issueIds,
    ...(ev.parentAttemptId !== undefined ? { parentAttemptId: ev.parentAttemptId } : {}),
  }
  if (ev.status === 'committed') {
    return { ...base, revision: ev.revision }
  }
  if (ev.status === 'failed' || ev.status === 'aborted') {
    return { ...base, reason: ev.reason }
  }
  return base
}

export function reduceBoardsView(events: readonly RunArchiveEvent[], meta: RunMeta): BoardsView {
  const view = emptyView(meta)
  const legacy = !events.some((e) => e.type === 'draft-attempt')
  view.prose.legacy = legacy

  const attemptIndex = new Map<string, number>()
  let headAttemptId: string | null = null

  for (const ev of events) {
    if (ev.type === 'edit-op') {
      if (legacy) continue
      const cards = view.prose.editOps[ev.attemptId] ?? []
      const cardIdx = cards.findIndex((c) => c.opId === ev.opId)
      if (cardIdx >= 0) {
        cards[cardIdx] = mergeEditOpCard(cards[cardIdx]!, ev)
      } else {
        cards.push(editOpCardFrom(ev, ev.seq))
      }
      view.prose.editOps[ev.attemptId] = cards
      continue
    }

    if (ev.type !== 'draft-attempt') continue

    const existingIdx = attemptIndex.get(ev.attemptId)
    const label =
      existingIdx !== undefined
        ? view.prose.attempts[existingIdx]!.label
        : `稿${view.prose.attempts.length + 1}`
    const node = draftAttemptNode(ev, label)

    if (existingIdx !== undefined) {
      view.prose.attempts[existingIdx] = node
    } else {
      attemptIndex.set(ev.attemptId, view.prose.attempts.length)
      view.prose.attempts.push(node)
    }

    if (ev.status === 'committed') {
      headAttemptId = ev.attemptId
    }
  }

  view.prose.headAttemptId = headAttemptId
  return view
}
