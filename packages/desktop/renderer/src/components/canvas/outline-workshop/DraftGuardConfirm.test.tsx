// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { DraftGuardConfirm } from './DraftGuardConfirm.js'

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
})

describe('DraftGuardConfirm', () => {
  it('clicking 继续起下一章 calls onProceed once', () => {
    const onProceed = vi.fn()
    const onCancel = vi.fn()
    render(
      <DraftGuardConfirm
        lastTitle="第2章 例行故障"
        onProceed={onProceed}
        onCancel={onCancel}
      />,
    )
    fireEvent.click(screen.getByText('继续起下一章'))
    expect(onProceed).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('clicking 取消 calls onCancel once and does not call onProceed', () => {
    const onProceed = vi.fn()
    const onCancel = vi.fn()
    render(
      <DraftGuardConfirm
        lastTitle="第2章 例行故障"
        onProceed={onProceed}
        onCancel={onCancel}
      />,
    )
    fireEvent.click(screen.getByText('取消'))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onProceed).not.toHaveBeenCalled()
  })

  it('renders the last chapter title in the body', () => {
    const onProceed = vi.fn()
    const onCancel = vi.fn()
    render(
      <DraftGuardConfirm
        lastTitle="第2章 例行故障"
        onProceed={onProceed}
        onCancel={onCancel}
      />,
    )
    expect(screen.getByText(/第2章 例行故障/)).toBeTruthy()
  })
})
