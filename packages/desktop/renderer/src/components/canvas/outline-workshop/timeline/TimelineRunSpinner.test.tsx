// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { TimelineRunSpinner } from './TimelineRunSpinner.js'

afterEach(cleanup)

describe('TimelineRunSpinner', () => {
  it('renders the spinner ring + label at (x-17, y-17)', () => {
    const { container } = render(<TimelineRunSpinner x={300} y={104} label="第3卷展开中…" />)
    expect(container.querySelector('.ow-ai-spinner-dot')).toBeTruthy()
    expect(screen.getByText('第3卷展开中…')).toBeTruthy()
    const root = container.querySelector('.ow-run-spinner') as HTMLElement
    expect(root.style.left).toBe('283px') // 300 - 17
    expect(root.style.top).toBe('87px')   // 104 - 17
  })

  it('renders a hover-revealed square 中止 button that calls onAbort once when wired', () => {
    const onAbort = vi.fn()
    render(<TimelineRunSpinner x={0} y={0} label="第 26 章生成中…" onAbort={onAbort} />)
    fireEvent.click(screen.getByRole('button', { name: '中止' }))
    expect(onAbort).toHaveBeenCalledTimes(1)
  })

  it('does not render the 中止 button when no onAbort wired', () => {
    render(<TimelineRunSpinner x={0} y={0} label="第 26 章生成中…" />)
    expect(screen.queryByRole('button', { name: '中止' })).toBeNull()
  })
})
