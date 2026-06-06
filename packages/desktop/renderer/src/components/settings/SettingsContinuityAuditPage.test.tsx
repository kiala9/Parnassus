// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react'
import { SettingsContinuityAuditPage } from './SettingsContinuityAuditPage'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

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
  let mockResolveSidecar: any
  let mockApplyRulePatch: any
  let mockRejectRulePatch: any
  let mockOnUpdated: any
  let mockOnGateUpdated: any
  let unsubscribeMock: any
  let gateUnsubscribeMock: any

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
    mockResolveSidecar = vi.fn().mockResolvedValue(undefined)
    mockApplyRulePatch = vi.fn().mockResolvedValue(undefined)
    mockRejectRulePatch = vi.fn().mockResolvedValue(undefined)
    unsubscribeMock = vi.fn()
    gateUnsubscribeMock = vi.fn()
    mockOnUpdated = vi.fn().mockReturnValue(unsubscribeMock)
    mockOnGateUpdated = vi.fn().mockReturnValue(gateUnsubscribeMock)

    ;(window as any).muses = {
      continuityAudit: {
        get: mockGet,
        set: mockSet,
        getState: mockGetState,
        resolveIntervalSuggestion: mockResolveIntervalSuggestion,
        runNow: mockRunNow,
        resolveSidecar: mockResolveSidecar,
        applyRulePatch: mockApplyRulePatch,
        rejectRulePatch: mockRejectRulePatch,
        onUpdated: mockOnUpdated,
        onGateUpdated: mockOnGateUpdated,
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
    await waitFor(() => {
      expect(input.value).toBe('10')
    })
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

  it('shows sidecar confirmation when requiresSecondConfirmation is true', async () => {
    mockGetState.mockResolvedValue({
      consecutiveContinuityPasses: 0,
      continuityIntervalSuggestions: [],
      caSidecar: { requiresSecondConfirmation: true },
    })
    render(<SettingsContinuityAuditPage />)
    await waitFor(() => {
      expect(screen.getByText('CA 侧车确认')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: '确认继续' }))

    await waitFor(() => {
      expect(mockResolveSidecar).toHaveBeenCalledWith({ action: 'confirm' })
    })
  })

  it('lists pending rule writeback patches and applies one', async () => {
    mockGetState.mockResolvedValue({
      consecutiveContinuityPasses: 0,
      continuityIntervalSuggestions: [],
      cpfSuppressionMasks: [
        {
          maskId: 'mask-1',
          status: 'active',
          fingerprint: 'fp-1',
          issueId: 'issue-1',
          reason: 'accepted continuity issue',
          sourceChapter: 10,
          createdAt: '2026-06-06T00:00:00.000Z',
        },
      ],
      ruleWritebackPatches: [
        {
          id: 'patch-1',
          targetStore: 'book-rules',
          scope: 'book',
          entityId: '张三',
          ruleFamily: 'location',
          baseVersion: 1,
          expectedEntityHash: 'hash-1',
          operations: [],
          sourceMaskIds: ['mask-1'],
          rationale: 'Suppress repeat CPF warning for 张三 location',
          status: 'pending',
          createdAt: '2026-06-06T00:00:00.000Z',
        },
      ],
    })
    render(<SettingsContinuityAuditPage />)
    await waitFor(() => {
      expect(screen.getByText(/待审规则回写/)).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: '批准' }))

    await waitFor(() => {
      expect(mockApplyRulePatch).toHaveBeenCalledWith('patch-1')
    })
    expect(screen.getByText('规则回写已批准')).toBeInTheDocument()
  })

  it('disables applying a rule writeback patch when its source mask is inactive', async () => {
    mockGetState.mockResolvedValue({
      consecutiveContinuityPasses: 0,
      continuityIntervalSuggestions: [],
      cpfSuppressionMasks: [
        {
          maskId: 'mask-closed',
          status: 'expired',
          fingerprint: 'fp-closed',
          issueId: 'issue-closed',
          reason: 'accepted continuity issue',
          sourceChapter: 10,
          createdAt: '2026-06-06T00:00:00.000Z',
        },
      ],
      ruleWritebackPatches: [
        {
          id: 'patch-closed',
          targetStore: 'book-rules',
          scope: 'book',
          entityId: '张三',
          ruleFamily: 'location',
          baseVersion: 1,
          expectedEntityHash: 'hash-closed',
          operations: [],
          sourceMaskIds: ['mask-closed'],
          rationale: 'Suppress stale CPF warning',
          status: 'pending',
          createdAt: '2026-06-06T00:00:00.000Z',
        },
      ],
    })
    render(<SettingsContinuityAuditPage />)
    await waitFor(() => {
      expect(screen.getByText(/待审规则回写/)).toBeInTheDocument()
    })

    const applyButton = screen.getByRole('button', { name: '批准' })
    expect(applyButton).toBeDisabled()
    expect(applyButton).toHaveAttribute('title', '关联的 CPF 掩码已失效，无法批准')
    fireEvent.click(applyButton)

    expect(mockApplyRulePatch).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '拒绝' })).toBeEnabled()
  })

  it('disables applying a rule writeback patch without source masks', async () => {
    mockGetState.mockResolvedValue({
      consecutiveContinuityPasses: 0,
      continuityIntervalSuggestions: [],
      cpfSuppressionMasks: [],
      ruleWritebackPatches: [
        {
          id: 'patch-empty',
          targetStore: 'book-rules',
          scope: 'book',
          entityId: '张三',
          ruleFamily: 'location',
          baseVersion: 1,
          expectedEntityHash: 'hash-empty',
          operations: [],
          sourceMaskIds: [],
          rationale: 'Invalid patch without source mask',
          status: 'pending',
          createdAt: '2026-06-06T00:00:00.000Z',
        },
      ],
    })
    render(<SettingsContinuityAuditPage />)
    await waitFor(() => {
      expect(screen.getByText(/待审规则回写/)).toBeInTheDocument()
    })

    expect(screen.getByRole('button', { name: '批准' })).toBeDisabled()
    expect(mockApplyRulePatch).not.toHaveBeenCalled()
  })

  it('rejects a pending rule writeback patch', async () => {
    mockGetState.mockResolvedValue({
      consecutiveContinuityPasses: 0,
      continuityIntervalSuggestions: [],
      ruleWritebackPatches: [
        {
          id: 'patch-2',
          targetStore: 'book-rules',
          scope: 'book',
          entityId: '李四',
          ruleFamily: 'alive_state',
          baseVersion: 1,
          expectedEntityHash: 'hash-2',
          operations: [],
          sourceMaskIds: ['mask-2'],
          rationale: 'Reject candidate patch',
          status: 'pending',
          createdAt: '2026-06-06T00:00:00.000Z',
        },
      ],
    })
    render(<SettingsContinuityAuditPage />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '拒绝' })).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: '拒绝' }))

    await waitFor(() => {
      expect(mockRejectRulePatch).toHaveBeenCalledWith('patch-2')
    })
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

  it('refreshes runtime state when a continuity gate update arrives', async () => {
    let gateUpdated: (() => void) | null = null
    mockOnGateUpdated.mockImplementation((cb: () => void) => {
      gateUpdated = cb
      return gateUnsubscribeMock
    })
    mockGetState
      .mockResolvedValueOnce({
        consecutiveContinuityPasses: 0,
        continuityIntervalSuggestions: [],
      })
      .mockResolvedValueOnce({
        consecutiveContinuityPasses: 0,
        continuityIntervalSuggestions: [],
        caSidecar: { requiresSecondConfirmation: true },
      })

    render(<SettingsContinuityAuditPage />)
    await waitFor(() => {
      expect(screen.queryByText('正在加载配置...')).not.toBeInTheDocument()
    })
    expect(screen.queryByText('CA 侧车确认')).not.toBeInTheDocument()

    await act(async () => {
      gateUpdated?.()
    })

    await waitFor(() => {
      expect(screen.getByText('CA 侧车确认')).toBeInTheDocument()
    })
    expect(mockGetState).toHaveBeenCalledTimes(2)
  })

  it('ignores stale runtime refreshes that resolve out of order', async () => {
    let gateUpdated: (() => void) | null = null
    mockOnGateUpdated.mockImplementation((cb: () => void) => {
      gateUpdated = cb
      return gateUnsubscribeMock
    })
    const first = deferred<any>()
    const second = deferred<any>()
    mockGetState
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)

    render(<SettingsContinuityAuditPage />)
    await waitFor(() => {
      expect(screen.queryByText('正在加载配置...')).not.toBeInTheDocument()
    })

    await act(async () => {
      gateUpdated?.()
    })
    await act(async () => {
      second.resolve({
        consecutiveContinuityPasses: 0,
        continuityIntervalSuggestions: [],
        caSidecar: { requiresSecondConfirmation: true },
      })
      await second.promise
    })
    await waitFor(() => {
      expect(screen.getByText('CA 侧车确认')).toBeInTheDocument()
    })

    await act(async () => {
      first.resolve({
        consecutiveContinuityPasses: 0,
        continuityIntervalSuggestions: [],
      })
      await first.promise
    })

    expect(screen.getByText('CA 侧车确认')).toBeInTheDocument()
  })
})
