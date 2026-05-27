import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
import { OauthStore } from './oauth-store'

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
    const reused = store.save('openai-codex', makeCreds({ access: 'v2' }), ref)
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
})
