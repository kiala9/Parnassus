// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { NewVolumeGuardModal } from './NewVolumeGuardModal.js'

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
})

describe('NewVolumeGuardModal', () => {
  it('clicking ✦ 起新卷 calls onNewVolume once', () => {
    const onNewVolume = vi.fn()
    const onSameVolume = vi.fn()
    const onCancel = vi.fn()
    render(
      <NewVolumeGuardModal
        lastVolumeTitle="第一卷"
        nextChapterLabel="第3章"
        onNewVolume={onNewVolume}
        onSameVolume={onSameVolume}
        onCancel={onCancel}
      />,
    )
    fireEvent.click(screen.getByText('✦ 起新卷'))
    expect(onNewVolume).toHaveBeenCalledTimes(1)
    expect(onSameVolume).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('clicking 仍加到本卷 calls onSameVolume once', () => {
    const onNewVolume = vi.fn()
    const onSameVolume = vi.fn()
    const onCancel = vi.fn()
    render(
      <NewVolumeGuardModal
        lastVolumeTitle="第一卷"
        nextChapterLabel="第3章"
        onNewVolume={onNewVolume}
        onSameVolume={onSameVolume}
        onCancel={onCancel}
      />,
    )
    fireEvent.click(screen.getByText('仍加到本卷'))
    expect(onSameVolume).toHaveBeenCalledTimes(1)
    expect(onNewVolume).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('clicking 取消 calls onCancel once', () => {
    const onNewVolume = vi.fn()
    const onSameVolume = vi.fn()
    const onCancel = vi.fn()
    render(
      <NewVolumeGuardModal
        lastVolumeTitle="第一卷"
        nextChapterLabel="第3章"
        onNewVolume={onNewVolume}
        onSameVolume={onSameVolume}
        onCancel={onCancel}
      />,
    )
    fireEvent.click(screen.getByText('取消'))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onNewVolume).not.toHaveBeenCalled()
    expect(onSameVolume).not.toHaveBeenCalled()
  })

  it('renders the last volume title and next chapter label in the body', () => {
    const onNewVolume = vi.fn()
    const onSameVolume = vi.fn()
    const onCancel = vi.fn()
    render(
      <NewVolumeGuardModal
        lastVolumeTitle="第一卷 起源"
        nextChapterLabel="第5章"
        onNewVolume={onNewVolume}
        onSameVolume={onSameVolume}
        onCancel={onCancel}
      />,
    )
    expect(screen.getByText(/第一卷 起源/)).toBeTruthy()
    expect(screen.getByText(/第5章/)).toBeTruthy()
  })

  it('起新卷 passes entered target chapter count', () => {
    const onNewVolume = vi.fn()
    render(
      <NewVolumeGuardModal
        lastVolumeTitle="第二卷" nextChapterLabel="第25章"
        onNewVolume={onNewVolume} onSameVolume={() => {}} onCancel={() => {}}
      />,
    )
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '50' } })
    fireEvent.click(screen.getByRole('button', { name: /起新卷/ }))
    expect(onNewVolume).toHaveBeenCalledWith(50)
  })
})
