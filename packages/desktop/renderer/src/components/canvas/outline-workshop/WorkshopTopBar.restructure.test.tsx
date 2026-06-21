// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import { WorkshopTopBar } from './WorkshopTopBar.js'
import { WorkshopProvider } from './workshop-context.js'
afterEach(cleanup)

describe('WorkshopTopBar — restructure confirm + no mode', () => {
  it('does not render a Browse/Edit segment', () => {
    const { queryByRole } = render(<WorkshopProvider><WorkshopTopBar bookTitle="B" /></WorkshopProvider>)
    expect(queryByRole('tab', { name: 'Edit' })).toBeNull()
    expect(queryByRole('tab', { name: 'Browse' })).toBeNull()
  })
  it('clicking AI 建议重组 shows a confirm and only fires onRestructureAI on 继续', () => {
    const onRestructureAI = vi.fn()
    const { getByText, queryByText } = render(
      <WorkshopProvider><WorkshopTopBar bookTitle="B" onRestructureAI={onRestructureAI} /></WorkshopProvider>,
    )
    fireEvent.click(getByText('AI 建议重组'))
    expect(onRestructureAI).not.toHaveBeenCalled()
    expect(getByText('继续')).toBeTruthy()
    fireEvent.click(getByText('继续'))
    expect(onRestructureAI).toHaveBeenCalledTimes(1)
    expect(queryByText('继续')).toBeNull()
  })
  it('取消 dismisses without firing', () => {
    const onRestructureAI = vi.fn()
    const { getByText } = render(
      <WorkshopProvider><WorkshopTopBar bookTitle="B" onRestructureAI={onRestructureAI} /></WorkshopProvider>,
    )
    fireEvent.click(getByText('AI 建议重组'))
    fireEvent.click(getByText('取消'))
    expect(onRestructureAI).not.toHaveBeenCalled()
  })

  // Fix 3 — while a restructure run is live, a 中止 abort sits next to the
  // 结构重组中… label and calls onAbortRestructure.
  it('restructure-running shows a 中止 abort wired to onAbortRestructure', () => {
    const onAbortRestructure = vi.fn()
    const { getByText } = render(
      <WorkshopProvider>
        <WorkshopTopBar
          bookTitle="B"
          onRestructureAI={vi.fn()}
          aiRunning
          restructureRunning
          onAbortRestructure={onAbortRestructure}
        />
      </WorkshopProvider>,
    )
    expect(getByText('结构重组中…')).toBeTruthy()
    fireEvent.click(getByText('中止'))
    expect(onAbortRestructure).toHaveBeenCalledTimes(1)
  })

  it('does not render the 中止 abort when not restructure-running', () => {
    const { queryByText } = render(
      <WorkshopProvider>
        <WorkshopTopBar bookTitle="B" onRestructureAI={vi.fn()} onAbortRestructure={vi.fn()} />
      </WorkshopProvider>,
    )
    expect(queryByText('中止')).toBeNull()
  })
})
