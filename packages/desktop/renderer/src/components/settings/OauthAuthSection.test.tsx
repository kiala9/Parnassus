// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { OauthAuthSection } from './OauthAuthSection'
import type { OauthAccountSummary, ProviderProfile } from '../../../../shared/ipc-contract'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function profile(partial: Partial<ProviderProfile> & Pick<ProviderProfile, 'id'>): ProviderProfile {
  return {
    label: partial.id,
    kind: 'preset',
    baseURL: 'https://example.test',
    apiKeySource: 'manual',
    apiKey: 'sk-test',
    models: [
      { slug: 'gemini-flash', name: 'Gemini Flash', enabled: true, capabilities: [] },
      { slug: 'claude-sonnet', name: 'Claude Sonnet', enabled: true, capabilities: [] },
    ],
    temperature: 0.7,
    isEnabled: true,
    useOauth: false,
    ...partial,
  }
}

function account(partial: Partial<OauthAccountSummary> & Pick<OauthAccountSummary, 'ref'>): OauthAccountSummary {
  return {
    label: partial.label ?? partial.ref,
    providerId: partial.providerId ?? 'ag',
    status: partial.status ?? 'valid',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  }
}

function stubOauth(api: Record<string, unknown>) {
  vi.stubGlobal('muses', {
    oauth: api,
    events: {
      onOauthProgress: () => () => undefined,
    },
  })
}

