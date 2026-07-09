import type { OutlineNode } from '@muses/writing-contracts'

interface ChapterPeekCardProps {
  readonly node: OutlineNode
  readonly x?: number
  readonly top?: number
  readonly cardHeight?: number
  readonly onGoKanban?: () => void
  /**
   * T8: true when rendered as a child of the unified timeline card (hover
   * or pinned state) instead of as its own floating overlay. Neutralizes
   * the standalone .ow-peek absolute positioning/box chrome so it flows
   * inside the parent card, and drops the num/title head row (the card's
   * own banner already shows both — repeating them here would be
   * redundant). Standalone callers (tests, any non-card host) omit this
   * and keep the original floating geometry from x/top/cardHeight.
   */
  readonly embedded?: boolean
  /**
   * T8/S6 (mockup .card.clicked .foot{display:none}): once the card is
   * pinned open (drawer showing below), the peek's own foot (word count +
   * 前往看板) hides — the summary stays visible ("locked open") but the
   * foot would be redundant/cramped next to the drawer's own tabs.
   */
  readonly hideFoot?: boolean
}

export function ChapterPeekCard({
  node,
  x = 0,
  top = 0,
  cardHeight = 0,
  onGoKanban,
  embedded = false,
  hideFoot = false,
}: ChapterPeekCardProps) {
  const conflictBeat = node.synopsis.beats.find((b) => b.kind === 'conflict')

  return (
    <div
      className={`ow-peek${embedded ? ' ow-peek--embedded' : ''}`}
      style={embedded ? undefined : { left: x - 138, top: top + cardHeight + 14 }}
    >
      {/* S1: no stopPropagation here — clicking the summary/foot area must
          bubble up to the card's onClick and pin it (only the drawer root,
          ChapterPanel, guards against that once pinned). */}
      {!embedded && (
        <div className="ow-peek-head">
          <span className="ow-peek-num">第 {node.pipelineChapter ?? '?'} 章</span>
          <span className="ow-peek-name">{node.title}</span>
        </div>
      )}
      <p className="ow-peek-summary">
        {conflictBeat?.text || node.synopsis.summary || '暂无摘要'}
      </p>
      {/* T6b: toto .more's foot row (word count + 前往看板). No rating (★) or
          prev/next (◀▶▶) — neither has a real data source or handler here. */}
      {!hideFoot && (
        <div className="ow-peek-foot">
          <span className="ow-peek-words">
            字数 <b>{node.wordCount.toLocaleString()}</b>
          </span>
          {onGoKanban && (
            <button
              type="button"
              className="ow-peek-action"
              onClick={(e) => {
                e.stopPropagation()
                onGoKanban()
              }}
            >
              前往看板
            </button>
          )}
        </div>
      )}
    </div>
  )
}
