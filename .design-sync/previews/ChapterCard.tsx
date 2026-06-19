import { ChapterCard } from '@muses/desktop'

export const Default = () => (
  <ChapterCard chapterNumber={37} chapterTitle="剑出鞘时" wordCount={3284} revisionCount={2} progress={1} />
)
export const InProgress = () => (
  <ChapterCard chapterNumber={38} chapterTitle="夜入青云楼" wordCount={1450} revisionCount={0} progress={0.42} />
)
export const Untitled = () => (
  <ChapterCard chapterNumber={39} chapterTitle={null} wordCount={0} revisionCount={0} progress={0} />
)
