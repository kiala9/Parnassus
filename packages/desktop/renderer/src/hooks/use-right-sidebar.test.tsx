// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, it, expect } from 'vitest'
import { cleanup, render, screen, act } from '@testing-library/react'
import { RightSidebarProvider, useRightSidebar } from './use-right-sidebar'

afterEach(() => cleanup())

function Probe() {
  const { active, setActive } = useRightSidebar()
  return (
    <div>
      <span data-testid="active">{active}</span>
      <button onClick={() => setActive('editor')}>switch</button>
    </div>
  )
}

describe('useRightSidebar', () => {
  it('provides default active = transcript and setActive switches it', () => {
    render(
      <RightSidebarProvider>
        <Probe />
      </RightSidebarProvider>,
    )
    expect(screen.getByTestId('active').textContent).toBe('transcript')
    act(() => {
      screen.getByText('switch').click()
    })
    expect(screen.getByTestId('active').textContent).toBe('editor')
  })

  it('throws when used outside provider', () => {
    const orig = console.error
    console.error = () => undefined
    expect(() => render(<Probe />)).toThrow(/RightSidebarProvider/)
    console.error = orig
  })

  it('accepts initial active prop', () => {
    render(
      <RightSidebarProvider initialActive="logs">
        <Probe />
      </RightSidebarProvider>,
    )
    expect(screen.getByTestId('active').textContent).toBe('logs')
  })
})
