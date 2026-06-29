// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { RunGateProvider, useRunGate } from './run-gate'

afterEach(() => cleanup())

const VALUE = { state: { runId: 'r1', status: 'awaiting-revise-decision' }, rewrittenConflicts: new Set(),
  begin: () => {}, resolveRevise: () => {}, abort: () => {}, takeover: () => {}, reset: () => {},
  resolveStoryConflict: () => {}, dismissStoryConflict: () => {}, revokeStoryConflict: () => {} } as any

function Probe() { return <span data-testid="rid">{useRunGate().state.runId}</span> }

describe('RunGateProvider', () => {
  it('exposes the single useBeginChapter value to consumers', () => {
    render(<RunGateProvider value={VALUE}><Probe /></RunGateProvider>)
    expect(screen.getByTestId('rid')).toHaveTextContent('r1')
  })
  it('throws if useRunGate is used outside the provider', () => {
    function Bad() { useRunGate(); return null }
    expect(() => render(<Bad />)).toThrow()
  })
})
