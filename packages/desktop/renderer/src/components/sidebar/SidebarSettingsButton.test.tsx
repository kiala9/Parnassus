// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, fireEvent, screen, cleanup } from '@testing-library/react'
import { SidebarSettingsButton } from './SidebarSettingsButton'

afterEach(() => {
  cleanup()
})

describe('SidebarSettingsButton', () => {
  it('renders 设置 label', () => {
    render(<SidebarSettingsButton onClick={() => {}} />)
    expect(screen.getByText('设置')).toBeInTheDocument()
  })

  it('calls onClick when clicked', () => {
    const onClick = vi.fn()
    render(<SidebarSettingsButton onClick={onClick} />)
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})
