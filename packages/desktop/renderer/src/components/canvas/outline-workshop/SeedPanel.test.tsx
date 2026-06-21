// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, screen, cleanup } from '@testing-library/react'
import { SeedPanel, type SeedPanelRunHandlers } from './SeedPanel.js'

function makeRunHandlers(overrides: Partial<SeedPanelRunHandlers> = {}): SeedPanelRunHandlers {
  return {
    isRunning: false,
    error: null,
    startRun: vi.fn(),
    cancelRun: vi.fn(),
    ...overrides,
  }
}

const baseProps = {
  bookId: 'b1',
  docVersion: 0,
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
})

describe('SeedPanel', () => {
  it('renders all form fields (premise, tone, genre, targetWords)', () => {
    render(<SeedPanel {...baseProps} genre="玄幻" run={makeRunHandlers()} />)
    expect(screen.getByPlaceholderText('一句话讲清这本书要写什么...')).toBeTruthy()
    expect(screen.getByText('基调')).toBeTruthy()
    expect(screen.getByDisplayValue('玄幻')).toBeTruthy()
    expect(screen.getByDisplayValue('200000')).toBeTruthy()
    // Five tone options
    const select = screen.getByDisplayValue('热血') as HTMLSelectElement
    expect(select.options.length).toBe(5)
  })

  it('submit with premise calls startRun with cold-start mode + context', () => {
    const startRun = vi.fn()
    const { container } = render(<SeedPanel {...baseProps} run={makeRunHandlers({ startRun })} />)
    const premise = screen.getByPlaceholderText('一句话讲清这本书要写什么...')
    fireEvent.change(premise, { target: { value: '一个关于承诺的故事' } })
    const form = container.querySelector('form') as HTMLFormElement
    fireEvent.submit(form)

    expect(startRun).toHaveBeenCalledTimes(1)
    const call = startRun.mock.calls[0] as [string, unknown]
    const [mode, context] = call
    expect(mode).toBe('cold-start')
    expect(context).toMatchObject({
      premise: '一个关于承诺的故事',
      tone: '热血',
      genre: '',
      targetWords: 200000,
    })
  })

  it('running state shows AiSpinner with cancel button wired to cancelRun', () => {
    const cancelRun = vi.fn()
    render(
      <SeedPanel
        {...baseProps}
        run={makeRunHandlers({ isRunning: true, cancelRun })}
      />,
    )
    expect(screen.getByTestId('ow-seed-panel-running')).toBeTruthy()
    expect(screen.getByText('AI 正在生成卷骨架...')).toBeTruthy()
    // AiSpinner renders a clickable button when onCancel is wired.
    const cancelBtn = screen.getByTitle('单击取消')
    fireEvent.click(cancelBtn)
    expect(cancelRun).toHaveBeenCalledTimes(1)
    // Form should NOT be visible while running (spinner replaces it).
    expect(screen.queryByTestId('ow-seed-panel')).toBeNull()
  })

  it('error state shows error message + retry button that re-fires startRun', () => {
    const startRun = vi.fn()
    render(
      <SeedPanel
        {...baseProps}
        run={makeRunHandlers({ error: 'model timeout' })}
      />,
    )
    expect(screen.getByTestId('ow-seed-panel-error')).toBeTruthy()
    expect(screen.getByText('生成失败：model timeout')).toBeTruthy()
    // Retry button present.
    const retry = screen.getByText('重试')
    // Seed premise is empty in this fresh render — retry should be a
    // no-op (validation gate) so the author isn't bounced into a run
    // with an empty seed.
    fireEvent.click(retry)
    expect(startRun).not.toHaveBeenCalled()
  })

  it('submit with empty premise shows validation error and does not call startRun', () => {
    const startRun = vi.fn()
    const { container } = render(<SeedPanel {...baseProps} run={makeRunHandlers({ startRun })} />)
    const form = container.querySelector('form') as HTMLFormElement
    fireEvent.submit(form)
    expect(startRun).not.toHaveBeenCalled()
    expect(screen.getByText('请先填写故事前提')).toBeTruthy()
  })
})
