import type { AttemptNode, EditOpCard } from './boards-view'
import type { BoardsView } from './boards-view'
import { faultReasonLabel } from './fault-labels'

/** TBO Ship1 B4 — banner verdict = attempt type (from stage) × termination
 *  cause (from causeCategory). Old archives without causeCategory fall back
 *  to the status-only wording, but the type dimension is always honest. */
function attemptVerdict(node: AttemptNode): string {
  const kind = node.stage === 'writing' ? '写作尝试' : '修订'
  if (node.status === 'aborted') {
    return node.causeCategory === 'cancelled'
      ? (kind === '写作尝试' ? '本次写作尝试已取消' : '本稿修订已取消')
      : (kind === '写作尝试' ? '本次写作尝试已中止' : '本稿修订已中止')
  }
  const causeLabel =
    node.causeCategory !== undefined && node.causeCategory !== 'stage-error'
      ? `（${faultReasonLabel(node.causeCategory)}）`
      : ''
  return kind === '写作尝试' ? `本次写作尝试失败${causeLabel}` : `本稿修订失败${causeLabel}`
}

export interface ViewportResolution {
  viewportAttemptId: string | null
  cardAttemptId: string | null
  cards: EditOpCard[] | null
  inline: boolean
  banner?: string
  cursorOnLast: boolean
  /** TBO Ship1 B3 — true ONLY for failed/aborted attempts: their ops were
   *  never kept, so they must not be anchored into the (parent) body text.
   *  Gating key for ProseBoard (working/committed keep inline anchors —
   *  do NOT proxy this with viewport/card id equality, a working reviser
   *  matches that shape too). */
  unkept?: boolean
}

function cardsFor(prose: BoardsView['prose'], attemptId: string | null): EditOpCard[] | null {
  if (!attemptId) return null
  const cards = prose.editOps[attemptId]
  return cards && cards.length > 0 ? cards : null
}

function workingReviser(prose: BoardsView['prose']) {
  return prose.attempts.find((a) => a.stage === 'revising' && a.status === 'working') ?? null
}

function attemptById(prose: BoardsView['prose'], attemptId: string) {
  return prose.attempts.find((a) => a.attemptId === attemptId) ?? null
}

function followViewport(prose: BoardsView['prose']): ViewportResolution {
  const streamingId = prose.streamingAttemptId
  if (streamingId) {
    return {
      viewportAttemptId: streamingId,
      cardAttemptId: null,
      cards: null,
      inline: false,
      cursorOnLast: true,
    }
  }

  const working = workingReviser(prose)
  if (working?.parentAttemptId) {
    return {
      viewportAttemptId: working.parentAttemptId,
      cardAttemptId: working.attemptId,
      cards: cardsFor(prose, working.attemptId),
      inline: true,
      cursorOnLast: false,
    }
  }

  const headId = prose.headAttemptId
  if (headId) {
    return {
      viewportAttemptId: headId,
      cardAttemptId: headId,
      cards: cardsFor(prose, headId),
      inline: true,
      cursorOnLast: false,
    }
  }

  return {
    viewportAttemptId: null,
    cardAttemptId: null,
    cards: null,
    inline: false,
    cursorOnLast: false,
  }
}

function manualViewport(prose: BoardsView['prose'], selectedAttemptId: string): ViewportResolution {
  const node = attemptById(prose, selectedAttemptId)
  if (!node) {
    return followViewport(prose)
  }

  if (node.status === 'committed') {
    return {
      viewportAttemptId: node.attemptId,
      cardAttemptId: node.attemptId,
      cards: cardsFor(prose, node.attemptId),
      inline: true,
      cursorOnLast: false,
    }
  }

  if (node.status === 'failed' || node.status === 'aborted') {
    const baseline = node.parentAttemptId ?? node.attemptId
    // ch27 feedback 2026-06-12: a dead round's text IS the parent text, so
    // without an explicit banner adjacent drafts look "stuck together" —
    // say so instead of silently showing the baseline.
    const verdict = attemptVerdict(node)
    const cards = cardsFor(prose, node.attemptId)
    const unkeptCount = (cards ?? []).filter((c) => c.state === 'applied').length
    const unkeptNote = unkeptCount > 0 ? ` · 该稿 ${unkeptCount} 处改动未保留` : ''
    return {
      viewportAttemptId: baseline,
      cardAttemptId: node.attemptId,
      cards,
      inline: true,
      banner: `${verdict} · 正文显示上一稿原文${unkeptNote}${node.reason !== undefined ? `：${node.reason}` : ''}`,
      cursorOnLast: false,
      unkept: true,
    }
  }

  if (node.stage === 'revising' && node.parentAttemptId) {
    return {
      viewportAttemptId: node.parentAttemptId,
      cardAttemptId: node.attemptId,
      cards: cardsFor(prose, node.attemptId),
      inline: true,
      cursorOnLast: false,
    }
  }

  return {
    viewportAttemptId: node.attemptId,
    cardAttemptId: node.attemptId,
    cards: cardsFor(prose, node.attemptId),
    inline: true,
    cursorOnLast: node.status === 'working' && node.stage === 'writing',
  }
}

export function resolveViewport(
  prose: BoardsView['prose'],
  selectedAttemptId: string | null,
): ViewportResolution {
  if (selectedAttemptId) return manualViewport(prose, selectedAttemptId)
  return followViewport(prose)
}

export function snapshotAttemptId(
  prose: BoardsView['prose'],
  viewportAttemptId: string | null,
): string | null {
  if (!viewportAttemptId) return null
  if (viewportAttemptId.startsWith('legacy-')) return null
  if (prose.attemptText[viewportAttemptId]) return null
  if (viewportAttemptId === prose.streamingAttemptId) return null
  return viewportAttemptId
}

export function partitionCards(cards: EditOpCard[]): {
  byLine: Map<number, EditOpCard[]>
  unanchored: EditOpCard[]
  finish: EditOpCard[]
} {
  const byLine = new Map<number, EditOpCard[]>()
  const unanchored: EditOpCard[] = []
  const finish: EditOpCard[] = []

  for (const card of cards) {
    if (card.tool === 'finish_revision') {
      finish.push(card)
      continue
    }
    const line = card.range?.lineStart
    if (line !== undefined) {
      const bucket = byLine.get(line) ?? []
      bucket.push(card)
      byLine.set(line, bucket)
    } else {
      unanchored.push(card)
    }
  }

  return { byLine, unanchored, finish }
}
