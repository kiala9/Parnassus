// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ReasoningMenu } from './ReasoningMenu'

afterEach(cleanup)

describe('ReasoningMenu', () => {
  it('renders supported efforts and selects one', () => {
    const onSelect = vi.fn()
    render(
      <ReasoningMenu
        efforts={['default', 'low', 'medium', 'high', 'max']}
        selected="default"
        onSelect={onSelect}
      />,
    )

    expect(screen.getByText('Default')).toBeInTheDocument()
    expect(screen.getByText('Max')).toBeInTheDocument()
    fireEvent.click(screen.getByText('High'))
    expect(onSelect).toHaveBeenCalledWith('high')
  })

  it('shows unknown-profile empty state without claiming lack of support', () => {
    render(<ReasoningMenu efforts={[]} selected={undefined} onSelect={vi.fn()} />)
    expect(screen.getByText(/未提供可选推理档位/)).toBeInTheDocument()
  })
})
