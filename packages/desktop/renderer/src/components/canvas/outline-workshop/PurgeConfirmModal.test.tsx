// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { PurgeConfirmModal } from './PurgeConfirmModal.js'

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
})

describe('PurgeConfirmModal', () => {
  it('renders the chapter title in the body', () => {
    render(
      <PurgeConfirmModal
        chapterTitle="第3章 例行故障"
        emptyVolumeTitles={[]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByText('确认清理')).toBeTruthy()
    expect(screen.getByText(/第3章 例行故障/)).toBeTruthy()
  })

  it('lists empty-volume titles when non-empty', () => {
    render(
      <PurgeConfirmModal
        chapterTitle="第3章"
        emptyVolumeTitles={['第2卷', '第3卷']}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByText(/第2卷、第3卷/)).toBeTruthy()
  })

  it('omits the empty-volume line when there are no empty volumes', () => {
    render(
      <PurgeConfirmModal
        chapterTitle="第3章"
        emptyVolumeTitles={[]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.queryByText(/并清理空卷/)).toBeNull()
  })

  it('clicking 删除 calls onConfirm once', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(
      <PurgeConfirmModal
        chapterTitle="第3章"
        emptyVolumeTitles={[]}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    )
    fireEvent.click(screen.getByText('删除'))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('clicking 取消 calls onCancel once', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(
      <PurgeConfirmModal
        chapterTitle="第3章"
        emptyVolumeTitles={[]}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    )
    fireEvent.click(screen.getByText('取消'))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('clicking the scrim calls onCancel', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    const { container } = render(
      <PurgeConfirmModal
        chapterTitle="第3章"
        emptyVolumeTitles={[]}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    )
    const scrim = container.querySelector('.ow-draft-guard-scrim')
    expect(scrim).not.toBeNull()
    fireEvent.click(scrim!)
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
