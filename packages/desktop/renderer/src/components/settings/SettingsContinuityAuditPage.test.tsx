// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { SettingsContinuityAuditPage } from './SettingsContinuityAuditPage'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('SettingsContinuityAuditPage', () => {
  let mockGet: any
  let mockSet: any
  let mockGetState: any
  let mockResolveIntervalSuggestion: any
  let mockRunNow: any
  let mockOnUpdated: any
  let unsubscribeMock: any

  beforeEach(() => {
    mockGet = vi.fn().mockResolvedValue({ intervalChapters: 10 })
    mockSet = vi.fn().mockResolvedValue(undefined)
    mockGetState = vi.fn().mockResolvedValue({
      consecutiveContinuityPasses: 0,
      continuityIntervalSuggestions: [],
    })
    mockResolveIntervalSuggestion = vi.fn().mockResolvedValue({
      consecutiveContinuityPasses: 0,
      continuityIntervalOverride: 20,
      continuityIntervalSuggestions: [
        {
          id: 'cis-1',
          kind: 'continuity_interval_suggestion',
          status: 'accepted',
          triggerPasses: 3,
          currentIntervalChapters: 10,
          suggestedIntervalChapters: 20,
          createdAt: '2026-06-06T00:00:00.000Z',
          decidedAt: '2026-06-06T00:01:00.000Z',
        },
      ],
    })
    mockRunNow = vi.fn().mockResolvedValue(undefined)
    unsubscribeMock = vi.fn()
    mockOnUpdated = vi.fn().mockReturnValue(unsubscribeMock)

    ;(window as any).muses = {
      continuityAudit: {
        get: mockGet,
        set: mockSet,
        getState: mockGetState,
        resolveIntervalSuggestion: mockResolveIntervalSuggestion,
        runNow: mockRunNow,
        onUpdated: mockOnUpdated,
      }
    }
  })

  it('renders loading state when config is null', () => {
    mockGet.mockReturnValue(new Promise(() => {})) // never resolves
    render(<SettingsContinuityAuditPage />)
    expect(screen.getByText('正在加载配置...')).toBeInTheDocument()
  })

  it('renders interval input and default value', async () => {
    render(<SettingsContinuityAuditPage />)
    await waitFor(() => {
      expect(screen.queryByText('正在加载配置...')).not.toBeInTheDocument()
    })
    const input = screen.getByLabelText('触发间隔（章节）') as HTMLInputElement
    expect(input.value).toBe('10')
  })

  it('surfaces cost warning when interval is below 5', async () => {
    mockGet.mockResolvedValue({ intervalChapters: 3 })
    render(<SettingsContinuityAuditPage />)
    await waitFor(() => {
      expect(screen.queryByText('正在加载配置...')).not.toBeInTheDocument()
    })
    const warning = screen.getByText(/高频审计成本提示/).closest('.cag-warning')
    expect(warning).toBeInTheDocument()
    expect(warning).not.toHaveTextContent(/⚠/)
    expect(warning!.querySelector('svg')).toBeInTheDocument()

    const input = screen.getByLabelText('触发间隔（章节）') as HTMLInputElement
    fireEvent.change(input, { target: { value: '6' } })
    expect(screen.queryByText(/高频审计成本提示/)).not.toBeInTheDocument()

    fireEvent.change(input, { target: { value: '4' } })
    const updatedWarning = screen.getByText(/高频审计成本提示/).closest('.cag-warning')
    expect(updatedWarning).toBeInTheDocument()
    expect(updatedWarning).not.toHaveTextContent(/⚠/)
    expect(updatedWarning!.querySelector('svg')).toBeInTheDocument()
  })

  it('clamps value to 20 on blur when input is above 20', async () => {
    render(<SettingsContinuityAuditPage />)
    await waitFor(() => {
      expect(screen.queryByText('正在加载配置...')).not.toBeInTheDocument()
    })
    const input = screen.getByLabelText('触发间隔（章节）') as HTMLInputElement
    fireEvent.change(input, { target: { value: '25' } })
    fireEvent.blur(input)

    expect(input.value).toBe('20')
    expect(mockSet).toHaveBeenCalledWith({ intervalChapters: 20 })
  })

  it('restores default/previous value on invalid input blur', async () => {
    render(<SettingsContinuityAuditPage />)
    await waitFor(() => {
      expect(screen.queryByText('正在加载配置...')).not.toBeInTheDocument()
    })
    const input = screen.getByLabelText('触发间隔（章节）') as HTMLInputElement
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)

    expect(input.value).toBe('10')
    expect(mockSet).not.toHaveBeenCalled()
  })

  it('shows a durable interval suggestion and applies it on accept', async () => {
    mockGetState.mockResolvedValue({
      consecutiveContinuityPasses: 3,
      continuityIntervalSuggestions: [
        {
          id: 'cis-1',
          kind: 'continuity_interval_suggestion',
          status: 'pending',
          triggerPasses: 3,
          currentIntervalChapters: 10,
          suggestedIntervalChapters: 20,
          createdAt: '2026-06-06T00:00:00.000Z',
        },
      ],
    })
    render(<SettingsContinuityAuditPage />)
    await waitFor(() => {
      expect(screen.queryByText('正在加载配置...')).not.toBeInTheDocument()
    })

    expect(screen.getByText(/本书连续 3 次通过连续性审计/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '允许' }))

    await waitFor(() => {
      expect(mockResolveIntervalSuggestion).toHaveBeenCalledWith({
        suggestionId: 'cis-1',
        action: 'accept',
      })
    })
    expect(screen.getByText('已为本书调大审计间隔')).toBeInTheDocument()
  })

  it('dismisses a durable interval suggestion', async () => {
    mockGetState.mockResolvedValue({
      consecutiveContinuityPasses: 3,
      continuityIntervalSuggestions: [
        {
          id: 'cis-1',
          kind: 'continuity_interval_suggestion',
          status: 'pending',
          triggerPasses: 3,
          currentIntervalChapters: 10,
          suggestedIntervalChapters: 20,
          createdAt: '2026-06-06T00:00:00.000Z',
        },
      ],
    })
    render(<SettingsContinuityAuditPage />)
    await waitFor(() => {
      expect(screen.getByText(/本书连续 3 次通过连续性审计/)).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: '忽略' }))

    await waitFor(() => {
      expect(mockResolveIntervalSuggestion).toHaveBeenCalledWith({
        suggestionId: 'cis-1',
        action: 'dismiss',
      })
    })
    expect(screen.queryByText(/本书连续 3 次通过连续性审计/)).not.toBeInTheDocument()
  })

  it('calls runNow when manual run button is clicked', async () => {
    render(<SettingsContinuityAuditPage />)
    await waitFor(() => {
      expect(screen.queryByText('正在加载配置...')).not.toBeInTheDocument()
    })
    const runBtn = screen.getByRole('button', { name: /现在运行审计/ })
    fireEvent.click(runBtn)

    expect(mockRunNow).toHaveBeenCalled()
    await waitFor(() => {
      expect(screen.getByText('审计运行指令发送成功')).toBeInTheDocument()
    })
  })
})
