import { describe, expect, it, beforeEach, vi } from 'vitest'
import {
  registerWorkshopDirtyGuard,
  runWorkshopDirtyGuard,
  clearWorkshopDirtyGuardForTesting,
} from './workshop-dirty-registry.js'

beforeEach(() => {
  clearWorkshopDirtyGuardForTesting()
})

describe('workshop-dirty-registry', () => {
  it('returns true when no guard is registered (no Workshop mounted)', async () => {
    await expect(runWorkshopDirtyGuard()).resolves.toBe(true)
  })

  it('returns the guard result for a sync guard', async () => {
    registerWorkshopDirtyGuard(() => true)
    await expect(runWorkshopDirtyGuard()).resolves.toBe(true)

    clearWorkshopDirtyGuardForTesting()
    registerWorkshopDirtyGuard(() => false)
    await expect(runWorkshopDirtyGuard()).resolves.toBe(false)
  })

  it('awaits an async guard', async () => {
    registerWorkshopDirtyGuard(async () => {
      await new Promise((r) => setTimeout(r, 0))
      return false
    })
    await expect(runWorkshopDirtyGuard()).resolves.toBe(false)
  })

  it('register returns a deregister fn that clears the slot when called', async () => {
    const guard = vi.fn(() => false)
    const dispose = registerWorkshopDirtyGuard(guard)
    await runWorkshopDirtyGuard()
    expect(guard).toHaveBeenCalledTimes(1)

    dispose()
    await expect(runWorkshopDirtyGuard()).resolves.toBe(true)
    expect(guard).toHaveBeenCalledTimes(1)
  })

  it('registering a new guard replaces the old (last-writer-wins)', async () => {
    const first = vi.fn(() => false)
    const second = vi.fn(() => true)
    registerWorkshopDirtyGuard(first)
    registerWorkshopDirtyGuard(second)

    await expect(runWorkshopDirtyGuard()).resolves.toBe(true)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('a deregister fn from a superseded guard does not clear a newer guard', async () => {
    const first = vi.fn(() => false)
    const second = vi.fn(() => false)
    const disposeFirst = registerWorkshopDirtyGuard(first)
    registerWorkshopDirtyGuard(second)
    disposeFirst()

    await runWorkshopDirtyGuard()
    expect(second).toHaveBeenCalledTimes(1)
  })
})
