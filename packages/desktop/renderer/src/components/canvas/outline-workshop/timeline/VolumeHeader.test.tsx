// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, fireEvent, cleanup, screen } from '@testing-library/react'
import { VolumeHeader } from './VolumeHeader.js'
import type { OutlineNode } from '@muses/writing-contracts'
afterEach(cleanup)
const vol = { id: 'v1', title: '第一卷', type: 'volume', children: ['a'] } as unknown as OutlineNode

describe('VolumeHeader', () => {
  it('never renders 认证本卷', () => {
    const { queryByText } = render(<VolumeHeader volume={vol} chapterCount={1} x={100} y={10} width={220} onExpandWithAI={vi.fn()} />)
    expect(queryByText('认证本卷')).toBeNull()
  })
  it('AI 展开本卷 is always triggerable for an expanding/unset volume (no mode gate)', () => {
    const onExpand = vi.fn()
    const { getByText } = render(<VolumeHeader volume={vol} chapterCount={1} x={100} y={10} width={220} onExpandWithAI={onExpand} />)
    fireEvent.click(getByText('AI 展开本卷'))
    expect(onExpand).toHaveBeenCalledWith('v1')
  })

  it('shows the 待展开 chip and keeps 展开本卷 for an expanding/unset volume', () => {
    const { getByText } = render(<VolumeHeader volume={vol} chapterCount={1} x={100} y={10} width={220} onExpandWithAI={vi.fn()} />)
    expect(getByText('待展开')).toBeTruthy()
    expect(getByText('AI 展开本卷')).toBeTruthy()
  })

  it('shows the 已展开 chip and hides 展开本卷 for a complete volume', () => {
    const complete = { ...vol, expansion: 'complete' } as unknown as OutlineNode
    const { getByText, queryByText } = render(<VolumeHeader volume={complete} chapterCount={3} x={100} y={10} width={220} onExpandWithAI={vi.fn()} />)
    expect(getByText('已展开')).toBeTruthy()
    expect(queryByText('待展开')).toBeNull()
    expect(queryByText('AI 展开本卷')).toBeNull()
  })

  // D#15 — when THIS volume's expand run is live, the expand button becomes an
  // in-place spinner ring + 展开中 label.
  it('shows the spinner ring + 展开中 label on the expand button when running', () => {
    const { container, getByText, queryByText } = render(
      <VolumeHeader volume={vol} chapterCount={1} x={100} y={10} width={220} onExpandWithAI={vi.fn()} running />,
    )
    expect(container.querySelector('.ow-ai-spinner-dot')).toBeTruthy()
    expect(getByText(/展开中/)).toBeTruthy()
    // The idle "AI 展开本卷" label is replaced by the running label.
    expect(queryByText('AI 展开本卷')).toBeNull()
  })

  it('shows the normal AI 展开本卷 button (no spinner) when not running', () => {
    const { container, getByText } = render(
      <VolumeHeader volume={vol} chapterCount={1} x={100} y={10} width={220} onExpandWithAI={vi.fn()} />,
    )
    expect(container.querySelector('.ow-ai-spinner-dot')).toBeNull()
    expect(getByText('AI 展开本卷')).toBeTruthy()
  })

  // Fix 3 — running spinner gets a hover-revealed 中止 abort that calls onAbort.
  it('renders a 中止 abort control while running when onAbort is wired and calls it once', () => {
    const onAbort = vi.fn()
    const { getByText } = render(
      <VolumeHeader volume={vol} chapterCount={1} x={100} y={10} width={220} running onAbort={onAbort} />,
    )
    const abort = getByText('中止')
    fireEvent.click(abort)
    expect(onAbort).toHaveBeenCalledTimes(1)
  })

  it('does not render the abort control while running when no onAbort is wired', () => {
    const { queryByText } = render(
      <VolumeHeader volume={vol} chapterCount={1} x={100} y={10} width={220} running />,
    )
    expect(queryByText('中止')).toBeNull()
  })

  it('does not render the abort control when not running even if onAbort is wired', () => {
    const { queryByText } = render(
      <VolumeHeader volume={vol} chapterCount={1} x={100} y={10} width={220} onExpandWithAI={vi.fn()} onAbort={vi.fn()} />,
    )
    expect(queryByText('中止')).toBeNull()
  })
})

