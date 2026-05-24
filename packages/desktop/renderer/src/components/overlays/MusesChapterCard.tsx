import { RhythmSparkline } from './RhythmSparkline'

export interface MusesChapterCardProps {
  chapterNumber?: string
  title?: string
  wordCount?: number
  revisionRound?: number
}

export function MusesChapterCard({
  chapterNumber = 'CH·03',
  title = '沉默的列车',
  wordCount = 4127,
  revisionRound = 3,
}: MusesChapterCardProps) {
  return (
    <section className="muses-card" aria-label="当前章节">
      <div className="mch-header">
        <span className="mch-num">{chapterNumber}</span>
        <span className="mch-title">{title}</span>
      </div>
      <div className="mch-meta">
        <span>{wordCount.toLocaleString()} 字</span>
        <span className="mch-meta-dot">·</span>
        <span>第 {revisionRound} 次修订</span>
      </div>
      <div className="mch-rhythm-wrap">
        <RhythmSparkline />
      </div>
      <div className="mch-rhythm-axis">
        <span>开场</span>
        <span>转折</span>
        <span>收尾</span>
      </div>
    </section>
  )
}
