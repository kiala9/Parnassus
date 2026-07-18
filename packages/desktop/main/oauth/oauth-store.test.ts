import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
import { OauthStore } from './oauth-store'
import { OAUTH_PROVIDERS } from './oauth-providers'

const mockedOAuthProviders = vi.hoisted(() => ({
  'openai-codex': {
    login: vi.fn(),
    refresh: vi.fn(async () => ({ refresh: 'cx-r2', access: 'cx-a2', expires: Date.now() + 3600_000 })),
  },
  anthropic: {
    login: vi.fn(),
    refresh: vi.fn(async () => ({ refresh: 'an-r2', access: 'an-a2', expires: Date.now() + 3600_000 })),
  },
})) as Record<string, { login: ReturnType<typeof vi.fn>; refresh: ReturnType<typeof vi.fn> }>

vi.mock('@earendil-works/pi-ai/oauth', () => ({
  refreshOpenAICodexToken: vi.fn(async () => ({ refresh: 'legacy-r2', access: 'legacy-a2', expires: Date.now() + 3600_000 })),
}))

vi.mock('./oauth-providers', () => ({
  OAUTH_PROVIDERS: mockedOAuthProviders,
  getOAuthProvider: (k: string) => (mockedOAuthProviders as Record<string, unknown>)[k],
}))

// Mock electron's safeStorage so tests can run without real keyring.
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/parnassus-fake-home' },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(`E:${s}`, 'utf-8'),
    decryptString: (buf: Buffer) => buf.toString('utf-8').replace(/^E:/, ''),
  },
}))

function makeCreds(extra: Partial<OAuthCredentials> = {}): OAuthCredentials {
  return {
    refresh: 'rt-abc',
    access: 'at-xyz',
    expires: Date.now() + 3600_000,
    ...extra,
  }
}

