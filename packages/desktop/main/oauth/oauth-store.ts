/**
 * P5-5 T2 — OAuth credentials store
 *
 * Persists `OAuthCredentials` (refresh / access / expires) per
 * providerId to `~/.parnassus/oauth-credentials.json`. Uses Electron
 * `safeStorage` to encrypt the JSON-serialized credentials block when
 * available; falls back to plaintext on platforms without keyring
 * support (Linux/WSL).
 *
 * Single global file across all sessions / books — OAuth is a
 * user-level credential, not a per-book artifact.
 *
 * Reference: spec docs/superpowers/specs/2026-05-28-p5-5-oauth-codex-
 * design.md §7 + §4.1.
 */
import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
import { getOAuthProvider } from './oauth-providers'
import type { OAuthProviderKey } from '../../shared/ipc-contract'

interface EncryptedEntry {
  providerId: string
  oauthProviderKey?: OAuthProviderKey
  encrypted: string  // base64 of safeStorage.encryptString(JSON.stringify(creds))
}

interface PlaintextEntry {
  providerId: string
  oauthProviderKey?: OAuthProviderKey
  plaintext: OAuthCredentials
}

interface StoreShape {
  _meta: { version: 1; encrypted: boolean }
  credentials: Record<string, EncryptedEntry | PlaintextEntry>
}

const STORE_VERSION = 1

function defaultPath(): string {
  // Default location: ~/.parnassus/oauth-credentials.json. The .parnassus
  // dir is the project's per-user app data root, paralleling
  // ~/.parnassus/scratch-sessions/. We use Electron's homedir lookup
  // to dodge env-var differences across Win/macOS/Linux.
  const home = app?.getPath('home') ?? process.env['HOME'] ?? process.env['USERPROFILE']
  if (!home) throw new Error('OauthStore: no home directory available')
  return join(home, '.parnassus', 'oauth-credentials.json')
}

function genRefId(): string {
  // Light-weight uuid-ish — base36 of timestamp + 4 random base36 chars.
  // Sufficient uniqueness for per-user credential refs (collisions
  // require concurrent saves within the same ms; OK for v1).
  const ts = Date.now().toString(36)
  const rand = Math.random().toString(36).slice(2, 6)
  return `oauth-${ts}-${rand}`
}

export class OauthStore {
  private readonly file: string
  private cache: StoreShape | null = null
  private readonly encryptionAvailable: boolean

  constructor(input: { file?: string; encryptionAvailable?: boolean } = {}) {
    this.file = input.file ?? defaultPath()
    // Allow encryptionAvailable override for tests; default queries
    // Electron's safeStorage.
    this.encryptionAvailable =
      input.encryptionAvailable ?? safeStorage.isEncryptionAvailable()
  }

  /** Path on disk. Useful for tests + first-time toast. */
  filePath(): string {
    return this.file
  }

  /** True if this store encrypts credentials. */
  isEncrypted(): boolean {
    return this.encryptionAvailable
  }

  /**
   * Save credentials under `providerId`. Returns the new opaque
   * `oauthTokenRef` to write back to ProviderProfile.oauthTokenRef.
   *
   * If `existingRef` provided, reuses that ref (overwrite on
   * re-authorize). Otherwise generates a fresh ref.
   */
  save(
    providerId: string,
    credentials: OAuthCredentials,
    oauthProviderKey?: OAuthProviderKey,
    existingRef?: string,
  ): string {
    const store = this.readOrInit()
    const ref = existingRef ?? genRefId()
    if (this.encryptionAvailable) {
      const encrypted = safeStorage
        .encryptString(JSON.stringify(credentials))
        .toString('base64')
      store.credentials[ref] = {
        providerId,
        ...(oauthProviderKey ? { oauthProviderKey } : {}),
        encrypted,
      }
    } else {
      store.credentials[ref] = {
        providerId,
        ...(oauthProviderKey ? { oauthProviderKey } : {}),
        plaintext: credentials,
      }
    }
    this.writeBack(store)
    return ref
  }

