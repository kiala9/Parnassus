// @vitest-environment jsdom

import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RedactionToolbar } from '../../right-sidebar/RedactionToolbar'
import { SectionRewriteToolbar } from './SectionRewriteToolbar'

vi.mock('../../right-sidebar/RedactionToolbar', () => ({
  RedactionToolbar: vi.fn(() => <div data-testid="shared-redaction-toolbar" />),
}))

describe('SectionRewriteToolbar', () => {
  beforeEach(() => {
    vi.mocked(RedactionToolbar).mockClear()
  })

  it('delegates workshop rewrite controls to the editor shared toolbar', () => {
    const onRestore = vi.fn()

    render(
      <SectionRewriteToolbar
        phase="done"
        charCount={12}
        view="new"
        onToggleView={vi.fn()}
        onAccept={vi.fn()}
        onRestore={onRestore}
        onStop={vi.fn()}
        onRetry={vi.fn()}
      />,
    )

    expect(screen.queryByTestId('shared-redaction-toolbar')).not.toBeNull()
    expect(vi.mocked(RedactionToolbar)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(RedactionToolbar).mock.calls[0]?.[0]).toMatchObject({
      phase: 'done',
      charCount: 12,
      view: 'new',
      onReject: onRestore,
    })
  })

  it('forwards accept-format error and acceptDisabled to the shared toolbar', () => {
    render(
      <SectionRewriteToolbar
        phase="done"
        charCount={12}
        view="new"
        error="卷纲格式待补全"
        acceptDisabled
        onToggleView={vi.fn()}
        onAccept={vi.fn()}
        onRestore={vi.fn()}
        onStop={vi.fn()}
        onRetry={vi.fn()}
      />,
    )

    expect(vi.mocked(RedactionToolbar).mock.calls[0]?.[0]).toMatchObject({
      phase: 'done',
      error: '卷纲格式待补全',
      acceptDisabled: true,
    })
  })
})