function makeVol(overrides: Partial<OutlineNode> = {}): OutlineNode {
  return {
    id: 'vol-1', type: 'volume', version: 0, title: '第三卷',
    synopsis: {} as OutlineNode['synopsis'], contentStatus: 'planned',
    provenance: { source: 'human' }, children: [], wordCount: 0,
    createdAt: '', updatedAt: '', ...overrides,
  } as OutlineNode
}

describe('VolumeHeader 章数预算', () => {
  it('shows M/N progress when targetChapterCount set', () => {
    render(<VolumeHeader volume={makeVol({ targetChapterCount: 60 })} chapterCount={12} x={0} y={0} width={200} />)
    expect(screen.getByText(/12\s*\/\s*60/)).toBeTruthy()
  })

  it('shows degraded target when unset', () => {
    render(<VolumeHeader volume={makeVol()} chapterCount={12} x={0} y={0} width={200} />)
    // 未设：显 12 / — （mockup 降级态）
    expect(screen.getByText(/12\s*\/\s*—/)).toBeTruthy()
  })

  it('clicking N opens popover and save calls onEditTarget with a number', () => {
    const onEditTarget = vi.fn()
    render(<VolumeHeader volume={makeVol({ targetChapterCount: 60 })} chapterCount={12} x={0} y={0} width={200} onEditTarget={onEditTarget} />)
    fireEvent.click(screen.getByRole('button', { name: /编辑本卷目标/ }))
    const input = screen.getByRole('spinbutton')
    fireEvent.change(input, { target: { value: '80' } })
    fireEvent.click(screen.getByRole('button', { name: '存' }))
    expect(onEditTarget).toHaveBeenCalledWith('vol-1', 80)
  })

  it('closes the popover on Escape without saving', () => {
    const onEditTarget = vi.fn()
    render(<VolumeHeader volume={makeVol({ targetChapterCount: 60 })} chapterCount={12} x={0} y={0} width={200} onEditTarget={onEditTarget} />)
    fireEvent.click(screen.getByRole('button', { name: /编辑本卷目标/ }))
    expect(screen.queryByRole('spinbutton')).not.toBeNull()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('spinbutton')).toBeNull()
    expect(onEditTarget).not.toHaveBeenCalled()
  })

  it('closes the popover when clicking the outside backdrop', () => {
    const onEditTarget = vi.fn()
    render(<VolumeHeader volume={makeVol({ targetChapterCount: 60 })} chapterCount={12} x={0} y={0} width={200} onEditTarget={onEditTarget} />)
    fireEvent.click(screen.getByRole('button', { name: /编辑本卷目标/ }))
    const backdrop = document.querySelector('.ow-vol-mn-backdrop')
    expect(backdrop).not.toBeNull()
    fireEvent.mouseDown(backdrop as Element)
    expect(screen.queryByRole('spinbutton')).toBeNull()
    expect(onEditTarget).not.toHaveBeenCalled()
  })

  it('re-clicking N toggles the popover closed', () => {
    const onEditTarget = vi.fn()
    render(<VolumeHeader volume={makeVol({ targetChapterCount: 60 })} chapterCount={12} x={0} y={0} width={200} onEditTarget={onEditTarget} />)
    const nBtn = screen.getByRole('button', { name: /编辑本卷目标/ })
    fireEvent.click(nBtn)
    expect(screen.queryByRole('spinbutton')).not.toBeNull()
    fireEvent.click(nBtn)
    expect(screen.queryByRole('spinbutton')).toBeNull()
  })
})
