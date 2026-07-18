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

  // Ship4 B4 (E22): transport dialect selector
  it('custom profile renders 接口方言 radios defaulting to OpenAI Chat, save carries the pick', async () => {
    const onSave = vi.fn(() => Promise.resolve())
    render(
      <ProviderConnectionForm
        profile={baseProfile()}
        isCustom
        onSave={onSave}
        onTestDraft={vi.fn(() => Promise.resolve({ ok: true, latencyMs: 1 }))}
      />
    )
    expect(screen.getByText('接口方言')).toBeDefined()
    const chat = screen.getByRole('radio', { name: 'OpenAI Chat' }) as HTMLInputElement
    expect(chat.checked).toBe(true)
    await act(async () => {
      await userEvent.click(screen.getByRole('radio', { name: 'Anthropic' }))
      await userEvent.click(screen.getByText('保存设置'))
    })
    expect(onSave).toHaveBeenCalled()
    const saved = (onSave.mock.calls[0] as unknown as [Partial<ProviderProfile>])[0]
    expect(saved.transport).toBe('anthropic')
  })

  it('preset profile renders no transport selector (dead-control)', () => {
    render(
      <ProviderConnectionForm
        profile={baseProfile({ kind: 'preset', presetId: 'openai' })}
        isCustom={false}
        onSave={vi.fn()}
        onTestDraft={vi.fn(() => Promise.resolve({ ok: true, latencyMs: 1 }))}
      />
    )
    expect(screen.queryByText('接口方言')).toBeNull()
  })

  it('same-id OAuth login syncs auth into draft for Test/Save without clobbering dirty apiKey', async () => {
    const onTestDraft = vi.fn(() => Promise.resolve({ ok: true, latencyMs: 1 }))
    const onSave = vi.fn(() => Promise.resolve())
    const profile = baseProfile({
      kind: 'preset',
      presetId: 'openai',
      authMode: 'api_key',
      useOauth: false,
      apiKey: 'sk-dirty-local',
      isEnabled: true,
    })
    const { rerender } = render(
      <ProviderConnectionForm
        profile={profile}
        isCustom={false}
        oauthProviderKey="openai-codex"
        onSave={onSave}
        onTestDraft={onTestDraft}
      />,
    )

    // Dirty a non-auth field while still on API-key auth
    const keyInput = screen.getByPlaceholderText(/sk-/)
    await act(async () => {
      await userEvent.clear(keyInput)
      await userEvent.type(keyInput, 'sk-user-edited')
    })

    const afterLogin = {
      ...profile,
      authMode: 'oauth' as const,
      useOauth: true,
      activeOauthAccountRef: 'ref-new',
      oauthTokenRef: 'ref-new',
      isEnabled: true,
      apiKey: '***', // parent redacted; draft must keep user edit
    }
    rerender(
      <ProviderConnectionForm
        profile={afterLogin}
        isCustom={false}
        oauthProviderKey="openai-codex"
        onSave={onSave}
        onTestDraft={onTestDraft}
      />,
    )

    await act(async () => {
      await userEvent.click(screen.getByText('测试连接'))
    })
    const tested = (onTestDraft.mock.calls[0] as unknown as [ProviderProfile])[0]
    expect(tested.authMode).toBe('oauth')
    expect(tested.useOauth).toBe(true)
    expect(tested.activeOauthAccountRef).toBe('ref-new')
    expect(tested.oauthTokenRef).toBe('ref-new')
    expect(tested.isEnabled).toBe(true)
    expect(tested.apiKey).toBe('sk-user-edited')

    await act(async () => {
      await userEvent.click(screen.getByText('保存设置'))
    })
    const saved = (onSave.mock.calls[0] as unknown as [Partial<ProviderProfile>])[0]
    expect(saved.authMode).toBe('oauth')
    expect(saved.activeOauthAccountRef).toBe('ref-new')
    expect(saved.isEnabled).toBe(true)
  })

  it('same-id account A→B select retains B on unrelated Save', async () => {
    const onSave = vi.fn(() => Promise.resolve())
    const profile = baseProfile({
      kind: 'preset',
      presetId: 'openai',
      authMode: 'oauth',
      useOauth: true,
      activeOauthAccountRef: 'ref-a',
      oauthTokenRef: 'ref-a',
      isEnabled: true,
      label: 'OpenAI',
    })
    const { rerender } = render(
      <ProviderConnectionForm
        profile={profile}
        isCustom={false}
        oauthProviderKey="openai-codex"
        onSave={onSave}
        onTestDraft={vi.fn(() => Promise.resolve({ ok: true, latencyMs: 1 }))}
      />,
    )

    rerender(
      <ProviderConnectionForm
        profile={{
          ...profile,
          activeOauthAccountRef: 'ref-b',
          oauthTokenRef: 'ref-b',
        }}
        isCustom={false}
        oauthProviderKey="openai-codex"
        onSave={onSave}
        onTestDraft={vi.fn(() => Promise.resolve({ ok: true, latencyMs: 1 }))}
      />,
    )

    // Unrelated dirty edit
    await act(async () => {
      await userEvent.click(screen.getByText('高级设置'))
    })
    const baseUrl = screen.getByDisplayValue('http://localhost')
    await act(async () => {
      await userEvent.clear(baseUrl)
      await userEvent.type(baseUrl, 'http://edited.example')
      await userEvent.click(screen.getByText('保存设置'))
    })
    const saved = (onSave.mock.calls[0] as unknown as [Partial<ProviderProfile>])[0]
    expect(saved.activeOauthAccountRef).toBe('ref-b')
    expect(saved.oauthTokenRef).toBe('ref-b')
    expect(saved.authMode).toBe('oauth')
    expect(saved.baseURL).toBe('http://edited.example')
  })

  it('same-id active deletion retains oauth mode, absent refs, isEnabled:false on Save', async () => {
    const onSave = vi.fn(() => Promise.resolve())
    const profile = baseProfile({
      kind: 'preset',
      presetId: 'openai',
      authMode: 'oauth',
      useOauth: true,
      activeOauthAccountRef: 'ref-active',
      oauthTokenRef: 'ref-active',
      isEnabled: true,
      apiKey: 'sk-retained',
    })
    const { rerender } = render(
      <ProviderConnectionForm
        profile={profile}
        isCustom={false}
        oauthProviderKey="openai-codex"
        onSave={onSave}
        onTestDraft={vi.fn(() => Promise.resolve({ ok: true, latencyMs: 1 }))}
      />,
    )

    const afterDelete: ProviderProfile = {
      ...profile,
      authMode: 'oauth',
      useOauth: true,
      isEnabled: false,
    }
    delete (afterDelete as { activeOauthAccountRef?: string }).activeOauthAccountRef
    delete (afterDelete as { oauthTokenRef?: string }).oauthTokenRef

    rerender(
      <ProviderConnectionForm
        profile={afterDelete}
        isCustom={false}
        oauthProviderKey="openai-codex"
        onSave={onSave}
        onTestDraft={vi.fn(() => Promise.resolve({ ok: true, latencyMs: 1 }))}
      />,
    )

    await act(async () => {
      await userEvent.click(screen.getByText('高级设置'))
    })
    const temp = screen.getByRole('slider')
    await act(async () => {
      await userEvent.click(temp) // unrelated interaction
      await userEvent.click(screen.getByText('保存设置'))
    })
    const saved = (onSave.mock.calls[0] as unknown as [Partial<ProviderProfile>])[0]
    expect(saved.authMode).toBe('oauth')
    expect(saved.useOauth).toBe(true)
    expect(saved.isEnabled).toBe(false)
    expect(saved.activeOauthAccountRef).toBeUndefined()
    expect(saved.oauthTokenRef).toBeUndefined()
  })
})
