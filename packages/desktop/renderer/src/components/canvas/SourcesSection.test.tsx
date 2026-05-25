// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { SourcesSection } from './SourcesSection'

afterEach(() => {
  cleanup()
})

describe('SourcesSection', () => {
  it('renders nothing when sources is empty', () => {
    const { container } = render(<SourcesSection sources={[]} />)
    expect(container.firstChild).toBeNull()
  })

  it('renders section header with count', () => {
    render(
      <SourcesSection
        sources={[
          { kind: 'chapter', label: '第二章 · 告别站台' },
          { kind: 'note', label: '人物原型分析' },
        ]}
      />,
    )
    expect(screen.getByText('来源')).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
  })

  it('renders each source with its kind pill label', () => {
    render(
      <SourcesSection
        sources={[
          { kind: 'chapter', label: '第二章 · 告别站台' },
          { kind: 'note', label: '人物原型分析' },
          { kind: 'archive', label: '1960年代铁路档案' },
          { kind: 'style', label: '张爱玲短篇参考' },
        ]}
      />,
    )
    expect(screen.getByText('章节')).toBeInTheDocument()
    expect(screen.getByText('笔记')).toBeInTheDocument()
    expect(screen.getByText('档案')).toBeInTheDocument()
    expect(screen.getByText('风格')).toBeInTheDocument()
    expect(screen.getByText('第二章 · 告别站台')).toBeInTheDocument()
    expect(screen.getByText('人物原型分析')).toBeInTheDocument()
  })

  it('collapses and expands on header click', () => {
    const { container } = render(
      <SourcesSection sources={[{ kind: 'chapter', label: 'a' }]} />,
    )
    const header = container.querySelector('.srcs-header') as HTMLElement
    expect(container.querySelector('.srcs-body')).toBeInTheDocument()
    fireEvent.click(header)
    expect(container.querySelector('.srcs-body')).not.toBeInTheDocument()
  })
})
