import type { EditOpCard } from './boards-view'

export interface OpAnchor {
  card: EditOpCard
  /** 1-based line in the currently displayed text; null when unresolvable. */
  line: number | null
}

/**
 * Edit-op ranges are computed against the scratch text *at the time of the
 * op* (edit-tool lineForOffset on beforeText), so once earlier ops add or
 * remove lines every later anchor drifts — against the committed text they
 * can point at the wrong line or past the end entirely (boss bug
 * 2026-06-10: the floating locator scrolled nowhere). Re-anchor each op by
 * searching the displayed text for its newSnippet; fall back to the stored
 * lineStart clamped into range so the locator always lands somewhere.
 */
export function resolveOpAnchors(cards: EditOpCard[], lines: string[] | null): OpAnchor[] {
  return cards
    .filter((c) => c.tool !== 'finish_revision' && c.state === 'applied')
    .map((card) => ({ card, line: resolveLine(card, lines) }))
}

function resolveLine(card: EditOpCard, lines: string[] | null): number | null {
  const needle = needleFrom(card.newSnippet)
  if (needle && lines) {
    const idx = lines.findIndex((l) => l.includes(needle))
    if (idx >= 0) return idx + 1
  }
  // RX-E12: the live revise view displays the PARENT baseline — the op's new
  // text does not exist there, but the old span it covers does.
  const oldNeedle = needleFrom(card.oldSnippet)
  if (oldNeedle && lines) {
    const idx = lines.findIndex((l) => l.includes(oldNeedle))
    if (idx >= 0) return idx + 1
  }
  const lineStart = card.range?.lineStart
  if (lineStart === undefined) return null
  if (lines && lines.length > 0) return Math.min(lineStart, lines.length)
  return lineStart
}

function needleFrom(snippet: string | undefined): string | null {
  if (snippet === undefined) return null
  // pipeline truncateSnippet appends a single ellipsis char at 160 chars
  const text = snippet.endsWith('…') ? snippet.slice(0, -1) : snippet
  const firstLine = text.split('\n').find((l) => l.trim().length >= 4)
  return firstLine?.trim() ?? null
}
