// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { ChapterCard } from './ChapterCard'

afterEach(() => {
  cleanup()
})

describe('ChapterCard', () => {
  it('renders the chapter number when provided', () => {
    render(
      <ChapterCard
        chapterNumber={3}
        chapterTitle={null}
        wordCount={null}
        revisionCount={null}
        progress={0}
      />,
    )
    expect(screen.getByText('CH·03')).toBeInTheDocument()
  })

  it('omits the chapter number when null', () => {
    const { container } = render(
      <ChapterCard
        chapterNumber={null}
        chapterTitle="某章节"
        wordCount={null}
        revisionCount={null}
        progress={0}
      />,
    )
    expect(container.querySelector('.chc-chapter-no')).not.toBeInTheDocument()
  })

  it('renders the chapter title in big header style', () => {
    render(
      <ChapterCard
        chapterNumber={3}
        chapterTitle="沉默的列车"
        wordCount={null}
        revisionCount={null}
        progress={0}
      />,
    )
    expect(screen.getByText('沉默的列车')).toBeInTheDocument()
  })

  it('uses 第 N 章 fallback when title is null but chapterNumber is provided', () => {
    render(
      <ChapterCard
        chapterNumber={1}
        chapterTitle={null}
        wordCount={null}
        revisionCount={null}
        progress={0}
      />,
    )
    expect(screen.getByText('第 1 章')).toBeInTheDocument()
  })

  it('uses 未命名章节 placeholder when both title and chapterNumber are null', () => {
    render(
      <ChapterCard
        chapterNumber={null}
        chapterTitle={null}
        wordCount={null}
        revisionCount={null}
        progress={0}
      />,
    )
    expect(screen.getByText('未命名章节')).toBeInTheDocument()
  })

  it('renders word count when provided', () => {
    render(
      <ChapterCard
        chapterNumber={1}
        chapterTitle="t"
        wordCount={4127}
        revisionCount={null}
        progress={0}
      />,
    )
    expect(screen.getByText(/4,?127 字/)).toBeInTheDocument()
  })

  it('renders revision count when provided', () => {
    render(
      <ChapterCard
        chapterNumber={1}
        chapterTitle="t"
        wordCount={null}
        revisionCount={3}
        progress={0}
      />,
    )
    expect(screen.getByText(/第 3 次修订/)).toBeInTheDocument()
  })

  it('omits the meta line entirely when both wordCount and revisionCount are null', () => {
    const { container } = render(
      <ChapterCard
        chapterNumber={1}
        chapterTitle="t"
        wordCount={null}
        revisionCount={null}
        progress={0}
      />,
    )
    expect(container.querySelector('.chc-meta')).not.toBeInTheDocument()
  })

  it('renders the 3 act labels (开场 / 转折 / 收尾)', () => {
    render(
      <ChapterCard
        chapterNumber={1}
        chapterTitle="t"
        wordCount={null}
        revisionCount={null}
        progress={0}
      />,
    )
    expect(screen.getByText('开场')).toBeInTheDocument()
    expect(screen.getByText('转折')).toBeInTheDocument()
    expect(screen.getByText('收尾')).toBeInTheDocument()
  })

  it('embeds an AnimatedRhythmSparkline', () => {
    const { container } = render(
      <ChapterCard
        chapterNumber={1}
        chapterTitle="t"
        wordCount={null}
        revisionCount={null}
        progress={0.5}
      />,
    )
    expect(container.querySelector('svg.ars-svg')).toBeInTheDocument()
  })
})
