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
 *
 * P9: refresh returns full OAuthCredentials; concurrent refreshes for
 * the same ref serialize to one upstream call; projectId is preserved
 * when upstream omits it (Antigravity).
 */
import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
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
  const home = app?.getPath('home') ?? process.env['HOME'] ?? process.env['USERPROFILE']
  if (!home) throw new Error('OauthStore: no home directory available')
  return join(home, '.parnassus', 'oauth-credentials.json')
}

function genRefId(): string {
  const ts = Date.now().toString(36)
  const rand = Math.random().toString(36).slice(2, 6)
  return `oauth-${ts}-${rand}`
}

function mergePreservedFields(
  previous: OAuthCredentials,
  fresh: OAuthCredentials,
): OAuthCredentials {
  const merged: OAuthCredentials = { ...fresh }
  // Antigravity: keep projectId when upstream refresh omits it.
  if (
    typeof previous.projectId === 'string'
    && previous.projectId.length > 0
    && (typeof fresh.projectId !== 'string' || fresh.projectId.length === 0)
  ) {
    merged.projectId = previous.projectId
  }
  // xAI may omit refresh_token on refresh when not rotated.
  if (
    (typeof fresh.refresh !== 'string' || fresh.refresh.length === 0)
    && typeof previous.refresh === 'string'
  ) {
    merged.refresh = previous.refresh
  }
  return merged
}

export class OauthStore {
  private readonly file: string
  private cache: StoreShape | null = null
  private readonly encryptionAvailable: boolean
  /** Per-ref in-flight refresh — concurrent 401s share one upstream call. */
  private readonly refreshLocks = new Map<string, Promise<OAuthCredentials>>()

  constructor(input: { file?: string; encryptionAvailable?: boolean } = {}) {
    this.file = input.file ?? defaultPath()
    this.encryptionAvailable =
      input.encryptionAvailable ?? safeStorage.isEncryptionAvailable()
  }

  filePath(): string {
    return this.file
  }

  isEncrypted(): boolean {
    return this.encryptionAvailable
  }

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

  get(ref: string): OAuthCredentials | undefined {
    const store = this.readOrInit()
    const entry = store.credentials[ref]
    if (!entry) return undefined
    if ('plaintext' in entry) return entry.plaintext
    try {
      const json = safeStorage.decryptString(Buffer.from(entry.encrypted, 'base64'))
      return JSON.parse(json) as OAuthCredentials
    } catch {
      return undefined
    }
  }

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
   * Refresh via the ProviderAdapter that owns this credential's
   * oauthProviderKey. Returns the full persisted credentials object.
   * Concurrent calls for the same ref share one upstream refresh.
   *
   * Optional `failedApiKey`: when the stored credential has already rotated
   * past the failing request's auth, return current without upstream refresh.
   */
  async refresh(
    ref: string,
    opts?: { readonly failedApiKey?: string },
  ): Promise<OAuthCredentials> {
    const inFlight = this.refreshLocks.get(ref)
    if (inFlight) return inFlight

    const run = this.refreshUnlocked(ref, opts).finally(() => {
      this.refreshLocks.delete(ref)
    })
    this.refreshLocks.set(ref, run)
    return run
  }

  private async refreshUnlocked(
    ref: string,
    opts?: { readonly failedApiKey?: string },
  ): Promise<OAuthCredentials> {
    const store = this.readOrInit()
    const entry = store.credentials[ref]
    if (!entry) throw new Error(`OauthStore.refresh: ref not found: ${ref}`)
    const current = this.get(ref)
    if (!current) throw new Error(`OauthStore.refresh: cannot decrypt ref: ${ref}`)

    if (opts?.failedApiKey !== undefined) {
      const formatted = await this.formatRequestApiKey(ref, current)
      if (formatted !== opts.failedApiKey && current.access !== opts.failedApiKey) {
        return current
      }
    }

    const key: OAuthProviderKey = entry.oauthProviderKey ?? 'openai-codex'
    const { adapterForOauthProvider } = await import('../providers/adapter/adapters.js')
    const adapter = adapterForOauthProvider(key)
    const fresh = await adapter.refresh(current)
    const merged = mergePreservedFields(current, fresh)
    this.update(ref, merged)
    return merged
  }

  /** Adapter-formatted request apiKey for a credential (Bearer or Antigravity JSON). */
  async formatRequestApiKey(ref: string, credentials?: OAuthCredentials): Promise<string> {
    const store = this.readOrInit()
    const entry = store.credentials[ref]
    if (!entry) throw new Error(`OauthStore.formatRequestApiKey: ref not found: ${ref}`)
    const creds = credentials ?? this.get(ref)
    if (!creds) throw new Error(`OauthStore.formatRequestApiKey: cannot decrypt ref: ${ref}`)
    const key: OAuthProviderKey = entry.oauthProviderKey ?? 'openai-codex'
    const { adapterForOauthProvider } = await import('../providers/adapter/adapters.js')
    return adapterForOauthProvider(key).toRequestAuth({ mode: 'oauth', credentials: creds }).apiKey
  }

  delete(ref: string): void {
    const store = this.readOrInit()
    if (ref in store.credentials) {
      delete store.credentials[ref]
      this.writeBack(store)
    }
  }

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
    store._meta = { version: STORE_VERSION, encrypted: this.encryptionAvailable }
    writeFileSync(this.file, JSON.stringify(store, null, 2), 'utf-8')
    this.cache = store
  }
}
