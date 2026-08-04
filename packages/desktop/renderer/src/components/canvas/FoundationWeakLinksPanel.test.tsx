// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FoundationWeakLinksPanel } from './FoundationWeakLinksPanel'
import { v3BriefLifecycleState } from './foundation-brief-test-fixture'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('FoundationWeakLinksPanel', () => {
  it('presents pending weak links as required disposition cards with human labels', () => {
    const { state } = v3BriefLifecycleState({ weakLinkGate: 'needs_disposition' })
    render(
      <FoundationWeakLinksPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={vi.fn(async () => {})}
      />,
    )

    expect(screen.getByText('薄弱环节 · 1 项待处置')).toBeInTheDocument()
    expect(screen.getByText('确认 Foundation Brief 前，请逐项选择处理方式。')).toBeInTheDocument()
    expect(screen.getByText('待处置 1')).toBeInTheDocument()
    expect(screen.getByText('支撑跳跃')).toBeInTheDocument()
    // The variable-style raw kind is not user-visible text anymore.
    expect(screen.queryByText('unsupported_bridge')).not.toBeInTheDocument()
    expect(screen.getByText('待你决定')).toBeInTheDocument()
    expect(screen.getByText('请选择处置方式')).toBeInTheDocument()
    expect(screen.getByText('必选')).toBeInTheDocument()
    const group = screen.getByRole('group', { name: '处置薄弱环节：支撑跳跃' })
    expect(within(group).getByText('返回关联决定重新回答')).toBeInTheDocument()
    expect(within(group).getByText('保留风险并写入 Brief')).toBeInTheDocument()
    expect(within(group).getByText('不阻止确认，交给 Architect 自由处理')).toBeInTheDocument()
    for (const name of ['转回改：支撑跳跃', '接受风险：支撑跳跃', '标记不阻塞：支撑跳跃']) {
      expect(within(group).getByRole('button', { name }).querySelector('svg')).not.toBeNull()
    }
  })

  it('sends the disposition command with the lifecycle expectation', async () => {
    const onCommand = vi.fn(async () => {})
    const { state, candidateRef } = v3BriefLifecycleState({ weakLinkGate: 'needs_disposition' })
    render(
      <FoundationWeakLinksPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={onCommand}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '接受风险：支撑跳跃' }))
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'dispose-weak-link',
      weakLinkId: 'weak-v3-bridge',
      disposition: 'accept_risk',
      expectedBriefRef: candidateRef,
      expectedBasisRevision: 8,
      expectedBasisFingerprint: 'basis-live',
    })))
  })

  it('marks the recorded disposition as the selected option once the journal catches up', () => {
    const { state } = v3BriefLifecycleState({
      weakLinkGate: 'clear',
      weakLinkCount: 2,
      dispositions: [{
        weakLinkId: 'weak-v3-bridge',
        disposition: 'accept_risk',
        note: '首卷用驻留条件换取地方服从。',
      }, {
        weakLinkId: 'weak-v3-pace',
        disposition: 'mark_non_blocking',
      }],
    })
    render(
      <FoundationWeakLinksPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={vi.fn(async () => {})}
      />,
    )

    expect(screen.getByText('已处置 2 / 2')).toBeInTheDocument()
    expect(screen.getByText('已接受风险')).toBeInTheDocument()
    expect(screen.getByText('已交给 Architect')).toBeInTheDocument()
    expect(screen.queryByText('待你决定')).not.toBeInTheDocument()
    expect(screen.getByText(/处置说明：首卷用驻留条件/)).toBeInTheDocument()
    const selected = screen.getByRole('button', { name: '接受风险：支撑跳跃' })
    expect(selected).toHaveAttribute('aria-pressed', 'true')
    expect(selected).toBeDisabled()
    const delegated = screen.getByRole('button', { name: '标记不阻塞：连载缺口' })
    expect(delegated).toHaveAttribute('aria-pressed', 'true')
    expect(delegated).toBeDisabled()
  })

  it('keeps remaining pending weak links actionable while others are already disposed', () => {
    const { state } = v3BriefLifecycleState({
      weakLinkGate: 'needs_disposition',
      weakLinkCount: 2,
      dispositions: [{ weakLinkId: 'weak-v3-bridge', disposition: 'revise' }],
    })
    render(
      <FoundationWeakLinksPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={vi.fn(async () => {})}
      />,
    )

    expect(screen.getByText('薄弱环节 · 1 项待处置')).toBeInTheDocument()
    expect(screen.getByText('待处置 1')).toBeInTheDocument()
    expect(screen.getByText('已转回改')).toBeInTheDocument()
    const revise = screen.getByRole('button', { name: '转回改：支撑跳跃' })
    expect(revise).toHaveAttribute('aria-pressed', 'true')
    expect(revise).toBeDisabled()
    expect(screen.getByRole('button', { name: '接受风险：连载缺口' })).toBeEnabled()
  })

  it('shows a per-card saving state while the disposition command is in flight', async () => {
    let resolveCommand: (() => void) | undefined
    const onCommand = vi.fn(() => new Promise<void>((resolve) => {
      resolveCommand = resolve
    }))
    const { state } = v3BriefLifecycleState({ weakLinkGate: 'needs_disposition' })
    render(
      <FoundationWeakLinksPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={onCommand}
      />,
    )

    const acceptRisk = screen.getByRole('button', { name: '接受风险：支撑跳跃' })
    fireEvent.click(acceptRisk)

    expect(await screen.findByText('正在保存处置…')).toBeInTheDocument()
    expect(acceptRisk).toBeDisabled()
    expect(acceptRisk).toHaveTextContent('保存中…')
    expect(screen.getByRole('button', { name: '转回改：支撑跳跃' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '标记不阻塞：支撑跳跃' })).toBeDisabled()

    await act(async () => {
      resolveCommand?.()
    })
    await waitFor(() => expect(screen.queryByText('正在保存处置…')).not.toBeInTheDocument())
  })

  it('keeps the failure next to the card and allows retry when saving fails', async () => {
    const onCommand = vi.fn(async () => {
      throw new Error('ipc down')
    })
    const { state } = v3BriefLifecycleState({ weakLinkGate: 'needs_disposition' })
    render(
      <FoundationWeakLinksPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={onCommand}
      />,
    )

    const acceptRisk = screen.getByRole('button', { name: '接受风险：支撑跳跃' })
    fireEvent.click(acceptRisk)

    expect(await screen.findByRole('alert')).toHaveTextContent('处置保存失败，请重试。')
    expect(acceptRisk).toBeEnabled()
    fireEvent.click(acceptRisk)
    await waitFor(() => expect(onCommand).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('alert')).toHaveTextContent('处置保存失败，请重试。')
  })

  it('moves focus across disposition options with arrow keys', () => {
    const { state } = v3BriefLifecycleState({ weakLinkGate: 'needs_disposition' })
    render(
      <FoundationWeakLinksPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={vi.fn(async () => {})}
      />,
    )

    const revise = screen.getByRole('button', { name: '转回改：支撑跳跃' })
    const acceptRisk = screen.getByRole('button', { name: '接受风险：支撑跳跃' })
    const markNonBlocking = screen.getByRole('button', { name: '标记不阻塞：支撑跳跃' })
    revise.focus()
    fireEvent.keyDown(revise, { key: 'ArrowRight' })
    expect(acceptRisk).toHaveFocus()
    fireEvent.keyDown(acceptRisk, { key: 'ArrowRight' })
    expect(markNonBlocking).toHaveFocus()
    fireEvent.keyDown(markNonBlocking, { key: 'ArrowRight' })
    expect(revise).toHaveFocus()
    fireEvent.keyDown(revise, { key: 'ArrowLeft' })
    expect(markNonBlocking).toHaveFocus()
  })

  it('shows an empty note when the display Brief lists no weak links', () => {
    const { state } = v3BriefLifecycleState({ weakLinkCount: 0 })
    render(
      <FoundationWeakLinksPanel
        interview={state}
        sending={false}
        error={null}
        onCommand={vi.fn(async () => {})}
      />,
    )

    expect(screen.getByText('当前 Brief 未标注薄弱环节。')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: /处置薄弱环节/ })).not.toBeInTheDocument()
  })
})
