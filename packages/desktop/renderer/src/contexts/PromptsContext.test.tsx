// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import {
  PromptsContext,
  PromptsProvider,
  useEditorPresets,
  usePrompts,
  useRoleBindings,
  useRolePrompts,
} from './PromptsContext'

interface Handlers { onPromptsChanged?: () => void }

function installMockWindow(): { handlers: Handlers; listSpy: any } {
  const handlers: Handlers = {}
  const listSpy = vi.fn(async () => ({
    prompts: [
      { id: 'system-default', label: 'System Prompt', kind: 'bundled' as const, role: 'system' as const, filePath: 'bundled/system-default.md', body: 'sys' },
      { id: 'expand', label: 'Expand', kind: 'editor-preset' as const, desc: '扩写', group: '改长改短', filePath: 'editor-presets/expand.md', body: 'exp' },
      { id: 'custom-1', label: 'My Custom', kind: 'custom' as const, filePath: 'custom/custom-1.md', body: 'c' },
      { id: 'synopsis-1', label: 'Synopsis', kind: 'editor-preset' as const, surface: 'synopsis' as const, filePath: 'synopsis-presets/synopsis-1.md', body: 's' },
    ],
    roleBindings: { system: 'system-default', plan: 'plan-mode', sideChat: 'side-chat' },
  }))
  ;(globalThis as Record<string, unknown>).window = globalThis.window ?? {}
  ;(globalThis.window as { muses?: unknown }).muses = {
    prompts: {
      list: listSpy,
      get: vi.fn(),
      update: vi.fn(async () => ({})),
      addCustom: vi.fn(async () => ({})),
      deleteCustom: vi.fn(async () => undefined),
      reset: vi.fn(async () => ({})),
      setRoleBinding: vi.fn(async () => ({})),
      revealInFolder: vi.fn(async () => undefined),
    },
    events: {
      onPromptsChanged: (cb: () => void) => {
        handlers.onPromptsChanged = cb
        return () => { delete handlers.onPromptsChanged }
      },
    },
  }
  return { handlers, listSpy }
}

afterEach(() => {
  delete (globalThis.window as { muses?: unknown }).muses
})

const wrapper = ({ children }: { children: any }) => <PromptsProvider>{children}</PromptsProvider>

describe('PromptsProvider', () => {
  it('fetches prompts on mount', async () => {
    const { listSpy } = installMockWindow()
    const { result } = renderHook(() => usePrompts(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(listSpy).toHaveBeenCalled()
    expect(result.current.prompts).toHaveLength(4)
  })

  it('refreshes on event:prompts-changed', async () => {
    const { handlers, listSpy } = installMockWindow()
    const { result } = renderHook(() => usePrompts(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(listSpy).toHaveBeenCalledTimes(1)
    act(() => { handlers.onPromptsChanged?.() })
    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(2))
  })

  it('update calls IPC', async () => {
    installMockWindow()
    const { result } = renderHook(() => usePrompts(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => { await result.current.update('expand', 'new body') })
    expect((window as any).muses.prompts.update).toHaveBeenCalledWith('expand', 'new body', undefined)
  })
})

describe('useRolePrompts', () => {
  it('filters out editor-presets', async () => {
    installMockWindow()
    const { result } = renderHook(() => useRolePrompts(), { wrapper })
    await waitFor(() => expect(result.current.length).toBeGreaterThan(0))
    expect(result.current.every((p) => p.kind !== 'editor-preset')).toBe(true)
  })
})

describe('useEditorPresets', () => {
  it('returns Chapter builtins and legacy custom editor presets, excluding Synopsis', async () => {
    installMockWindow()
    const { result } = renderHook(() => useEditorPresets(), { wrapper })
    await waitFor(() => expect(result.current.length).toBeGreaterThan(0))
    expect(result.current.map((p) => p.id)).toEqual(['expand', 'custom-1'])
  })

  it('returns only Synopsis presets for the Synopsis surface', async () => {
    installMockWindow()
    const { result } = renderHook(() => useEditorPresets('synopsis'), { wrapper })
    await waitFor(() => expect(result.current.length).toBeGreaterThan(0))
    expect(result.current.map((p) => p.id)).toEqual(['synopsis-1'])
  })
})

describe('useRoleBindings', () => {
  it('returns the binding map', async () => {
    installMockWindow()
    const { result } = renderHook(() => useRoleBindings(), { wrapper })
    await waitFor(() => expect(result.current.system).toBe('system-default'))
  })
})
