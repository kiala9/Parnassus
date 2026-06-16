// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, act, cleanup } from '@testing-library/react'
import { WorkshopProvider, useWorkshop } from './workshop-context.js'
import {
  runWorkshopDirtyGuard,
  clearWorkshopDirtyGuardForTesting,
} from './workshop-dirty-registry.js'

function DirtySeed({ nodeId }: { readonly nodeId: string }) {
  const { dispatch } = useWorkshop()
  return (
    <button
      type="button"
      data-testid="seed"
      onClick={() =>
        dispatch({
          type: 'SET_EDIT_BUFFER',
          nodeId,
          beats: [
            {
              id: `${nodeId}-b1`,
              kind: 'premise',
              text: 'edited',
              codexLinkIds: [],
              provenance: { source: 'human' },
            } as never,
          ],
        })
      }
    >
      seed
    </button>
  )
}

function StateProbe({ onState }: { readonly onState: (s: ReturnType<typeof useWorkshop>['state']) => void }) {
  const { state } = useWorkshop()
  onState(state)
  return null
}

beforeEach(() => {
  clearWorkshopDirtyGuardForTesting()
})

afterEach(() => {
  cleanup()
  clearWorkshopDirtyGuardForTesting()
})

describe('WorkshopProvider — book-switch dirty guard integration', () => {
  it('runWorkshopDirtyGuard returns true when no node is dirty', async () => {
    render(
      <WorkshopProvider>
        <DirtySeed nodeId="ch-1" />
      </WorkshopProvider>,
    )
    await expect(runWorkshopDirtyGuard()).resolves.toBe(true)
  })

  it('runWorkshopDirtyGuard returns false when user declines the discard prompt', async () => {
    const confirmLeave = vi.fn(() => false)
    const { getByTestId } = render(
      <WorkshopProvider confirmLeave={confirmLeave}>
        <DirtySeed nodeId="ch-1" />
      </WorkshopProvider>,
    )
    act(() => {
      getByTestId('seed').click()
    })
    await expect(runWorkshopDirtyGuard()).resolves.toBe(false)
    expect(confirmLeave).toHaveBeenCalledTimes(1)
  })

  it('runWorkshopDirtyGuard returns true and clears editBuffers when user accepts', async () => {
    let latest: ReturnType<typeof useWorkshop>['state'] | null = null
    const confirmLeave = vi.fn(() => true)
    const { getByTestId } = render(
      <WorkshopProvider confirmLeave={confirmLeave}>
        <DirtySeed nodeId="ch-1" />
        <StateProbe onState={(s) => { latest = s }} />
      </WorkshopProvider>,
    )
    act(() => {
      getByTestId('seed').click()
    })
    expect(latest!.dirtyNodeIds.size).toBe(1)
    expect(latest!.editBuffers.size).toBe(1)

    await act(async () => {
      await expect(runWorkshopDirtyGuard()).resolves.toBe(true)
    })

    expect(confirmLeave).toHaveBeenCalledTimes(1)
    expect(latest!.dirtyNodeIds.size).toBe(0)
    expect(latest!.editBuffers.size).toBe(0)
  })

  it('unmounting the provider deregisters the guard (returns true after)', async () => {
    const confirmLeave = vi.fn(() => false)
    const { unmount, getByTestId } = render(
      <WorkshopProvider confirmLeave={confirmLeave}>
        <DirtySeed nodeId="ch-1" />
      </WorkshopProvider>,
    )
    act(() => {
      getByTestId('seed').click()
    })
    await expect(runWorkshopDirtyGuard()).resolves.toBe(false)
    expect(confirmLeave).toHaveBeenCalledTimes(1)

    unmount()
    await expect(runWorkshopDirtyGuard()).resolves.toBe(true)
    expect(confirmLeave).toHaveBeenCalledTimes(1)
  })
})
