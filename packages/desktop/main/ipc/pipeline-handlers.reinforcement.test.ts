import { describe, expect, it, vi } from 'vitest'
import { applyDelta } from '@muses/writing-core'
import { emptyRuntimeState } from '@muses/writing-contracts'
import { buildReinforcementDelta } from './pipeline-handlers'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  BrowserWindow: {
    getAllWindows: vi.fn((): unknown[] => []),
    getFocusedWindow: vi.fn((): unknown | null => null),
  },
}))

vi.mock('../book/book-manager', () => ({
  bookManager: {
    getCurrent: vi.fn(() => null),
    markRunInFlight: vi.fn(),
    isRunInFlight: vi.fn(() => false),
    // SP-K T3: terminal paths call releaseIfUnbound — no-op in this harness.
    releaseIfUnbound: vi.fn(),
    setRunBindingsProbe: vi.fn(),
  },
}))

vi.mock('../providers/provider-store', () => ({
  providerStore: {
    getActive: vi.fn(() => null),
    listWithKeys: vi.fn(() => []),
  },
}))

describe('PM-4 read-tool reinforcement', () => {
  it('flushes buffered read-tool usage into factUsageStats at approve', () => {
    const before = emptyRuntimeState()
    const delta = buildReinforcementDelta(before, [
      {
        factId: 'f1',
        signal: 'used_in_writer_output',
        purpose: 'context_compile',
        atChapter: 8,
      },
    ])
    const after = applyDelta(before, delta)
    expect(after.factUsageStats['f1']?.positive).toBeGreaterThan(0)
  })
})
