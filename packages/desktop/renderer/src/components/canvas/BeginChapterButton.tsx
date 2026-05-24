import { useMemo, useState } from 'react'
import type { ChapterTagLite } from '../../../../shared/ipc-contract'
import { useBook } from '../../hooks/use-book'
import { useProviders } from '../../hooks/use-providers'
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

export interface BeginChapterButtonProps {
  onBegin: (chapter: number, tag: ChapterTagLite) => void
  disabled?: boolean
  disabledTooltip?: string
}

export function BeginChapterButton({
  onBegin,
  disabled = false,
  disabledTooltip,
}: BeginChapterButtonProps) {
  const { current } = useBook()
  const { hasActive } = useProviders()

  const defaultChapter = useMemo(() => (current?.currentChapter ?? 0) + 1, [current])
  const [chapter, setChapter] = useState<number>(defaultChapter)
  const [tag, setTag] = useState<ChapterTagLite>('buildup')

  const cannot = disabled || !current || !hasActive
  const tooltip = !current
    ? '先打开或创建书籍'
    : !hasActive
      ? '先配置 Provider'
      : disabled
        ? disabledTooltip ?? '运行中…'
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
      <select
        className="begin-chapter-tag"
        value={tag}
        onChange={(e) => setTag(e.target.value as ChapterTagLite)}
        disabled={cannot}
        aria-label="章节标签"
      >
        {TAGS.map((t) => (
          <option key={t} value={t}>
            {TAG_LABEL[t]}
          </option>
        ))}
      </select>
      <button
        className="begin-chapter-btn"
        onClick={() => onBegin(chapter, tag)}
        disabled={cannot}
      >
        <IconArrowUp size={12} />
        <span>开始第 {chapter} 章</span>
      </button>
    </div>
  )
}
