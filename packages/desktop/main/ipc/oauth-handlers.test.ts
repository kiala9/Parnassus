import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OauthAccountSummary } from '../../shared/ipc-contract'

const ipcHandlers = new Map<string, (...args: unknown[]) => unknown>()

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      ipcHandlers.set(channel, fn)
    },
  },
  app: { getPath: () => '/tmp/parnassus-oauth-handlers-test' },
  shell: { openExternal: vi.fn(async () => undefined) },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s, 'utf-8'),
    decryptString: (b: Buffer) => b.toString('utf-8'),
  },
}))

vi.mock('../oauth/oauth-flow', () => ({
  OauthFlow: class {
    startLogin = vi.fn()
    status = vi.fn()
    cancel = vi.fn()
    submitCode = vi.fn()
  },
}))

vi.mock('../oauth/oauth-providers', () => ({
  OAUTH_PROVIDERS: {},
  getOAuthProvider: () => undefined,
}))

import { wireOauthHandlers } from './oauth-handlers'

function summary(partial: Partial<OauthAccountSummary> & Pick<OauthAccountSummary, 'ref'>): OauthAccountSummary {
  return {
    label: partial.label ?? partial.ref,
    providerId: partial.providerId ?? 'openai',
    status: partial.status ?? 'valid',
    createdAt: partial.createdAt ?? '2026-01-01T00:00:00.000Z',
    updatedAt: partial.updatedAt ?? '2026-01-01T00:00:00.000Z',
    ...partial,
  }
}

describe('oauth-handlers account IPC (P9 2A)', () => {
  beforeEach(() => {
    ipcHandlers.clear()
  })

  it('list / select / delete-active disconnects without auto-select', async () => {
    const accounts = [
      summary({ ref: 'ref-a', label: 'A', providerId: 'openai' }),
      summary({ ref: 'ref-b', label: 'B', providerId: 'openai' }),
    ]
    const store = {
      listAccounts: vi.fn((providerId?: string) =>
        accounts.filter((a) => !providerId || a.providerId === providerId),
      ),
      rename: vi.fn(),
      delete: vi.fn((ref: string) => {
        const idx = accounts.findIndex((a) => a.ref === ref)
        if (idx >= 0) accounts.splice(idx, 1)
      }),
      get: vi.fn((ref: string) => (ref === 'ref-a' || ref === 'ref-b' ? { access: 'x' } : undefined)),
      save: vi.fn(),
      update: vi.fn(),
      isEncrypted: () => false,
      filePath: () => '/tmp/oauth.json',
    }
    const onSelectAccount = vi.fn()
    const onDisconnectOauth = vi.fn()
    let activeRef: string | undefined = 'ref-a'

    wireOauthHandlers({
      store: store as never,
      onLoginSuccess: vi.fn(),
      onSelectAccount: (input) => {
        activeRef = input.oauthTokenRef
        onSelectAccount(input)
      },
      onDisconnectOauth: (input) => {
        activeRef = undefined
        onDisconnectOauth(input)
      },
      getActiveOauthAccountRef: () => activeRef,
      resolveOauthProviderKey: () => 'openai-codex',
      broadcast: vi.fn(),
    })

    const list = ipcHandlers.get('oauth:list-accounts')!
    const select = ipcHandlers.get('oauth:select-account')!
    const del = ipcHandlers.get('oauth:delete-account')!

    await expect(list({}, { providerId: 'openai' })).resolves.toEqual({ accounts })

    await expect(select({}, { providerId: 'openai', ref: 'ref-b' })).resolves.toEqual({ ok: true })
    expect(onSelectAccount).toHaveBeenCalledWith({ providerId: 'openai', oauthTokenRef: 'ref-b' })
    expect(activeRef).toBe('ref-b')

    await expect(del({}, { providerId: 'openai', ref: 'ref-b' })).resolves.toEqual({
      ok: true,
      disconnected: true,
    })
    expect(store.delete).toHaveBeenCalledWith('ref-b')
    expect(onDisconnectOauth).toHaveBeenCalledWith({ providerId: 'openai' })
    expect(onSelectAccount).toHaveBeenCalledTimes(1)
    expect(activeRef).toBeUndefined()
    expect(accounts.map((a) => a.ref)).toEqual(['ref-a'])
  })

  it('delete non-active account does not disconnect', async () => {
    const accounts = [
      summary({ ref: 'ref-a', providerId: 'openai' }),
      summary({ ref: 'ref-b', providerId: 'openai' }),
    ]
    const onDisconnectOauth = vi.fn()
    wireOauthHandlers({
      store: {
        listAccounts: vi.fn(() => accounts),
        delete: vi.fn((ref: string) => {
          const idx = accounts.findIndex((a) => a.ref === ref)
          if (idx >= 0) accounts.splice(idx, 1)
        }),
      } as never,
      onLoginSuccess: vi.fn(),
      onSelectAccount: vi.fn(),
      onDisconnectOauth,
      getActiveOauthAccountRef: () => 'ref-a',
      resolveOauthProviderKey: () => 'openai-codex',
      broadcast: vi.fn(),
    })

    const del = ipcHandlers.get('oauth:delete-account')!
    await expect(del({}, { providerId: 'openai', ref: 'ref-b' })).resolves.toEqual({
      ok: true,
      disconnected: false,
    })
    expect(onDisconnectOauth).not.toHaveBeenCalled()
  })

  it('rename returns updated summary', async () => {
    const renamed = summary({ ref: 'ref-a', label: 'New', providerId: 'openai' })
    wireOauthHandlers({
      store: {
        listAccounts: vi.fn(() => [renamed]),
        rename: vi.fn(() => renamed),
      } as never,
      onLoginSuccess: vi.fn(),
      onSelectAccount: vi.fn(),
      onDisconnectOauth: vi.fn(),
      getActiveOauthAccountRef: () => undefined,
      resolveOauthProviderKey: () => 'openai-codex',
      broadcast: vi.fn(),
    })
    const rename = ipcHandlers.get('oauth:rename-account')!
    await expect(rename({}, { ref: 'ref-a', label: 'New' })).resolves.toEqual({ account: renamed })
  })

  it('select invalid account fails; provider-mismatch when ref owned elsewhere', async () => {
    const accounts = [
      summary({ ref: 'ref-a', providerId: 'openai', status: 'invalid' }),
      summary({ ref: 'ref-b', providerId: 'anthropic' }),
    ]
    const onSelectAccount = vi.fn()
    wireOauthHandlers({
      store: {
        listAccounts: vi.fn((providerId?: string) =>
          providerId ? accounts.filter((a) => a.providerId === providerId) : accounts,
        ),
      } as never,
      onLoginSuccess: vi.fn(),
      onSelectAccount,
      onDisconnectOauth: vi.fn(),
      getActiveOauthAccountRef: () => undefined,
      resolveOauthProviderKey: () => 'openai-codex',
      broadcast: vi.fn(),
    })
    const select = ipcHandlers.get('oauth:select-account')!
    await expect(select({}, { providerId: 'openai', ref: 'ref-a' })).resolves.toMatchObject({
      ok: false,
      error: 'invalid',
    })
    await expect(select({}, { providerId: 'openai', ref: 'ref-b' })).resolves.toMatchObject({
      ok: false,
      error: 'provider-mismatch',
    })
    expect(onSelectAccount).not.toHaveBeenCalled()
  })
})
