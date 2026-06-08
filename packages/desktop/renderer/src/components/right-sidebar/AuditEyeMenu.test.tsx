// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuditEyeMenu } from './AuditEyeMenu'

afterEach(() => cleanup())

describe('AuditEyeMenu', () => {
  it('disables the eye button when there is no report', () => {
    render(
      <AuditEyeMenu
        auditOpen={false}
        onToggle={vi.fn()}
        disabled
        unresolvedCount={0}
        visibleSeverities={{ block: true, warn: true, info: true }}
        onVisibleSeveritiesChange={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: '审稿批注' })).toBeDisabled()
  })

  it('shows severity checkboxes on hover and toggles info visibility', () => {
    const onVisibleSeveritiesChange = vi.fn()
    const { container } = render(
      <AuditEyeMenu
        auditOpen
        onToggle={vi.fn()}
        disabled={false}
        unresolvedCount={2}
        visibleSeverities={{ block: true, warn: true, info: true }}
        onVisibleSeveritiesChange={onVisibleSeveritiesChange}
      />,
    )

    fireEvent.mouseEnter(container.querySelector('.rs-editor-eye-wrap')!)
    expect(screen.getByText('审稿批注 · 显示类型')).toBeInTheDocument()

    const infoBox = screen.getByLabelText('info')
    fireEvent.click(infoBox)
    expect(onVisibleSeveritiesChange).toHaveBeenCalledWith({
      block: true,
      warn: true,
      info: false,
    })
  })
})
