import { useEffect, useMemo, useState } from 'react'
import type { ChapterTagLite } from '../../../../shared/ipc-contract'
import { useBook } from '../../hooks/use-book'
import { useProviders } from '../../hooks/use-providers'
import { ChipSelect, type ChipSelectOption } from '../composer-menus/ChipSelect'
import { IconArrowUp } from '../icons'

const TAGS: ChapterTagLite[] = [
  'opening',
  'buildup',
  'climax',
  'aftermath',
  'transit',
  'filler',
]

const TAG_LABEL: Record<ChapterTagLite, string> = {
  opening: '开场',
  buildup: '铺垫',
  climax: '高潮',
  aftermath: '余韵',
  transit: '过渡',
  filler: '日常',
}

const TAG_OPTIONS: ReadonlyArray<ChipSelectOption<ChapterTagLite>> = TAGS.map(
  (t) => ({ value: t, label: TAG_LABEL[t] }),
)

export interface StagedChapterRun {
  runId: string
  bookId?: string
  chapter: number
  recoverable: boolean
}

export interface BeginChapterButtonProps {
  onBegin: (chapter: number, tag: ChapterTagLite) => void
  disabled?: boolean
  disabledTooltip?: string
  stagedRuns?: ReadonlyArray<StagedChapterRun>
  pipelineRunning?: boolean
  runningChapter?: number | null | undefined
  onResume?: (chapter: number) => void
}

export function BeginChapterButton({
  onBegin,
  disabled = false,
  disabledTooltip,
  stagedRuns,
  pipelineRunning = false,
  runningChapter = null,
  onResume,
}: BeginChapterButtonProps) {
  const { current } = useBook()
  const { hasActive } = useProviders()

  // A staged run for THIS book is the resume target. Its OWN chapter — not
  // currentChapter+1 — drives the begin-chapter default, so a parked chapter
  // (e.g. ch4 staged at the revise gate while currentChapter is 3) surfaces as
  // "继续第 4 章" instead of silently advancing to "开始第 5 章". The staged run
  // is book-scoped (bookId match); an entry without bookId is treated as the
  // current book for backward compatibility.
  const latestStaged = stagedRuns?.find(
    (r) => r.bookId === undefined || r.bookId === current?.bookId,
  )

  // Default to the staged run's chapter when one exists for the book;
  // otherwise fall back to currentChapter+1 (start the next chapter).
  const defaultChapter = useMemo(
    () => latestStaged?.chapter ?? (current?.currentChapter ?? 0) + 1,
    [latestStaged, current],
  )
  const [chapter, setChapter] = useState<number>(defaultChapter)
  const [tag, setTag] = useState<ChapterTagLite>('buildup')

  // P3-2 hotfix B7: faithfully track defaultChapter without the previous
  // "preserve user edit" optimization — that guard would silently stick the
  // button label on a stale value if the local chapter state and the
  // last-known default ever drifted, leaving the button label out of sync.
  // Trade-off accepted: user-typed input is reset by the next book/chapter
  // mutation. If a manual override is needed, type, click begin immediately.
  // Background completion events between typing and clicking will overwrite.
  useEffect(() => {
    setChapter(defaultChapter)
  }, [defaultChapter])

  // Gate resume on the input still matching the staged target: by default
  // chapter === latestStaged.chapter (via the effect above) so a parked
  // chapter shows "继续第 N 章", but if the user edits the input away from the
  // staged chapter the button reverts to "开始第 {typed} 章" + onBegin — keeping
  // the label and the click action consistent.
  const isResume =
    !!latestStaged && chapter === latestStaged.chapter && !pipelineRunning
  const displayChapter = pipelineRunning && runningChapter != null ? runningChapter : chapter

  const cannot = disabled || !current || !hasActive
  const tooltip = !current
    ? '先打开或创建书籍'
    : !hasActive
      ? '先配置 Provider'
    : pipelineRunning
        ? `第 ${displayChapter} 章进行中……`
        : disabled
          ? disabledTooltip ?? '运行中…'
          : isResume
            ? `继续第 ${chapter} 章 (${TAG_LABEL[tag]})`
            : `开始第 ${chapter} 章 (${TAG_LABEL[tag]})`

  return (
    <div className="begin-chapter-group" title={tooltip}>
      <input
        type="number"
        className="begin-chapter-num"
        min={1}
        max={5000}
        value={chapter}
        onChange={(e) => setChapter(Number(e.target.value))}
        disabled={cannot}
        aria-label="章节号"
      />
      <ChipSelect
        value={tag}
        options={TAG_OPTIONS}
        onChange={setTag}
        ariaLabel="章节标签"
        variant="toolbar"
        disabled={cannot}
      />
      <button
        className="begin-chapter-btn"
        onClick={() => {
          if (isResume && latestStaged && onResume) {
            onResume(latestStaged.chapter)
          } else {
            onBegin(chapter, tag)
          }
        }}
        disabled={cannot || pipelineRunning}
      >
        <IconArrowUp size={12} />
        <span>
          {pipelineRunning
            ? `第 ${displayChapter} 章进行中……`
            : isResume
              ? `继续第 ${chapter} 章`
              : `开始第 ${chapter} 章`}
        </span>
      </button>
    </div>
  )
}
