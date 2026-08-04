// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import {
  FoundationWeakLinksTabProvider,
  useFoundationWeakLinksTab,
} from './useFoundationWeakLinksTab'

import { RightSidebarProvider, useRightSidebar } from './use-right-sidebar'

// The provider consumes useRightSidebar internally (openTab must call BOTH
// onReveal and setActive('transcript')), so the wrapper nests it inside
// RightSidebarProvider starting on a non-transcript division.
function wrapper(onReveal?: () => void) {
  return ({ children }: { children: ReactNode }) => (
    <RightSidebarProvider initialActive="files">
      <FoundationWeakLinksTabProvider {...(onReveal ? { onReveal } : {})}>
        {children}
      </FoundationWeakLinksTabProvider>
    </RightSidebarProvider>
  )
}

// Hook both contexts at once so tests can assert division switching.
function useHarness() {
  return { weakLinks: useFoundationWeakLinksTab(), sidebar: useRightSidebar() }
}

describe('useFoundationWeakLinksTab', () => {
  it('starts empty and opens a singleton tab as active', () => {
    const { result } = renderHook(() => useFoundationWeakLinksTab(), { wrapper: wrapper() })
    expect(result.current.tab).toBeNull()
    expect(result.current.active).toBe(false)
    act(() => result.current.openTab('薄弱环节'))
    act(() => result.current.openTab('薄弱环节'))
    expect(result.current.tab).toEqual({ title: '薄弱环节' })
    expect(result.current.active).toBe(true)
  })

  it('openTab calls onReveal AND switches division to transcript, every time', () => {
    const onReveal = vi.fn()
    const { result } = renderHook(() => useHarness(), { wrapper: wrapper(onReveal) })
    expect(result.current.sidebar.active).toBe('files')
    act(() => result.current.weakLinks.openTab('薄弱环节'))
    expect(onReveal).toHaveBeenCalledTimes(1)
    expect(result.current.sidebar.active).toBe('transcript')
    act(() => result.current.sidebar.setActive('files'))
    act(() => result.current.weakLinks.openTab('薄弱环节'))
    expect(onReveal).toHaveBeenCalledTimes(2)
    expect(result.current.sidebar.active).toBe('transcript')
  })

  it('deactivate/closeTab neither reveal nor switch division', () => {
    const onReveal = vi.fn()
    const { result } = renderHook(() => useHarness(), { wrapper: wrapper(onReveal) })
    act(() => result.current.weakLinks.openTab('薄弱环节'))
    act(() => result.current.sidebar.setActive('files'))
    act(() => result.current.weakLinks.deactivate())
    act(() => result.current.weakLinks.closeTab())
    expect(onReveal).toHaveBeenCalledTimes(1)
    expect(result.current.sidebar.active).toBe('files')
  })

  it('openTab identity survives a REAL onReveal prop change and uses the latest callback', () => {
    let setCb!: (fn: () => void) => void
    function DynamicWrapper({ children }: { children: ReactNode }) {
      const [cb, set] = useState<() => void>(() => () => {})
      setCb = (fn) => set(() => fn)
      return (
        <RightSidebarProvider initialActive="files">
          <FoundationWeakLinksTabProvider onReveal={cb}>{children}</FoundationWeakLinksTabProvider>
        </RightSidebarProvider>
      )
    }
    const { result } = renderHook(() => useFoundationWeakLinksTab(), { wrapper: DynamicWrapper })
    const first = result.current.openTab
    const spy = vi.fn()
    act(() => setCb(spy))
    expect(result.current.openTab).toBe(first)
    act(() => result.current.openTab('薄弱环节'))
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('deactivate keeps the tab; closeTab removes it', () => {
    const { result } = renderHook(() => useFoundationWeakLinksTab(), { wrapper: wrapper() })
    act(() => result.current.openTab('薄弱环节'))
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
    const { result } = renderHook(() => useFoundationWeakLinksTab(), { wrapper: wrapper() })
    const el = document.createElement('div')
    act(() => result.current.registerHost(el))
    expect(result.current.hostElement).toBe(el)
    act(() => result.current.registerHost(null))
    expect(result.current.hostElement).toBeNull()
  })
})
