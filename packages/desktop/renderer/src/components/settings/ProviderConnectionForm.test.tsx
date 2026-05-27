// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, act, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ProviderConnectionForm } from './ProviderConnectionForm'
import type { ProviderProfile } from '../../../../shared/ipc-contract'

function baseProfile(overrides?: Partial<ProviderProfile>): ProviderProfile {
  return {
    id: 'p1',
    label: 'Test',
    kind: 'custom',
    baseURL: 'http://localhost',
    apiKeySource: 'manual',
    apiKey: 'k',
    models: [],
    temperature: 0.7,
    isEnabled: true,
    ...overrides,
  } as ProviderProfile
}

describe('ProviderConnectionForm', () => {
  afterEach(cleanup)
  it('syncs profile.models into draft when parent updates them (Bug 1)', async () => {
    const onTestDraft = vi.fn(() => Promise.resolve({ ok: true, latencyMs: 42 }))
    const profile = baseProfile({ models: [{ slug: 'a', name: 'A', enabled: true }] })

    const { rerender } = render(
      <ProviderConnectionForm
        profile={profile}
        isCustom
        onSave={vi.fn()}
        onTestDraft={onTestDraft}
      />
    )

    // Simulate parent adding a new model (as would happen after addModel IPC)
    const updated = { ...profile, models: [
      { slug: 'a', name: 'A', enabled: false },
      { slug: 'b', name: 'B', enabled: true },
    ] }
    rerender(
      <ProviderConnectionForm
        profile={updated}
        isCustom
        onSave={vi.fn()}
        onTestDraft={onTestDraft}
      />
    )

    await act(async () => {
      await userEvent.click(screen.getByText('测试连接'))
    })

    expect(onTestDraft).toHaveBeenCalled()
    const passedDraft = (onTestDraft.mock.calls[0] as unknown as [ProviderProfile])[0]
    expect(passedDraft.models).toHaveLength(2)
    expect(passedDraft.models.find((m) => m.slug === 'b')).toBeDefined()
  })

  it('resets draft fully when profile.id changes (switch provider)', async () => {
    const onTestDraft = vi.fn(() => Promise.resolve({ ok: true, latencyMs: 1 }))
    const p1 = baseProfile({ id: 'p1', label: 'Provider 1', models: [{ slug: 'x', name: 'X', enabled: true }] })

    const { rerender } = render(
      <ProviderConnectionForm profile={p1} isCustom onSave={vi.fn()} onTestDraft={onTestDraft} />
    )

    const p2 = baseProfile({ id: 'p2', label: 'Provider 2', models: [{ slug: 'y', name: 'Y', enabled: true }] })
    rerender(
      <ProviderConnectionForm profile={p2} isCustom onSave={vi.fn()} onTestDraft={onTestDraft} />
    )

    await act(async () => {
      await userEvent.click(screen.getByText('测试连接'))
    })

    const passedDraft = (onTestDraft.mock.calls[0] as unknown as [ProviderProfile])[0]
    expect(passedDraft.id).toBe('p2')
    expect(passedDraft.models[0]?.slug).toBe('y')
  })
})
