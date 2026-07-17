// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest'

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { WorkshopFooter } from './WorkshopFooter'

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
})
