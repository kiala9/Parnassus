import { AnimatedRhythmSparkline } from './AnimatedRhythmSparkline'

export interface ChapterCardProps {
  chapterNumber: number | null
  chapterTitle: string | null
  wordCount: number | null
  revisionCount: number | null
  progress: number  // 0..1
}

function formatChapterNo(n: number): string {
  return `CH·${String(n).padStart(2, '0')}`
}

function formatWordCount(n: number): string {
  return `${n.toLocaleString('en-US')} 字`
}

function resolveTitle(title: string | null, chapterNumber: number | null): string {
  if (title !== null && title.trim() !== '') return title
  if (chapterNumber !== null) return `第 ${chapterNumber} 章`
  return '未命名章节'
}

export function ChapterCard({
  chapterNumber,
  chapterTitle,
  wordCount,
  revisionCount,
  progress,
}: ChapterCardProps) {
  const hasMeta = wordCount !== null || revisionCount !== null

  return (
    <section className="chc-card">
      <div className="chc-header">
        {chapterNumber !== null && (
          <span className="chc-chapter-no">{formatChapterNo(chapterNumber)}</span>
        )}
        <h3 className="chc-title">{resolveTitle(chapterTitle, chapterNumber)}</h3>
      </div>
      {hasMeta && (
        <div className="chc-meta">
          {wordCount !== null && <span>{formatWordCount(wordCount)}</span>}
          {wordCount !== null && revisionCount !== null && (
            <span className="chc-meta-sep">·</span>
          )}
          {revisionCount !== null && <span>第 {revisionCount} 次修订</span>}
        </div>
      )}
      <div className="chc-sparkline-wrap">
        <AnimatedRhythmSparkline progress={progress} />
      </div>
      <div className="chc-acts">
        <span>开场</span>
        <span>转折</span>
        <span>收尾</span>
      </div>
    </section>
  )
}
