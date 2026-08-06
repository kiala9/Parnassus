// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest'

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkshopFooter } from './WorkshopFooter'

afterEach(() => cleanup())

describe('WorkshopFooter revision lock', () => {
  it('blocks every edit exit while an AI revision owns the persistence boundary', async () => {
    const onCancelEdit = vi.fn()
    render(
      <WorkshopFooter
        mode="editing"
        running={false}
        revisionLocked
        activeDraft={null}
        activeIndex={1}
        activeRevision={1}
        finalIndex={null}
        onRetry={vi.fn()}
        onCancelEdit={onCancelEdit}
        onSaveEdit={vi.fn()}
        onForkEdit={vi.fn()}
        onRequestReaudit={vi.fn()}
        onCompleteAndAudit={vi.fn()}
        onSetFinal={vi.fn()}
        hasDirtyFields
        formatRepairSession
      />,
    )

    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '保存为新版本' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '补全并审核' })).toBeDisabled()
    const cancel = screen.getByRole('button', { name: '取消' })
    expect(cancel).toBeDisabled()
    await userEvent.click(cancel)
    expect(onCancelEdit).not.toHaveBeenCalled()
  })

  it('leaves save ownership to the focus window when rendered as the workshop header', () => {
    render(
      <WorkshopFooter
        placement="header"
        heading={<span>测试设定稿</span>}
        mode="editing"
        running={false}
        activeDraft={null}
        activeIndex={1}
        activeRevision={1}
        finalIndex={null}
        onRetry={vi.fn()}
        onCancelEdit={vi.fn()}
        onSaveEdit={vi.fn()}
        onForkEdit={vi.fn()}
        onRequestReaudit={vi.fn()}
        onSetFinal={vi.fn()}
        hasDirtyFields
      />,
    )

    expect(screen.getByRole('toolbar', { name: '设定稿工作室控件' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull()
    expect(screen.queryByRole('button', { name: '保存为新版本' })).toBeNull()
    expect(screen.getByRole('button', { name: '取消' })).toBeInTheDocument()
  })
})

describe('WorkshopFooter running header navigation', () => {
  it('keeps 返回写作 visible while a Workshop task is running', () => {
    render(
      <WorkshopFooter
        placement="header"
        heading={<span>测试设定稿</span>}
        mode="running"
        running
        activeDraft={null}
        activeIndex={1}
        activeRevision={1}
        finalIndex={null}
        onClose={vi.fn()}
        onRetry={vi.fn()}
        onCancelEdit={vi.fn()}
        onSaveEdit={vi.fn()}
        onRequestReaudit={vi.fn()}
        onSetFinal={vi.fn()}
        hasDirtyFields={false}
      />,
    )

    expect(screen.getByRole('button', { name: '返回写作' })).toBeDisabled()
  })
})
