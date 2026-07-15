// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import {
  WorkshopAuditTabProvider,
  useWorkshopAuditTab,
} from './useWorkshopAuditTab'

import { RightSidebarProvider, useRightSidebar } from './use-right-sidebar'

// The provider consumes useRightSidebar internally (spec §7.2: openTab must
// call BOTH onReveal and setActive('transcript')), so the wrapper nests it
// inside RightSidebarProvider starting on a non-transcript division.
function wrapper(onReveal?: () => void) {
  return ({ children }: { children: ReactNode }) => (
    <RightSidebarProvider initialActive="files">
      <WorkshopAuditTabProvider {...(onReveal ? { onReveal } : {})}>
        {children}
      </WorkshopAuditTabProvider>
    </RightSidebarProvider>
  )
}

// Hook both contexts at once so tests can assert division switching.
function useHarness() {
  return { audit: useWorkshopAuditTab(), sidebar: useRightSidebar() }
}

describe('useWorkshopAuditTab', () => {
  it('starts empty and opens a singleton tab as active', () => {
    const { result } = renderHook(() => useWorkshopAuditTab(), { wrapper: wrapper() })
    expect(result.current.tab).toBeNull()
    expect(result.current.active).toBe(false)
    act(() => result.current.openTab('架构评审'))
    act(() => result.current.openTab('架构评审'))
    expect(result.current.tab).toEqual({ title: '架构评审' })
    expect(result.current.active).toBe(true)
  })

  it('openTab calls onReveal AND switches division to transcript, every time', () => {
    const onReveal = vi.fn()
    const { result } = renderHook(() => useHarness(), { wrapper: wrapper(onReveal) })
    expect(result.current.sidebar.active).toBe('files')
    act(() => result.current.audit.openTab('架构评审'))
    expect(onReveal).toHaveBeenCalledTimes(1)
    expect(result.current.sidebar.active).toBe('transcript')
    act(() => result.current.sidebar.setActive('files'))
    act(() => result.current.audit.openTab('架构评审'))
    expect(onReveal).toHaveBeenCalledTimes(2)
    expect(result.current.sidebar.active).toBe('transcript')
  })

  it('deactivate/closeTab neither reveal nor switch division', () => {
    const onReveal = vi.fn()
    const { result } = renderHook(() => useHarness(), { wrapper: wrapper(onReveal) })
    act(() => result.current.audit.openTab('架构评审'))
    act(() => result.current.sidebar.setActive('files'))
    act(() => result.current.audit.deactivate())
    act(() => result.current.audit.closeTab())
    expect(onReveal).toHaveBeenCalledTimes(1)
    expect(result.current.sidebar.active).toBe('files')
  })

  it('openTab identity survives a REAL onReveal prop change and uses the latest callback', () => {
    // Dynamic wrapper: the provider instance survives while its onReveal prop
    // actually changes (a bare rerender() would be false-green — the wrapper
    // would just re-pass the same captured callback).
    let setCb!: (fn: () => void) => void
    function DynamicWrapper({ children }: { children: ReactNode }) {
      const [cb, set] = useState<() => void>(() => () => {})
      setCb = (fn) => set(() => fn)
      return (
        <RightSidebarProvider initialActive="files">
          <WorkshopAuditTabProvider onReveal={cb}>{children}</WorkshopAuditTabProvider>
        </RightSidebarProvider>
      )
    }
    const { result } = renderHook(() => useWorkshopAuditTab(), { wrapper: DynamicWrapper })
    const first = result.current.openTab
    const spy = vi.fn()
    act(() => setCb(spy))            // prop change, provider survives
    expect(result.current.openTab).toBe(first)   // identity stable
    act(() => result.current.openTab('架构评审'))
    expect(spy).toHaveBeenCalledTimes(1)          // AND the latest callback fires
  })

  it('deactivate keeps the tab; closeTab removes it', () => {
    const { result } = renderHook(() => useWorkshopAuditTab(), { wrapper: wrapper() })
    act(() => result.current.openTab('架构评审'))
    act(() => result.current.deactivate())
    expect(result.current.tab).not.toBeNull()
    expect(result.current.active).toBe(false)
    act(() => result.current.activate())
    expect(result.current.active).toBe(true)
    act(() => result.current.closeTab())
    expect(result.current.tab).toBeNull()
    expect(result.current.active).toBe(false)
  })

  it('registerHost round-trips including null', () => {
    const { result } = renderHook(() => useWorkshopAuditTab(), { wrapper: wrapper() })
    const el = document.createElement('div')
    act(() => result.current.registerHost(el))
    expect(result.current.hostElement).toBe(el)
    act(() => result.current.registerHost(null))
    expect(result.current.hostElement).toBeNull()
  })
})
