import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
import { OauthFlow, type OauthFlowDeps } from './oauth-flow'
import type { OauthStore } from './oauth-store'
import { OAUTH_PROVIDERS } from './oauth-providers'

const mockedOAuthProviders = vi.hoisted(() => {
  const anthropicLogin = vi.fn(async () => ({
    refresh: 'an-r',
    access: 'an-a',
    expires: Date.now() + 3600_000,
  }))
  return {
    'openai-codex': {
      login: vi.fn(async () => ({
        refresh: 'cx-r',
        access: 'cx-a',
        expires: Date.now() + 3600_000,
      })),
      refresh: vi.fn(async () => ({
        refresh: 'cx-r2',
        access: 'cx-a2',
        expires: Date.now() + 3600_000,
      })),
    },
    anthropic: {
      login: anthropicLogin,
      refresh: vi.fn(async () => ({
        refresh: 'an-r2',
        access: 'an-a2',
        expires: Date.now() + 3600_000,
      })),
    },
    xai: {
      login: vi.fn(async (cb: {
        notify?: (e: {
          type: 'device_code'
          userCode: string
          verificationUri: string
          expiresInSeconds?: number
        }) => void
      }) => {
        cb.notify?.({
          type: 'device_code',
          userCode: 'WXYZ-9999',
          verificationUri: 'https://x.ai/device',
          expiresInSeconds: 120,
        })
        return {
          refresh: 'x-r',
          access: 'x-a',
          expires: Date.now() + 3600_000,
        }
      }),
      refresh: vi.fn(async () => ({
        refresh: 'x-r2',
        access: 'x-a2',
        expires: Date.now() + 3600_000,
      })),
    },
    'google-antigravity': {
      login: vi.fn(async () => ({
        refresh: 'ag-r',
        access: 'ag-a',
        expires: Date.now() + 3600_000,
        projectId: 'proj-1',
      })),
      refresh: vi.fn(async (c: { refresh: string; projectId?: string }) => ({
        refresh: 'ag-r2',
        access: 'ag-a2',
        expires: Date.now() + 3600_000,
        projectId: c.projectId ?? 'proj-1',
      })),
    },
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
    expect(store.save).toHaveBeenCalledWith(
      'profile-1',
      expect.objectContaining({ refresh: 'r' }),
      'openai-codex',
      undefined,
      expect.objectContaining({ label: 'openai-codex' }),
    )
    expect(successSpy).toHaveBeenCalledWith({ providerId: 'profile-1', oauthTokenRef: 'ref-test' })
    const messages = emitSpy.mock.calls.map((c) => c[0].message)
    expect(messages).toContain('授权成功')
  })

  it('waits for async profile/catalog reconciliation before reporting success', async () => {
    let finishBinding: (() => void) | undefined
    const onLoginSuccess = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishBinding = resolve
        }),
    )
    const { deps, emitSpy } = makeDeps({
      loginOverride: vi.fn(async () => makeCreds()),
      onLoginSuccess,
    })
    const flow = new OauthFlow(deps)
    const login = flow.startLogin({ providerId: 'profile-async' })
    await vi.waitFor(() => expect(onLoginSuccess).toHaveBeenCalledTimes(1))

    expect(emitSpy.mock.calls.map((call) => call[0].message)).not.toContain('授权成功')
    finishBinding?.()
    await expect(login).resolves.toEqual({ ok: true })
    expect(emitSpy.mock.calls.map((call) => call[0].message)).toContain('授权成功')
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
    expect(save).toHaveBeenCalledWith(
      'anthropic',
      expect.objectContaining({ access: 'an-a' }),
      'anthropic',
      undefined,
      expect.objectContaining({ label: 'anthropic' }),
    )
  })

  it('emits discriminated browser / manual-code / device-code progress with URI and userCode', async () => {
    const { deps, emitSpy } = makeDeps({
      loginOverride: vi.fn(async (cb) => {
        cb.onAuth({ url: 'https://auth.example/browser' })
        const manual = cb.onManualCodeInput?.()
        void manual
        cb.notify?.({
          type: 'device_code',
          userCode: 'WXYZ-9999',
          verificationUri: 'https://x.ai/device',
          expiresInSeconds: 120,
        })
        // resolve manual promptly so flow can finish if awaited — but we don't await it
        return makeCreds()
      }),
      resolveOauthProviderKey: () => 'xai',
    })
    const flow = new OauthFlow(deps)
    await flow.startLogin({ providerId: 'xai-profile' })
    const phases = emitSpy.mock.calls.map((c) => c[0].phase)
    expect(phases).toContain('browser')
    expect(phases).toContain('device-code')
    const browser = emitSpy.mock.calls.map((c) => c[0]).find((e) => e.phase === 'browser')
    expect(browser).toMatchObject({ uri: 'https://auth.example/browser' })
    const device = emitSpy.mock.calls.map((c) => c[0]).find((e) => e.phase === 'device-code')
    expect(device).toMatchObject({
      userCode: 'WXYZ-9999',
      verificationUri: 'https://x.ai/device',
    })
    expect(typeof device.expiresAt).toBe('string')
  })

  it('opens the xAI verification URI when device-code progress arrives', async () => {
    const openExternal = vi.fn(async () => undefined)
    const { deps, emitSpy } = makeDeps({
      loginOverride: vi.fn(async (cb) => {
        cb.notify?.({
          type: 'device_code',
          userCode: 'WXYZ-9999',
          verificationUri: 'https://auth.x.ai/device',
          expiresInSeconds: 120,
        })
        return makeCreds()
      }),
      resolveOauthProviderKey: () => 'xai',
      openExternalOverride: openExternal,
    })
    const flow = new OauthFlow(deps)

    await expect(flow.startLogin({ providerId: 'xai-profile' })).resolves.toEqual({
      ok: true,
    })

    expect(openExternal).toHaveBeenCalledTimes(1)
    expect(openExternal).toHaveBeenCalledWith('https://auth.x.ai/device')
    expect(emitSpy.mock.calls.map((call) => call[0])).toContainEqual(
      expect.objectContaining({
        providerId: 'xai-profile',
        phase: 'device-code',
        userCode: 'WXYZ-9999',
        verificationUri: 'https://auth.x.ai/device',
      }),
    )
  })

  it('four-provider loginOverride paths save with matching oauthProviderKey', async () => {
    for (const key of ['openai-codex', 'anthropic', 'xai', 'google-antigravity'] as const) {
      const save = vi.fn(() => `ref-${key}`)
      const flow = new OauthFlow({
        store: { save } as unknown as OauthStore,
        emit: vi.fn(),
        onLoginSuccess: vi.fn(),
        resolveOauthProviderKey: () => key,
        loginOverride: async () =>
          key === 'google-antigravity'
            ? { ...makeCreds(), projectId: 'proj-1' }
            : makeCreds(),
      })
      const res = await flow.startLogin({ providerId: `profile-${key}` })
      expect(res.ok).toBe(true)
      expect(save).toHaveBeenCalledWith(
        `profile-${key}`,
        expect.objectContaining({ access: 'a' }),
        key,
        undefined,
        expect.objectContaining({ label: key }),
      )
    }
  })

  it('production path: adapterForOauthProvider login for all four providers', async () => {
    for (const key of ['openai-codex', 'anthropic', 'xai', 'google-antigravity'] as const) {
      const save = vi.fn(() => `ref-prod-${key}`)
      const emit = vi.fn()
      const flow = new OauthFlow({
        store: { save } as unknown as OauthStore,
        emit,
        onLoginSuccess: vi.fn(),
        resolveOauthProviderKey: () => key,
        // no loginOverride — must go through adapterForOauthProvider → getOAuthProvider
      })
      const res = await flow.startLogin({ providerId: `prod-${key}` })
      expect(res.ok).toBe(true)
      expect(OAUTH_PROVIDERS[key]!.login).toHaveBeenCalled()
      expect(save).toHaveBeenCalledWith(
        `prod-${key}`,
        expect.objectContaining({
          access: expect.any(String),
          refresh: expect.any(String),
        }),
        key,
        undefined,
        expect.objectContaining({ label: key }),
      )
      if (key === 'xai') {
        const device = emit.mock.calls.map((c) => c[0]).find((e) => e.phase === 'device-code')
        expect(device).toMatchObject({
          userCode: 'WXYZ-9999',
          verificationUri: 'https://x.ai/device',
        })
      }
      if (key === 'google-antigravity') {
        expect(save).toHaveBeenCalledWith(
          `prod-${key}`,
          expect.objectContaining({ projectId: 'proj-1' }),
          key,
          undefined,
          expect.objectContaining({ label: key }),
        )
      }
    }
  })

  it('production path: adapter refresh for all four providers via store', async () => {
    // Covered at store/adapter boundary: OauthStore.refresh → adapterForOauthProvider.
    // Import real store path with mocked providers (same mock as this file).
    const { OauthStore } = await import('./oauth-store')
    const { mkdtempSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const tmp = mkdtempSync(join(tmpdir(), 'oauth-flow-refresh-'))
    try {
      const cases = [
        {
          key: 'openai-codex' as const,
          providerId: 'openai',
          creds: { refresh: 'cx-r1', access: 'cx-a1', expires: 1 },
          expectAccess: 'cx-a2',
        },
        {
          key: 'anthropic' as const,
          providerId: 'anthropic',
          creds: { refresh: 'an-r1', access: 'an-a1', expires: 1 },
          expectAccess: 'an-a2',
        },
        {
          key: 'xai' as const,
          providerId: 'xai',
          creds: { refresh: 'x-r1', access: 'x-a1', expires: 1 },
          expectAccess: 'x-a2',
        },
        {
          key: 'google-antigravity' as const,
          providerId: 'ag',
          creds: {
            refresh: 'ag-r1',
            access: 'ag-a1',
            expires: 1,
            projectId: 'proj-1',
          },
          expectAccess: 'ag-a2',
        },
      ]
      for (const c of cases) {
        const file = join(tmp, `${c.key}.json`)
        const store = new OauthStore({ file, encryptionAvailable: false })
        const ref = store.save(c.providerId, c.creds, c.key)
        const fresh = await store.refresh(ref)
        expect(fresh.access).toBe(c.expectAccess)
        expect(OAUTH_PROVIDERS[c.key]!.refresh).toHaveBeenCalled()
        if (c.key === 'google-antigravity') {
          expect(fresh).toMatchObject({ projectId: 'proj-1' })
        }
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
