import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
import { OauthFlow, type OauthFlowDeps } from './oauth-flow'
import type { OauthStore } from './oauth-store'
import { OAUTH_PROVIDERS } from './oauth-providers'

const mockedOAuthProviders = vi.hoisted(() => {
  const anthropicLogin = vi.fn(async () => ({ refresh: 'an-r', access: 'an-a', expires: Date.now() + 3600_000 }))
  return {
    'openai-codex': {
      login: vi.fn(async () => ({ refresh: 'cx-r', access: 'cx-a', expires: Date.now() + 3600_000 })),
      refresh: vi.fn(),
    },
    anthropic: { login: anthropicLogin, refresh: vi.fn() },
  }
})

vi.mock('electron', () => ({
  shell: { openExternal: vi.fn(async () => undefined) },
  app: { getPath: () => '/tmp/parnassus-fake-home' },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s, 'utf-8'),
    decryptString: (b: Buffer) => b.toString('utf-8'),
  },
}))

vi.mock('@earendil-works/pi-ai/oauth', () => ({
  openaiCodexOAuthProvider: {
    login: vi.fn(async () => ({ refresh: 'legacy-r', access: 'legacy-a', expires: Date.now() + 3600_000 })),
  },
}))

vi.mock('./oauth-providers', () => ({
  OAUTH_PROVIDERS: mockedOAuthProviders,
  getOAuthProvider: (k: string) => (mockedOAuthProviders as Record<string, unknown>)[k],
}))

function makeCreds(): OAuthCredentials {
  return { refresh: 'r', access: 'a', expires: Date.now() + 3600_000 }
}

function makeDeps(overrides: Partial<OauthFlowDeps> = {}): {
  deps: OauthFlowDeps
  emitSpy: ReturnType<typeof vi.fn>
  successSpy: ReturnType<typeof vi.fn>
  store: { save: ReturnType<typeof vi.fn>; get: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn>; isEncrypted: () => boolean; filePath: () => string }
} {
  const emitSpy = vi.fn()
  const successSpy = vi.fn()
  const store = {
    save: vi.fn((_pid: string, _c: OAuthCredentials, _oauthProviderKey?: string, _ref?: string) => 'ref-test'),
    get: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    isEncrypted: () => false,
    filePath: () => '/tmp/oauth.json',
  }
  return {
    deps: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      store: store as any,
      emit: emitSpy,
      onLoginSuccess: successSpy,
      resolveOauthProviderKey: () => 'openai-codex',
      ...overrides,
    },
    emitSpy,
    successSpy,
    store,
  }
}

describe('OauthFlow (P5-5 T3)', () => {
  beforeEach(() => {
    vi.useRealTimers()
  })

  it('startLogin happy path: login → save → onLoginSuccess + 授权成功 emit', async () => {
    const { deps, emitSpy, successSpy, store } = makeDeps({
      loginOverride: vi.fn(async () => makeCreds()),
    })
    const flow = new OauthFlow(deps)
    const result = await flow.startLogin({ providerId: 'profile-1' })
    expect(result).toEqual({ ok: true })
    expect(store.save).toHaveBeenCalledWith('profile-1', expect.objectContaining({ refresh: 'r' }), 'openai-codex')
    expect(successSpy).toHaveBeenCalledWith({ providerId: 'profile-1', oauthTokenRef: 'ref-test' })
    const messages = emitSpy.mock.calls.map((c) => c[0].message)
    expect(messages).toContain('授权成功')
  })

  it('second startLogin while first active returns oauth-in-progress', async () => {
    // First login hangs forever until signal aborts
    const firstLogin = vi.fn(
      (cb: { signal?: AbortSignal }) =>
        new Promise<OAuthCredentials>((_, reject) => {
          cb.signal?.addEventListener('abort', () => {
            const err = new Error('aborted')
            err.name = 'AbortError'
            reject(err)
          })
        }),
    )
    const { deps } = makeDeps({ loginOverride: firstLogin })
    const flow = new OauthFlow(deps)
    const firstPromise = flow.startLogin({ providerId: 'p1' })
    // Yield so the first login actually starts and `this.active` is set
    await new Promise((r) => setTimeout(r, 5))
    const second = await flow.startLogin({ providerId: 'p2' })
    expect(second).toEqual({ ok: false, error: 'oauth-in-progress' })
    // Cleanup: cancel first so it resolves
    flow.cancel()
    await firstPromise
  })

  it('cancel aborts an active flow and resolves with cancelled', async () => {
    const login = vi.fn(
      (cb: { signal?: AbortSignal }) =>
        new Promise<OAuthCredentials>((_, reject) => {
          cb.signal?.addEventListener('abort', () => {
            const err = new Error('aborted')
            err.name = 'AbortError'
            reject(err)
          })
        }),
    )
    const { deps, emitSpy } = makeDeps({ loginOverride: login })
    const flow = new OauthFlow(deps)
    const promise = flow.startLogin({ providerId: 'p1' })
    await new Promise((r) => setTimeout(r, 5))
    const status = flow.status()
    expect(status.active).toBe(true)
    flow.cancel()
    const result = await promise
    expect(result).toEqual({ ok: false, error: 'cancelled' })
    expect(flow.status().active).toBe(false)
    expect(emitSpy.mock.calls.some((c) => c[0].message.includes('用户取消'))).toBe(true)
  })

  it('timeout fires after timeoutMs and result is { error: timeout }', async () => {
    const login = vi.fn(
      (cb: { signal?: AbortSignal }) =>
        new Promise<OAuthCredentials>((_, reject) => {
          cb.signal?.addEventListener('abort', () => {
            const err = new Error('aborted')
            err.name = 'AbortError'
            reject(err)
          })
        }),
    )
    const { deps } = makeDeps({ loginOverride: login, timeoutMs: 50 })
    const flow = new OauthFlow(deps)
    const result = await flow.startLogin({ providerId: 'p1' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toBe('timeout')
    }
  })

  it('pi-ai-error: login throws non-abort error → error: pi-ai-error with message', async () => {
    const { deps } = makeDeps({
      loginOverride: vi.fn(async () => {
        throw new Error('upstream 500')
      }),
    })
    const flow = new OauthFlow(deps)
    const result = await flow.startLogin({ providerId: 'p1' })
    expect(result).toEqual({ ok: false, error: 'pi-ai-error', message: 'upstream 500' })
  })

  it('onLoginSuccess wires oauthTokenRef from store.save return value', async () => {
    const { deps, successSpy, store } = makeDeps({
      loginOverride: vi.fn(async () => makeCreds()),
    })
    store.save.mockReturnValueOnce('explicit-ref-xyz')
    const flow = new OauthFlow(deps)
    await flow.startLogin({ providerId: 'p1' })
    expect(successSpy).toHaveBeenCalledWith({
      providerId: 'p1',
      oauthTokenRef: 'explicit-ref-xyz',
    })
  })

  it('dispatches login by resolved provider key and saves the key', async () => {
    const save = vi.fn(() => 'ref-1')
    const flow = new OauthFlow({
      store: { save } as unknown as OauthStore,
      emit: vi.fn(),
      onLoginSuccess: vi.fn(),
      resolveOauthProviderKey: () => 'anthropic',
    })
    const res = await flow.startLogin({ providerId: 'anthropic' })
    expect(res.ok).toBe(true)
    expect(OAUTH_PROVIDERS['anthropic']!.login).toHaveBeenCalled()
    expect(save).toHaveBeenCalledWith('anthropic', expect.objectContaining({ access: 'an-a' }), 'anthropic')
  })
})
