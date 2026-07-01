// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { ConsoleSources } from './ConsoleSources'

afterEach(cleanup)

const S = [
  { kind: 'chapter', label: '第 3 章' },
  { kind: 'note', label: '人物·顾昀' },
  { kind: 'archive', label: '设定·灵脉' },
] as any

describe('ConsoleSources', () => {
  it('summarizes N and stays collapsed by default', () => {
    render(<ConsoleSources sources={S} />)
    expect(screen.getByText('来源 · 3 卷参考')).toBeInTheDocument()
    expect(screen.queryByText('人物·顾昀')).not.toBeInTheDocument()
  })

  it('expands to list the sources on click', () => {
    render(<ConsoleSources sources={S} />)
    fireEvent.click(screen.getByText('来源 · 3 卷参考'))
    expect(screen.getByText('人物·顾昀')).toBeInTheDocument()
  })

  it('renders nothing with no sources', () => {
    const { container } = render(<ConsoleSources sources={[] as any} />)
    expect(container).toBeEmptyDOMElement()
  })
})
