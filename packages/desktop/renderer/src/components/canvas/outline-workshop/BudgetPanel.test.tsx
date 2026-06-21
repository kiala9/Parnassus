// @vitest-environment jsdom
import { fireEvent, render, screen, cleanup } from '@testing-library/react'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { BudgetPanel } from './BudgetPanel.js'

afterEach(cleanup)

const base = { volumeTitle: '第三卷', currentCount: 12, targetChapterCount: 60 }

describe('BudgetPanel', () => {
  it('confirms directly when expected <= 15', () => {
    const onConfirm = vi.fn()
    render(<BudgetPanel {...base} onConfirm={onConfirm} onCancel={() => {}} />)
    // 默认 min(剩余,10)=10 ≤15 → 直接确认
    fireEvent.click(screen.getByRole('button', { name: /开始展开/ }))
    expect(onConfirm).toHaveBeenCalledWith(10)
  })

  it('shows stage-1 inline warning when slider > 15', () => {
    render(<BudgetPanel {...base} onConfirm={() => {}} onCancel={() => {}} />)
    fireEvent.change(screen.getByRole('slider'), { target: { value: '22' } })
    // suki：去掉「预算」——它会匹配面板标题「章数预算」导致任何态误过；用 stage1 专用词
    expect(screen.getByText(/偏大|质量下滑|建议分批/)).toBeTruthy()
  })

  it('gates >15 behind a second confirm before onConfirm', () => {
    const onConfirm = vi.fn()
    render(<BudgetPanel {...base} onConfirm={onConfirm} onCancel={() => {}} />)
    fireEvent.change(screen.getByRole('slider'), { target: { value: '22' } })
    fireEvent.click(screen.getByRole('button', { name: /开始展开/ }))
    expect(onConfirm).not.toHaveBeenCalled() // 先弹第二段
    fireEvent.click(screen.getByRole('button', { name: /仍要展开/ }))
    expect(onConfirm).toHaveBeenCalledWith(22)
  })
})
