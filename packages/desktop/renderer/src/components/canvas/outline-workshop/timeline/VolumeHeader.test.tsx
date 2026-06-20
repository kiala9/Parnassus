// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import { VolumeHeader } from './VolumeHeader.js'
import type { OutlineNode } from '@muses/writing-contracts'
afterEach(cleanup)
const vol = { id: 'v1', title: '第一卷', type: 'volume', children: ['a'] } as unknown as OutlineNode

describe('VolumeHeader', () => {
  it('never renders 认证本卷', () => {
    const { queryByText } = render(<VolumeHeader volume={vol} chapterCount={1} x={100} y={10} width={220} onExpandWithAI={vi.fn()} />)
    expect(queryByText('认证本卷')).toBeNull()
  })
  it('AI 展开本卷 is always triggerable (no mode gate)', () => {
    const onExpand = vi.fn()
    const { getByText } = render(<VolumeHeader volume={vol} chapterCount={1} x={100} y={10} width={220} onExpandWithAI={onExpand} />)
    fireEvent.click(getByText('AI 展开本卷'))
    expect(onExpand).toHaveBeenCalledWith('v1')
  })
})