describe('OauthStore', () => {
  let tmp: string

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'muses-oauth-test-'))
    vi.clearAllMocks()
  })

  afterEach(() => {
    try {
      rmSync(tmp, { recursive: true, force: true })
    } catch {
      // ignore
    }
  })

  it('save → get round-trips credentials with encryption available', () => {
    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: true })
    const creds = makeCreds()
    const ref = store.save('openai-codex', creds)
    expect(ref).toMatch(/^oauth-/)
    const loaded = store.get(ref)
    expect(loaded).toEqual(creds)
  })

  it('persists encrypted to disk when encryption available', () => {
    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: true })
    const ref = store.save('openai-codex', makeCreds())
    expect(existsSync(file)).toBe(true)
    const parsed = JSON.parse(readFileSync(file, 'utf-8'))
    expect(parsed._meta.encrypted).toBe(true)
    expect(parsed.credentials[ref]).toHaveProperty('encrypted')
    expect(parsed.credentials[ref]).not.toHaveProperty('plaintext')
  })

  it('falls back to plaintext when encryption unavailable; meta flags it', () => {
    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: false })
    const creds = makeCreds()
    const ref = store.save('openai-codex', creds)
    const parsed = JSON.parse(readFileSync(file, 'utf-8'))
    expect(parsed._meta.encrypted).toBe(false)
    expect(parsed.credentials[ref]).toHaveProperty('plaintext')
    expect(parsed.credentials[ref]).not.toHaveProperty('encrypted')
    // Read-back also works
    expect(store.get(ref)).toEqual(creds)
  })

  it('update overwrites credentials in place (used by refresh)', () => {
    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: true })
    const ref = store.save('openai-codex', makeCreds({ access: 'at-old' }))
    store.update(ref, makeCreds({ access: 'at-new' }))
    const loaded = store.get(ref)
    expect(loaded?.access).toBe('at-new')
  })

  it('update throws for unknown ref', () => {
    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: true })
    expect(() => store.update('nonexistent-ref', makeCreds())).toThrow(/ref not found/)
  })

  it('delete removes the entry; subsequent get returns undefined', () => {
    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: true })
    const ref = store.save('openai-codex', makeCreds())
    expect(store.get(ref)).toBeDefined()
    store.delete(ref)
    expect(store.get(ref)).toBeUndefined()
  })

  it('save with existingRef reuses the ref (no new uuid)', () => {
    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: true })
    const ref = store.save('openai-codex', makeCreds({ access: 'v1' }))
    const reused = store.save('openai-codex', makeCreds({ access: 'v2' }), undefined, ref)
    expect(reused).toBe(ref)
    expect(store.get(ref)?.access).toBe('v2')
  })

  it('get returns undefined for unknown ref', () => {
    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: true })
    expect(store.get('nope')).toBeUndefined()
  })

  it('corrupt JSON on disk surfaces recovery/invalid health, not a silent empty success', () => {
    const file = join(tmp, 'oauth.json')
    require('node:fs').writeFileSync(file, '{not valid json', 'utf-8')
    const store = new OauthStore({ file, encryptionAvailable: true })
    expect(store.getHealth()).toMatchObject({ status: 'corrupt' })
    const listed = store.listAccounts()
    expect(listed).toHaveLength(1)
    expect(listed[0]?.status).toBe('invalid')
    expect(listed[0]?.label).toMatch(/损坏/)
    expect(JSON.stringify(listed[0])).not.toMatch(/access|refresh|secret/i)
  })

  it('durably migrates v1 plaintext store to v2 with meta and retains credentials', () => {
    const file = join(tmp, 'oauth-v1.json')
    const v1 = {
      _meta: { version: 1, encrypted: false },
      credentials: {
        'oauth-legacy': {
          providerId: 'openai',
          oauthProviderKey: 'openai-codex',
          plaintext: makeCreds({ access: 'legacy-a', refresh: 'legacy-r' }),
        },
      },
    }
    writeFileSync(file, JSON.stringify(v1), 'utf-8')
    const store = new OauthStore({ file, encryptionAvailable: false })
    expect(store.get('oauth-legacy')).toMatchObject({ access: 'legacy-a', refresh: 'legacy-r' })
    const listed = store.listAccounts('openai')
    expect(listed).toHaveLength(1)
    expect(listed[0]?.status).toBe('valid')
    expect(listed[0]?.label).toBe('openai')
    const reloaded = JSON.parse(readFileSync(file, 'utf-8')) as {
      _meta: { version: number }
      credentials: Record<string, { meta?: { label: string } }>
    }
    expect(reloaded._meta.version).toBe(2)
    expect(reloaded.credentials['oauth-legacy']?.meta?.label).toBe('openai')
  })

  it('malformed plaintext / structural / decrypted corruption stay invalid; valid siblings survive', () => {
    const file = join(tmp, 'oauth-mixed.json')
    writeFileSync(
      file,
      JSON.stringify({
        _meta: { version: 2, encrypted: false },
        credentials: {
          good: {
            providerId: 'openai',
            oauthProviderKey: 'openai-codex',
            plaintext: makeCreds({ access: 'good-a' }),
            meta: {
              label: 'Good',
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
          },
          badPlain: {
            providerId: 'openai',
            plaintext: { access: 1, refresh: null },
            meta: {
              label: 'BadPlain',
              createdAt: '2026-01-02T00:00:00.000Z',
              updatedAt: '2026-01-02T00:00:00.000Z',
            },
          },
          structural: {
            providerId: 'openai',
            // neither plaintext nor encrypted
            meta: {
              label: 'Structural',
              createdAt: '2026-01-03T00:00:00.000Z',
              updatedAt: '2026-01-03T00:00:00.000Z',
            },
          },
        },
      }),
      'utf-8',
    )
    const store = new OauthStore({ file, encryptionAvailable: false })
    const listed = store.listAccounts('openai')
    expect(listed.map((a) => a.ref).sort()).toEqual(['badPlain', 'good', 'structural'])
    expect(listed.find((a) => a.ref === 'good')?.status).toBe('valid')
    expect(listed.find((a) => a.ref === 'badPlain')?.status).toBe('invalid')
    expect(listed.find((a) => a.ref === 'structural')?.status).toBe('invalid')
    expect(store.get('good')?.access).toBe('good-a')
    expect(store.get('badPlain')).toBeUndefined()
    expect(JSON.stringify(listed)).not.toContain('good-a')
  })

  it('encrypted ciphertext that decrypts to invalid JSON/shape is invalid, not truthy-valid', () => {
    const file = join(tmp, 'oauth-enc-bad.json')
    const store = new OauthStore({ file, encryptionAvailable: true })
    const ref = store.save('openai', makeCreds(), 'openai-codex')
    const raw = JSON.parse(readFileSync(file, 'utf-8')) as {
      credentials: Record<string, { encrypted?: string }>
    }
    raw.credentials[ref]!.encrypted = Buffer.from(JSON.stringify({ access: 'only' }), 'utf-8').toString(
      'base64',
    )
    writeFileSync(file, JSON.stringify(raw))
    const reopened = new OauthStore({ file, encryptionAvailable: true })
    expect(reopened.get(ref)).toBeUndefined()
    expect(reopened.listAccounts('openai')[0]?.status).toBe('invalid')
  })

  it('refresh dispatches to the provider stored on the entry and returns full credentials', async () => {
    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: false })
    const ref = store.save('anthropic', { refresh: 'an-r1', access: 'an-a1', expires: 1 }, 'anthropic')
    const fresh = await store.refresh(ref)
    expect(fresh).toMatchObject({ refresh: 'an-r2', access: 'an-a2' })
    expect(store.get(ref)).toMatchObject({ refresh: 'an-r2', access: 'an-a2' })
    expect(OAUTH_PROVIDERS['anthropic']!.refresh).toHaveBeenCalledWith(
      expect.objectContaining({ refresh: 'an-r1', access: 'an-a1' }),
    )
    expect(OAUTH_PROVIDERS['openai-codex']!.refresh).not.toHaveBeenCalled()
  })

  it('refresh defaults legacy entries (no key) to openai-codex and returns full credentials', async () => {
    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: false })
    const ref = store.save('openai', { refresh: 'cx-r1', access: 'cx-a1', expires: 1 }) // no key arg
    const fresh = await store.refresh(ref)
    expect(fresh).toMatchObject({ refresh: 'cx-r2', access: 'cx-a2' })
    expect(OAUTH_PROVIDERS['openai-codex']!.refresh).toHaveBeenCalledWith(
      expect.objectContaining({ refresh: 'cx-r1', access: 'cx-a1' }),
    )
  })

  it('concurrent refresh for the same ref serializes to one upstream call and returns full credentials', async () => {
    let settleRefresh!: (value: OAuthCredentials) => void
    const pending = new Promise<OAuthCredentials>((resolve) => {
      settleRefresh = resolve
    })
    mockedOAuthProviders['openai-codex']!.refresh.mockImplementation(() => pending)

    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: false })
    const ref = store.save(
      'openai',
      { refresh: 'cx-r1', access: 'cx-a1', expires: 1 },
      'openai-codex',
    )

    const rotated: OAuthCredentials = {
      refresh: 'cx-r2-rotated',
      access: 'cx-a-shared',
      expires: Date.now() + 3600_000,
    }

    const first = store.refresh(ref)
    const second = store.refresh(ref)
    try {
      // Dynamic import of adapter runs before upstream refresh — wait for it.
      await vi.waitFor(() => {
        expect(mockedOAuthProviders['openai-codex']!.refresh).toHaveBeenCalled()
      })
      expect(mockedOAuthProviders['openai-codex']!.refresh).toHaveBeenCalledTimes(1)
      settleRefresh(rotated)
      const results = await Promise.all([first, second])
      expect(results).toEqual([rotated, rotated])
      expect(mockedOAuthProviders['openai-codex']!.refresh).toHaveBeenCalledTimes(1)
      expect(store.get(ref)).toEqual(rotated)
    } finally {
      settleRefresh(rotated)
    }
  })

  it('sequential refresh with failedApiKey matching prior access skips upstream (401 generation)', async () => {
    // F3 RED: production will grow refresh(ref, opts?: { failedApiKey?: string }).
    // After a successful rotation, a late 401 still carrying the stale access
    // must reuse persisted fresh credentials — no second upstream refresh.
    type RefreshWithGeneration = (
      ref: string,
      opts?: { failedApiKey?: string },
    ) => Promise<OAuthCredentials>
    const refreshWithGen = (store: OauthStore): RefreshWithGeneration =>
      store.refresh.bind(store) as RefreshWithGeneration

    let settleRefresh!: (value: OAuthCredentials) => void
    const pending = new Promise<OAuthCredentials>((resolve) => {
      settleRefresh = resolve
    })
    mockedOAuthProviders['openai-codex']!.refresh.mockImplementation(() => pending)

    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: false })
    const ref = store.save(
      'openai',
      { refresh: 'cx-r1', access: 'stale-access', expires: 1 },
      'openai-codex',
    )

    const rotated: OAuthCredentials = {
      refresh: 'cx-r2',
      access: 'fresh-access',
      expires: Date.now() + 3600_000,
    }

    const first = refreshWithGen(store)(ref)
    await vi.waitFor(() => {
      expect(mockedOAuthProviders['openai-codex']!.refresh).toHaveBeenCalledTimes(1)
    })
    settleRefresh(rotated)
    const firstResult = await first
    expect(firstResult.access).toBe('fresh-access')
    expect(store.get(ref)?.access).toBe('fresh-access')

    // Called AFTER first completed — not overlapping the lock.
    const second = await refreshWithGen(store)(ref, { failedApiKey: 'stale-access' })
    expect(second).toEqual(rotated)
    expect(second.access).toBe('fresh-access')
    expect(mockedOAuthProviders['openai-codex']!.refresh).toHaveBeenCalledTimes(1)
  })

  it('Antigravity refresh preserves projectId when upstream omits it', async () => {
    mockedOAuthProviders['google-antigravity'] = {
      login: vi.fn(),
      refresh: vi.fn(async () => ({
        refresh: 'ag-r2',
        access: 'ag-a2',
        expires: Date.now() + 3600_000,
        // projectId intentionally omitted — store/adapter must keep prior
      })),
    }

    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: false })
    const ref = store.save(
      'antigravity',
      {
        refresh: 'ag-r1',
        access: 'ag-a1',
        expires: 1,
        projectId: 'rising-fact-p41fc',
      },
      'google-antigravity',
    )
    const fresh = await store.refresh(ref)
    expect(fresh).toMatchObject({
      refresh: 'ag-r2',
      access: 'ag-a2',
      projectId: 'rising-fact-p41fc',
    })
    expect(store.get(ref)?.projectId).toBe('rising-fact-p41fc')
  })

  it('listAccounts exposes summaries without tokens; rename updates label', () => {
    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: false })
    const ref = store.save(
      'openai',
      makeCreds({ access: 'secret-token' }),
      'openai-codex',
      undefined,
      { label: 'Work', email: 'a@example.com' },
    )
    const listed = store.listAccounts('openai')
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({
      ref,
      label: 'Work',
      email: 'a@example.com',
      providerId: 'openai',
      oauthProviderKey: 'openai-codex',
      status: 'valid',
    })
    expect(JSON.stringify(listed[0])).not.toContain('secret-token')
    expect(JSON.stringify(listed[0])).not.toContain('rt-abc')

    const renamed = store.rename(ref, 'Personal')
    expect(renamed.label).toBe('Personal')
    expect(store.listAccounts('openai')[0]?.label).toBe('Personal')
  })

  it('corrupt / undecryptable account remains visible as invalid', () => {
    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: true })
    const ref = store.save('openai', makeCreds(), 'openai-codex')
    // Corrupt ciphertext on disk then re-open store.
    const raw = JSON.parse(readFileSync(file, 'utf-8')) as {
      credentials: Record<string, { encrypted?: string; providerId: string }>
    }
    raw.credentials[ref]!.encrypted = Buffer.from('not-valid-cipher').toString('base64')
    writeFileSync(file, JSON.stringify(raw))
    const reopened = new OauthStore({ file, encryptionAvailable: true })
    expect(reopened.get(ref)).toBeUndefined()
    const listed = reopened.listAccounts('openai')
    expect(listed).toHaveLength(1)
    expect(listed[0]?.status).toBe('invalid')
    expect(listed[0]?.ref).toBe(ref)
  })
})
