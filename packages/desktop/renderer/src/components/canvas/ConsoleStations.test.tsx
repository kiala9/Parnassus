// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { ConsoleStations } from './ConsoleStations'
import { buildStations } from './build-stations'

afterEach(cleanup)

describe('ConsoleStations', () => {
  it('renders 7 role-labeled rows with the current one stamped 放映中', () => {
    render(
      <ConsoleStations
        stations={buildStations({ phase: 'writing' })}
        currentPhase="writing"
        active
        liveMs={19200}
      />,
    )
    expect(screen.getByText('WRITER')).toBeInTheDocument()
    expect(screen.getByText('放映中')).toBeInTheDocument()
    expect(screen.getByText('19.2s')).toBeInTheDocument()
    expect(screen.getByText('PLANNER')).toBeInTheDocument()
  })

  it('shows a 后处理 divider', () => {
    render(
      <ConsoleStations
        stations={buildStations({ phase: 'writing' })}
        currentPhase="writing"
        active
        liveMs={0}
      />,
    )
    expect(screen.getByText('后处理 · 存根')).toBeInTheDocument()
  })
})
