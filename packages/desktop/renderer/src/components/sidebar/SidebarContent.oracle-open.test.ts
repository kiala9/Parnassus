// @vitest-environment jsdom
/**
 * Sidebar Oracle openSession adapter — must not drop Promise (#102850 C).
 */
import { describe, expect, it, vi } from 'vitest'
import { adaptOpenSessionForOracle } from './SidebarContent'
import type { SessionRef } from '../../../../shared/session'

const ref: SessionRef = {
  id: 'sess-1',
  title: '市场神谕',
  bookId: null,
  scope: 'scratch',
  pinned: false,
  updatedAt: new Date().toISOString(),
  messageCount: 0,
}

describe('adaptOpenSessionForOracle (#102850 C)', () => {
  it('returns and awaits deferred parent openSession result', async () => {
    let resolveOpen!: (v: boolean) => void
    const onOpenSession = vi.fn(
      () =>
        new Promise<boolean>((r) => {
          resolveOpen = r
        }),
    )
    const adapted = adaptOpenSessionForOracle(onOpenSession)
    const pending = Promise.resolve(adapted(ref))
    expect(onOpenSession).toHaveBeenCalledWith(ref)
    // Adapter must yield a thenable — not void/dropped Promise.
    expect(typeof pending.then).toBe('function')
    expect(await Promise.race([
      Promise.resolve('not-settled-yet'),
      pending.then(() => 'settled'),
    ])).toBe('not-settled-yet')
    resolveOpen(true)
    await expect(pending).resolves.toBe(true)
  })

  it('propagates false (fail-closed signal) from parent', async () => {
    const onOpenSession = vi.fn(async () => false)
    const adapted = adaptOpenSessionForOracle(onOpenSession)
    await expect(adapted(ref)).resolves.toBe(false)
  })

  it('propagates parent rejection', async () => {
    const onOpenSession = vi.fn(async () => {
      throw new Error('dirty guard')
    })
    const adapted = adaptOpenSessionForOracle(onOpenSession)
    await expect(adapted(ref)).rejects.toThrow(/dirty guard/)
  })

  it('SidebarContent source wires adaptOpenSessionForOracle (not raw void drop)', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const src = readFileSync(join(__dirname, 'SidebarContent.tsx'), 'utf-8')
    expect(src).toMatch(/openSession:\s*adaptOpenSessionForOracle\(onOpenSession\)/)
    // Guard against regression to fire-and-forget void wrapper.
    expect(src).not.toMatch(/openSession:\s*\([^)]*\)\s*=>\s*\{\s*onOpenSession\(ref\)\s*\}/)
  })

  it('Sidebar market oracle uses the localized slash command without pre-ensure (#102986)', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const src = readFileSync(join(__dirname, 'SidebarContent.tsx'), 'utf-8')
    expect(src).toMatch(/runOracleFromSlash\(\s*['"]\/扫榜['"]\s*,\s*api\s*,\s*activeTabId\s*\)/)
    // Must not pre-call ensure before parse (would close book, lose active-book pin).
    expect(src).not.toMatch(/ensureOracleSessionId\s*\(/)
  })
})
