// @vitest-environment jsdom
// renderer/src/contexts/run-gate.single-call.test.tsx
import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { RunGateProvider, useRunGate } from './run-gate'

afterEach(() => cleanup())

function ConsumerProbe() {
  const { state } = useRunGate()
  return <span data-testid="run-id">{state.runId}</span>
}

describe('RunGateProvider integration', () => {
  it('correctly propagates useBeginChapter value to sub-components', () => {
    const mockValue = {
      state: { runId: 'run-gate-integration-test-id', status: 'running' },
      rewrittenConflicts: new Set(),
      begin: () => {},
      resolveRevise: () => {},
      abort: () => {},
      takeover: () => {},
      reset: () => {},
      resolveStoryConflict: () => {},
      dismissStoryConflict: () => {},
      revokeStoryConflict: () => {},
    } as any

    render(
      <RunGateProvider value={mockValue}>
        <ConsumerProbe />
      </RunGateProvider>
    )

    expect(screen.getByTestId('run-id')).toHaveTextContent('run-gate-integration-test-id')
  })
})