describe('OauthAuthSection multi-account + Antigravity', () => {
  it('Antigravity shows ToS warning and never offers 切回 API Key', async () => {
    stubOauth({
      listAccounts: vi.fn(async () => ({
        accounts: [account({ ref: 'r1', label: 'AG', providerId: 'ag' })],
      })),
      start: vi.fn(),
      selectAccount: vi.fn(),
      renameAccount: vi.fn(),
      deleteAccount: vi.fn(),
    })
    render(
      <OauthAuthSection
        profile={profile({
          id: 'ag',
          authMode: 'oauth',
          useOauth: true,
          activeOauthAccountRef: 'r1',
          oauthTokenRef: 'r1',
        })}
        oauthProviderKey="google-antigravity"
        onUseOauthChange={vi.fn()}
      />,
    )
    expect(await screen.findByTestId('antigravity-warning')).toBeInTheDocument()
    expect(screen.getByText(/OAuth 已启用/)).toBeInTheDocument()
    expect(screen.queryByText(/切回 API Key/)).toBeNull()
    expect(screen.getByText(/google-gemini-cli|Vertex/)).toBeInTheDocument()
  })

  it('invalid active account asks for reauth, not OAuth 已启用', async () => {
    stubOauth({
      listAccounts: vi.fn(async () => ({
        accounts: [account({ ref: 'bad', label: 'Broken', status: 'invalid', providerId: 'openai' })],
      })),
    })
    render(
      <OauthAuthSection
        profile={profile({
          id: 'openai',
          authMode: 'oauth',
          useOauth: true,
          activeOauthAccountRef: 'bad',
          oauthTokenRef: 'bad',
        })}
        oauthProviderKey="openai-codex"
        onUseOauthChange={vi.fn()}
      />,
    )
    expect(await screen.findByText('无效')).toBeInTheDocument()
    expect(screen.getByText(/重新授权 OAuth/)).toBeInTheDocument()
    expect(screen.queryByText(/OAuth 已启用/)).toBeNull()
  })

  it('list / rename / select / delete-active matrix', async () => {
    const accounts = [
      account({ ref: 'a', label: 'A', providerId: 'openai' }),
      account({ ref: 'b', label: 'B', providerId: 'openai' }),
    ]
    const listAccounts = vi.fn(async () => ({ accounts: [...accounts] }))
    const renameAccount = vi.fn(async () => {
      accounts[0] = { ...accounts[0]!, label: 'Renamed' }
      return { account: accounts[0]! }
    })
    const selectAccount = vi.fn(async () => ({ ok: true as const }))
    const deleteAccount = vi.fn(async () => {
      accounts.splice(0, 1)
      return { ok: true as const, disconnected: true }
    })
    stubOauth({ listAccounts, renameAccount, selectAccount, deleteAccount, start: vi.fn() })

    const { rerender } = render(
      <OauthAuthSection
        profile={profile({
          id: 'openai',
          authMode: 'oauth',
          useOauth: true,
          activeOauthAccountRef: 'a',
          oauthTokenRef: 'a',
        })}
        oauthProviderKey="openai-codex"
        onUseOauthChange={vi.fn()}
      />,
    )
    expect(await screen.findByText('A')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('重命名 A'), { target: { value: 'Renamed' } })
    fireEvent.click(screen.getAllByText('保存名')[0]!)
    expect(renameAccount).toHaveBeenCalledWith('a', 'Renamed')

    fireEvent.click(screen.getAllByText('选用').find((el) => !(el as HTMLButtonElement).disabled)!)
    expect(selectAccount).toHaveBeenCalledWith('openai', 'b')

    fireEvent.click(screen.getAllByText('删除')[0]!)
    expect(deleteAccount).toHaveBeenCalledWith('openai', 'a')

    rerender(
      <OauthAuthSection
        profile={profile({
          id: 'openai',
          authMode: 'oauth',
          useOauth: true,
          isEnabled: false,
          apiKey: 'sk-still',
        })}
        oauthProviderKey="openai-codex"
        onUseOauthChange={vi.fn()}
      />,
    )
    expect(await screen.findByText(/已断开身份验证/)).toBeInTheDocument()
  })

  it('device-code progress shows userCode + URI', async () => {
    let progressCb: ((p: unknown) => void) | null = null
    stubOauth({
      listAccounts: vi.fn(async () => ({ accounts: [] })),
      start: vi.fn(async () => {
        progressCb?.({
          providerId: 'xai',
          phase: 'device-code',
          message: '打开验证页',
          userCode: 'ABCD-1234',
          verificationUri: 'https://x.ai/device',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          kind: 'awaiting-code',
        })
        return { ok: true }
      }),
      cancel: vi.fn(),
    })
    vi.stubGlobal('muses', {
      oauth: {
        listAccounts: vi.fn(async () => ({ accounts: [] })),
        start: async () => {
          progressCb?.({
            providerId: 'xai',
            phase: 'device-code',
            message: '打开验证页',
            userCode: 'ABCD-1234',
            verificationUri: 'https://x.ai/device',
            kind: 'awaiting-code',
          })
          return { ok: true }
        },
        cancel: vi.fn(),
      },
      events: {
        onOauthProgress: (cb: (p: unknown) => void) => {
          progressCb = cb
          return () => undefined
        },
      },
    })
    render(
      <OauthAuthSection
        profile={profile({ id: 'xai' })}
        oauthProviderKey="xai"
        onUseOauthChange={vi.fn()}
      />,
    )
    fireEvent.click(await screen.findByText(/通过 OAuth 登录/))
    expect(await screen.findByTestId('oauth-device-code')).toHaveTextContent('ABCD-1234')
    expect(screen.getByText('https://x.ai/device')).toBeInTheDocument()
  })
})

describe('OauthAuthSection provider-aware copy', () => {
  it('anthropic preset shows Claude Pro/Max copy, not ChatGPT', () => {
    stubOauth({ listAccounts: vi.fn(async () => ({ accounts: [] })) })
    render(
      <OauthAuthSection
        profile={profile({ id: 'anthropic' })}
        oauthProviderKey="anthropic"
        onUseOauthChange={vi.fn()}
      />,
    )
    expect(screen.getByText(/Claude Pro/)).toBeInTheDocument()
    expect(screen.queryByText(/ChatGPT/)).toBeNull()
  })

  it('openai-codex preset keeps the ChatGPT/Codex copy', () => {
    stubOauth({ listAccounts: vi.fn(async () => ({ accounts: [] })) })
    render(
      <OauthAuthSection
        profile={profile({ id: 'openai' })}
        oauthProviderKey="openai-codex"
        onUseOauthChange={vi.fn()}
      />,
    )
    expect(screen.getByText(/ChatGPT Plus/)).toBeInTheDocument()
  })
})