  /** Look up by ref. Returns undefined if not found or decrypt fails. */
  get(ref: string): OAuthCredentials | undefined {
    const store = this.readOrInit()
    const entry = store.credentials[ref]
    if (!entry) return undefined
    if ('plaintext' in entry) return entry.plaintext
    try {
      const json = safeStorage.decryptString(Buffer.from(entry.encrypted, 'base64'))
      return JSON.parse(json) as OAuthCredentials
    } catch {
      // Decryption can fail across reboots / new user / safeStorage
      // backend change — treat as missing rather than crash.
      return undefined
    }
  }

  /** Overwrite an existing ref's credentials in place (used by refresh). */
  update(ref: string, credentials: OAuthCredentials): void {
    const store = this.readOrInit()
    const entry = store.credentials[ref]
    if (!entry) throw new Error(`OauthStore.update: ref not found: ${ref}`)
    if (this.encryptionAvailable) {
      const encrypted = safeStorage
        .encryptString(JSON.stringify(credentials))
        .toString('base64')
      store.credentials[ref] = {
        providerId: entry.providerId,
        ...(entry.oauthProviderKey ? { oauthProviderKey: entry.oauthProviderKey } : {}),
        encrypted,
      }
    } else {
      store.credentials[ref] = {
        providerId: entry.providerId,
        ...(entry.oauthProviderKey ? { oauthProviderKey: entry.oauthProviderKey } : {}),
        plaintext: credentials,
      }
    }
    this.writeBack(store)
  }

  /**
   * Refresh the OAuth access token via the provider registry, persist the
   * updated credentials, and
   * return the new access token. Called by pi-runner on 401.
   *
   * Throws if no entry exists for the ref. Throws if pi-ai's refresh
   * itself fails (treat as `OAuthExpired` upstream).
   */
  async refresh(ref: string): Promise<string> {
    const store = this.readOrInit()
    const entry = store.credentials[ref]
    if (!entry) throw new Error(`OauthStore.refresh: ref not found: ${ref}`)
    const current = this.get(ref)
    if (!current) throw new Error(`OauthStore.refresh: cannot decrypt ref: ${ref}`)
    // Legacy entries (P5-5, codex-only) lack oauthProviderKey → default codex.
    const key: OAuthProviderKey = entry.oauthProviderKey ?? 'openai-codex'
    const fresh = await getOAuthProvider(key).refresh(current.refresh)
    this.update(ref, fresh)
    return fresh.access
  }

  /** Delete a ref entry. No-op if not present. */
  delete(ref: string): void {
    const store = this.readOrInit()
    if (ref in store.credentials) {
      delete store.credentials[ref]
      this.writeBack(store)
    }
  }

  /** Read or init the on-disk shape; mutates only via writeBack. */
  private readOrInit(): StoreShape {
    if (this.cache) return this.cache
    if (!existsSync(this.file)) {
      this.cache = {
        _meta: { version: STORE_VERSION, encrypted: this.encryptionAvailable },
        credentials: {},
      }
      return this.cache
    }
    try {
      const raw = readFileSync(this.file, 'utf-8')
      const parsed = JSON.parse(raw) as StoreShape
      this.cache = parsed
      return parsed
    } catch {
      // Corrupt JSON — treat as empty rather than throw. Caller can
      // re-authorize; old file remains on disk for forensics.
      this.cache = {
        _meta: { version: STORE_VERSION, encrypted: this.encryptionAvailable },
        credentials: {},
      }
      return this.cache
    }
  }

  private writeBack(store: StoreShape): void {
    const dir = dirname(this.file)
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    // Re-flag encryption per current platform availability (in case
    // safeStorage flipped between sessions).
    store._meta = { version: STORE_VERSION, encrypted: this.encryptionAvailable }
    writeFileSync(this.file, JSON.stringify(store, null, 2), 'utf-8')
    this.cache = store
  }
}
