import { IconLock } from '../../../icons.js'

interface AddChapterNodeProps {
  readonly x: number
  readonly y: number
  readonly onAddManual?: () => void
  readonly onAddAI?: () => void
  /**
   * 待审时全 block: while a proposal is pending review, every proposal-creating
   * trigger is gated so the author resolves the one open suggestion first
   * (accept / 全部拒绝 in the StagedReviewPanel). Renders the pills disabled with
   * a tooltip rather than hiding them — dead-control guard: a disabled control
   * that explains WHY is not an empty shell.
   */
  readonly blocked?: boolean
}

const BLOCK_TIP = '先处理待审建议'

export function AddChapterNode({ x, y, onAddManual, onAddAI, blocked }: AddChapterNodeProps) {
  if (!onAddManual && !onAddAI) return null
  return (
    <div className={`ow-add-node${blocked ? ' blocked' : ''}`} style={{ position: 'absolute', left: x - 17, top: y - 17 }}>
      <div className="ow-add-core" aria-hidden="true">{blocked ? <IconLock size={15} /> : '+'}</div>
      {onAddManual && (
        <button
          type="button"
          className="ow-add-pill ow-add-pill-top"
          onClick={onAddManual}
          disabled={blocked}
          {...(blocked ? { title: BLOCK_TIP } : {})}
        >
          ＋ 手动新章
        </button>
      )}
      {onAddAI && (
        <button
          type="button"
          className="ow-add-pill ow-add-pill-bot ai"
          onClick={onAddAI}
          disabled={blocked}
          {...(blocked ? { title: BLOCK_TIP } : {})}
        >
          ✦ AI 起本节
        </button>
      )}
    </div>
  )
}
