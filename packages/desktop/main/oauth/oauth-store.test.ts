import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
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
}))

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

  it('corrupt JSON on disk falls back to empty store rather than throw', () => {
    const file = join(tmp, 'oauth.json')
    require('node:fs').writeFileSync(file, '{not valid json', 'utf-8')
    const store = new OauthStore({ file, encryptionAvailable: true })
    // Should not throw; treats as empty.
    expect(store.get('any-ref')).toBeUndefined()
  })

  it('refresh dispatches to the provider stored on the entry', async () => {
    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: false })
    const ref = store.save('anthropic', { refresh: 'an-r1', access: 'an-a1', expires: 1 }, 'anthropic')
    const access = await store.refresh(ref)
    expect(access).toBe('an-a2')
    expect(OAUTH_PROVIDERS['anthropic']!.refresh).toHaveBeenCalledWith('an-r1')
    expect(OAUTH_PROVIDERS['openai-codex']!.refresh).not.toHaveBeenCalled()
  })

  it('refresh defaults legacy entries (no key) to openai-codex', async () => {
    const file = join(tmp, 'oauth.json')
    const store = new OauthStore({ file, encryptionAvailable: false })
    const ref = store.save('openai', { refresh: 'cx-r1', access: 'cx-a1', expires: 1 }) // no key arg
    const access = await store.refresh(ref)
    expect(access).toBe('cx-a2')
    expect(OAUTH_PROVIDERS['openai-codex']!.refresh).toHaveBeenCalledWith('cx-r1')
  })
})
