// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { ProposalBanner } from './ProposalBanner.js'

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
})

describe('ProposalBanner — review state (态① 待审查)', () => {
  it('renders ✦ badge + message + context + 审查 button + × dismiss', () => {
    const onReview = vi.fn()
    const onDismiss = vi.fn()
    render(
      <ProposalBanner
        state="review"
        mode="volume-expand"
        message="卷展开建议"
        context="新增 17 章"
        onReview={onReview}
        onDismiss={onDismiss}
      />,
    )
    expect(screen.getByText('✦')).toBeTruthy()
    expect(screen.getByText(/卷展开建议/)).toBeTruthy()
    expect(screen.getByText(/新增 17 章/)).toBeTruthy()
    expect(screen.getByText('审查 →')).toBeTruthy()
    expect(screen.getByText('×')).toBeTruthy()
  })

  it('clicking 审查 → calls onReview once', () => {
    const onReview = vi.fn()
    render(
      <ProposalBanner
        state="review"
        mode="chapter-create"
        message="新建章节"
        onReview={onReview}
        onDismiss={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByText('审查 →'))
    expect(onReview).toHaveBeenCalledTimes(1)
  })

  it('clicking × calls onDismiss once', () => {
    const onDismiss = vi.fn()
    render(
      <ProposalBanner
        state="review"
        mode="restructure"
        message="结构重组建议"
        onReview={vi.fn()}
        onDismiss={onDismiss}
      />,
    )
    fireEvent.click(screen.getByText('×'))
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})

describe('ProposalBanner — settled state (态② 已结算)', () => {
  it('renders ✓ badge + message + context + countdown + 撤销 button', () => {
    const onUndo = vi.fn()
    render(
      <ProposalBanner
        state="settled"
        mode="volume-expand"
        message="已展开 第二卷"
        context="新增 17 章"
        countdown={4}
        onUndo={onUndo}
      />,
    )
    expect(screen.getByText('✓')).toBeTruthy()
    expect(screen.getByText(/已展开 第二卷/)).toBeTruthy()
    expect(screen.getByText(/新增 17 章/)).toBeTruthy()
    expect(screen.getByText('4')).toBeTruthy()
    expect(screen.getByText('撤销')).toBeTruthy()
  })

  it('clicking 撤销 calls onUndo once', () => {
    const onUndo = vi.fn()
    render(
      <ProposalBanner
        state="settled"
        mode="chapter-create"
        message="已应用 第 26 章"
        countdown={5}
        onUndo={onUndo}
      />,
    )
    fireEvent.click(screen.getByText('撤销'))
    expect(onUndo).toHaveBeenCalledTimes(1)
  })

  it('does not render × dismiss in settled state (auto-dismiss via countdown)', () => {
    render(
      <ProposalBanner
        state="settled"
        mode="restructure"
        message="已重组大纲"
        context="8 项"
        countdown={3}
        onUndo={vi.fn()}
      />,
    )
    expect(screen.queryByText('×')).toBeNull()
  })

  it('renders without context when not provided (exactOptionalPropertyTypes)', () => {
    render(
      <ProposalBanner
        state="settled"
        mode="chapter-create"
        message="已应用 第 1 章"
        countdown={5}
        onUndo={vi.fn()}
      />,
    )
    expect(screen.getByText('✓')).toBeTruthy()
    expect(screen.getByText(/已应用 第 1 章/)).toBeTruthy()
  })
})
