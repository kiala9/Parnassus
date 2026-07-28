import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelEntry, ProviderProfile } from '../../shared/ipc-contract'
import type { RouterConfig } from '@muses/writing-contracts'

const testState = vi.hoisted(() => ({
  values: new Map<string, unknown>(),
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => true),
    encryptString: vi.fn((input: string) => Buffer.from(`enc:${input}`)),
    decryptString: vi.fn((input: Buffer) =>
      input.toString('utf8').slice(4),
    ),
  },
}))

vi.mock('electron', () => ({
  safeStorage: testState.safeStorage,
}))

vi.mock('electron-store', () => {
  ;(global as any).__setStoreRaw = (raw: Record<string, unknown>) => {
    testState.values.clear()
    for (const [key, value] of Object.entries(raw)) {
      testState.values.set(key, value)
    }
  }

  class MockStore<TStore extends object> {
    private readonly values = testState.values

    constructor(options?: { defaults?: Partial<TStore> }) {
      const defaults = options?.defaults
      if (!defaults) return

      for (const key of Object.keys(defaults) as Array<keyof TStore & string>) {
        if (!this.values.has(key)) {
          this.values.set(key, defaults[key])
        }
      }
    }

    get store(): TStore {
      return Object.fromEntries(this.values.entries()) as TStore
    }

    set store(value: TStore) {
      this.values.clear()
      for (const [key, nextValue] of Object.entries(value)) {
        this.values.set(key, nextValue)
      }
    }

    get<TKey extends keyof TStore & string>(key: TKey): TStore[TKey] {
      return this.values.get(key) as TStore[TKey]
    }

    set<TKey extends keyof TStore & string>(
      key: TKey,
      value: TStore[TKey],
    ): void {
      this.values.set(key, value)
    }
  }

  return { default: MockStore }
})

function makeModel(overrides: Partial<ModelEntry> = {}): ModelEntry {
  return {
    slug: 'test-model',
    name: 'Test Model',
    enabled: true,
    capabilities: [],
    ...overrides,
  }
}

function makeProfile(overrides: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    id: 'provider-1',
    label: 'Provider 1',
    kind: 'custom',
    baseURL: 'https://example.test/v1',
    apiKeySource: 'manual',
    apiKey: 'secret-key-1',
    models: [makeModel()],
    temperature: 0.7,
    isEnabled: false,
    authMode: 'api_key',
    useOauth: false,
    ...overrides,
  }
}

async function loadProviderStore() {
  const module = await import('./provider-store')
  return module.providerStore
}

describe('providerStore', () => {
  beforeAll(async () => {
    // Warm up the Vite transform cache for heavy dependencies like writing-core
    try { await import('./provider-store') } catch {}
  }, 120000)

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    testState.values.clear()
    testState.safeStorage.isEncryptionAvailable.mockReturnValue(true)
    testState.safeStorage.encryptString.mockImplementation((input: string) =>
      Buffer.from(`enc:${input}`),
    )
    testState.safeStorage.decryptString.mockImplementation((input: Buffer) =>
      input.toString('utf8').slice(4),
    )
  })

  it('add then list redacts apiKey', async () => {
    const providerStore = await loadProviderStore()

    const added = providerStore.add(makeProfile())
    const listed = providerStore.list()

    expect(added.apiKey).toBe('***')
    expect(listed).toEqual([
      {
        ...makeProfile(),
        apiKey: '***',
      },
    ])
  })

  it('add then listWithKeys decrypts apiKey', async () => {
    const providerStore = await loadProviderStore()

    providerStore.add(makeProfile())

    expect(providerStore.listWithKeys()).toEqual([makeProfile()])
  })

  it('add then remove drops the profile', async () => {
    const providerStore = await loadProviderStore()

    providerStore.add(makeProfile())
    providerStore.remove('provider-1')

    expect(providerStore.list()).toEqual([])
  })

  it('setEnabled toggles one profile without changing others', async () => {
    const providerStore = await loadProviderStore()

    providerStore.add(makeProfile({ id: 'provider-1', isEnabled: true }))
    providerStore.add(
      makeProfile({
        id: 'provider-2',
        label: 'Provider 2',
        apiKey: 'secret-key-2',
        isEnabled: false,
      }),
    )
    providerStore.setEnabled('provider-2', true)
    providerStore.setEnabled('provider-1', false)

    const listed = providerStore.list()
    expect(listed.find((profile) => profile.id === 'provider-1')?.isEnabled).toBe(
      false,
    )
    expect(listed.find((profile) => profile.id === 'provider-2')?.isEnabled).toBe(
      true,
    )
  })

  it('setEnabled throws for a missing provider id', async () => {
    const providerStore = await loadProviderStore()

    providerStore.add(makeProfile())

    expect(() => providerStore.setEnabled('missing', true)).toThrow(
      'ProviderStore.update: not found: missing',
    )
  })

  it('getActive returns deprecated default provider with decrypted apiKey or null', async () => {
    const providerStore = await loadProviderStore()

    expect(providerStore.getActive()).toBeNull()

    providerStore.add(makeProfile({ isEnabled: true }))

    expect(providerStore.getActive()).toEqual(makeProfile({ isEnabled: true }))
  })

  it('add throws when safeStorage encryption is unavailable', async () => {
    testState.safeStorage.isEncryptionAvailable.mockReturnValue(false)
    const providerStore = await loadProviderStore()

    expect(() => providerStore.add(makeProfile())).toThrow(
      'ProviderStore: safeStorage encryption not available on this platform',
    )
    expect(testState.safeStorage.encryptString).not.toHaveBeenCalled()
  })

  it('throws with context when decrypting a stored apiKey fails', async () => {
    const providerStore = await loadProviderStore()
    providerStore.add(makeProfile())
    testState.safeStorage.decryptString.mockImplementation(() => {
      throw new Error('keychain denied')
    })

    let caught: unknown
    try {
      providerStore.listWithKeys()
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(Error)
    expect((caught as Error).message).toContain(
      'ProviderStore: failed to decrypt apiKey',
    )
    expect((caught as Error).message).not.toContain('secret-key-1')
  })

  it('enriches existing preset models with current catalog profiles', async () => {
    ;(global as any).__setStoreRaw?.({
      schemaVersion: 1,
      profiles: [
        {
          id: 'opencode-go-existing',
          label: 'OpenCode Go',
          kind: 'preset',
          presetId: 'opencode-go',
          baseURL: 'https://api.opencode.go/v1',
          apiKeySource: 'env',
          apiKeyEnv: 'OPENCODE_API_KEY',
          encryptedApiKey: '',
          models: [
            {
              slug: 'opencode-go/deepseek-thinking',
              name: 'DeepSeek V4 Pro',
              enabled: true,
              capabilities: ['推理'],
            },
          ],
          temperature: 0.7,
          isEnabled: true,
        },
      ],
    })
    const providerStore = await loadProviderStore()

    const [profile] = providerStore.list()
    const [model] = profile?.models ?? []

    expect(model?.profile?.reasoningEfforts).toEqual(['default', 'low', 'medium', 'high', 'max'])
    expect(model?.profile?.contextTokens).toBe(200000)
  })

  // P4-1 T1: v0 → v1 schema migration
  describe('schema migration v0 → v1', () => {
    function rawWriteV0(profiles: any[]) {
      // electron-store mock — write the raw v0 shape directly to the underlying file
      // (test harness lets us inject pre-migration state)
      // For tests we assume the helper accepts arbitrary JSON.
      ;(global as any).__setStoreRaw?.({ profiles })
    }

    it('upgrades v0 single-model profile to v1 custom kind with isEnabled mirror', async () => {
      const { providerStore } = await import('./provider-store')
      // simulate v0 shape on disk
      rawWriteV0([
        {
          id: 'p1',
          label: 'My Provider',
          baseURL: 'https://api.example.test/v1',
          encryptedApiKey: 'ENCRYPTED:sk-test',
          defaultModel: 'gpt-4o-mini',
          temperature: 0.7,
          maxTokens: 4096,
          isActive: true,
        },
      ])
      const list = providerStore.list()
      expect(list).toHaveLength(1)
      const [p] = list
      expect(p).toBeDefined()
      if (!p) throw new Error('expected migrated provider profile')
      expect(p.kind).toBe('custom')
      expect(p.apiKeySource).toBe('manual')
      expect(p.isEnabled).toBe(true)
      expect(p.models).toEqual([
        { slug: 'gpt-4o-mini', name: 'gpt-4o-mini', enabled: true, capabilities: [] },
      ])
      // defaultModel/isActive fields removed from v1 shape
      expect((p as any).defaultModel).toBeUndefined()
      expect((p as any).isActive).toBeUndefined()
    })

    it('migration is idempotent (running twice produces same shape)', async () => {
      const { providerStore } = await import('./provider-store')
      rawWriteV0([
        { id: 'a', label: 'A', baseURL: 'u', encryptedApiKey: 'E', defaultModel: 'm', temperature: 0.5, isActive: false },
      ])
      const first = providerStore.list()
      const second = providerStore.list()
      expect(second).toEqual(first)
    })

    it('drops corrupted v0 profile (missing baseURL) without throwing', async () => {
      const { providerStore } = await import('./provider-store')
      rawWriteV0([
        { id: 'good', label: 'OK', baseURL: 'u', encryptedApiKey: 'E', defaultModel: 'm', temperature: 0.5, isActive: false },
        { id: 'bad', label: 'corrupted' /* baseURL missing */ } as any,
      ])
      const list = providerStore.list()
      expect(list.map((p) => p.id)).toEqual(['good'])
    })

    // BC2 fix: when electron-store defaults injected schemaVersion=1 into a
    // file that still had v0 profile entries, the fast path silently filtered
    // them out and getDefaultLLM returned null — book.open then threw
    // "no active provider". This test reproduces that mixed state and asserts
    // the loader re-migrates the v0 entries.
    it('re-migrates v0 profile entries even when schemaVersion=1 already present (BC2)', async () => {
      const { providerStore } = await import('./provider-store')
      ;(global as any).__setStoreRaw?.({
        schemaVersion: 1,
        profiles: [
          {
            id: 'opencode-go-test',
            label: 'OpenCode Go (test)',
            baseURL: 'https://opencode.ai/zen/go/v1',
            encryptedApiKey: 'ENCRYPTED:sk-test',
            defaultModel: 'deepseek-v4-flash',
            temperature: 0.7,
            isActive: true,
          },
        ],
      })
      const list = providerStore.list()
      expect(list).toHaveLength(1)
      const [p] = list
      if (!p) throw new Error('expected migrated provider profile')
      expect(p.kind).toBe('custom')
      expect(p.isEnabled).toBe(true)
      expect(p.models).toEqual([
        { slug: 'deepseek-v4-flash', name: 'deepseek-v4-flash', enabled: true, capabilities: [] },
      ])
      expect((p as any).defaultModel).toBeUndefined()
      expect((p as any).isActive).toBeUndefined()
      // getDefaultLLM should now resolve (would have returned null pre-fix)
      const sel = providerStore.getDefaultLLM()
      expect(sel?.provider.id).toBe('opencode-go-test')
      expect(sel?.model.slug).toBe('deepseek-v4-flash')
    })

    it('migrates stale OpenCode Go preset data in v1 profiles', async () => {
      const { providerStore } = await import('./provider-store')
      ;(global as any).__setStoreRaw?.({
        schemaVersion: 1,
        profiles: [
          {
            id: 'opencode-go',
            label: 'OpenCode Go',
            kind: 'preset',
            presetId: 'opencode-go',
            baseURL: 'https://api.opencode.go/v1',
            apiKeySource: 'manual',
            encryptedApiKey: 'enc:sk-test',
            models: [
              {
                slug: 'opencode-go/deepseek-flash',
                name: 'DeepSeek V4 Flash',
                enabled: true,
                capabilities: ['CTX:1000K', '推理', '工具'],
              },
              {
                slug: 'opencode-go/deepseek-thinking',
                name: 'DeepSeek V4 Pro',
                enabled: true,
                capabilities: ['CTX:200K', '推理', '工具', '视觉'],
              },
            ],
            temperature: 0.7,
            isEnabled: true,
          },
        ],
      })

      const [profile] = providerStore.list()
      expect(profile?.baseURL).toBe('https://opencode.ai/zen/go/v1')
      expect(profile?.models.map((m) => m.slug)).toEqual([
        'deepseek-v4-flash',
        'deepseek-v4-pro',
      ])
      expect(providerStore.getDefaultLLM()?.model.slug).toBe('deepseek-v4-flash')
    })

    it('removes obsolete registry-seeded models from existing OpenAI OAuth profiles', async () => {
      ;(global as any).__setStoreRaw?.({
        schemaVersion: 2,
        profiles: [
          {
            id: 'openai',
            label: 'OpenAI',
            kind: 'preset',
            presetId: 'openai',
            baseURL: 'https://api.openai.com/v1',
            apiKeySource: 'env',
            apiKeyEnv: 'OPENAI_API_KEY',
            encryptedApiKey: '',
            models: [
              { slug: 'gpt-5.1', name: 'GPT-5.1', enabled: true },
              { slug: 'gpt-5.1-codex-max', name: 'GPT-5.1 Codex Max', enabled: true },
              { slug: 'gpt-5.2', name: 'GPT-5.2', enabled: true },
              { slug: 'gpt-5.3-codex', name: 'GPT-5.3 Codex', enabled: true },
              { slug: 'gpt-5.3-codex-spark', name: 'GPT-5.3 Codex Spark', enabled: true },
              { slug: 'gpt-5.4-mini', name: 'GPT-5.4 Mini', enabled: true },
              { slug: 'gpt-5.5', name: 'GPT-5.5', enabled: true },
            ],
            temperature: 0.7,
            isEnabled: true,
            authMode: 'oauth',
            activeOauthAccountRef: 'oauth-openai',
            useOauth: true,
            oauthTokenRef: 'oauth-openai',
          },
        ],
      })
      const providerStore = await loadProviderStore()

      expect(providerStore.list()[0]?.models.map((model) => model.slug)).toEqual([
        'gpt-5.3-codex-spark',
        'gpt-5.4-mini',
        'gpt-5.5',
      ])
      // Idempotent fast path: the persisted cleanup does not keep rewriting.
      expect(providerStore.list()[0]?.models.map((model) => model.slug)).toEqual([
        'gpt-5.3-codex-spark',
        'gpt-5.4-mini',
        'gpt-5.5',
      ])
    })

    it('does not apply the OAuth cleanup to OpenAI API-key profiles', async () => {
      ;(global as any).__setStoreRaw?.({
        schemaVersion: 2,
        profiles: [
          {
            id: 'openai',
            label: 'OpenAI',
            kind: 'preset',
            presetId: 'openai',
            baseURL: 'https://api.openai.com/v1',
            apiKeySource: 'manual',
            encryptedApiKey: '',
            models: [{ slug: 'gpt-5.1', name: 'GPT-5.1', enabled: true }],
            temperature: 0.7,
            isEnabled: true,
            authMode: 'api_key',
            useOauth: false,
          },
        ],
      })
      const providerStore = await loadProviderStore()

      expect(providerStore.list()[0]?.models.map((model) => model.slug)).toEqual([
        'gpt-5.1',
      ])
    })
  })

  describe('getDefaultLLM', () => {
    it('returns null when no profile isEnabled', async () => {
      const { providerStore } = await import('./provider-store')
      // assume harness exposes a setter helper, otherwise add+remove via API
      providerStore.add({
        id: 'p1',
        label: 'P1',
        kind: 'custom',
        baseURL: 'https://x',
        apiKeySource: 'manual',
        apiKey: 'sk-test',
        models: [{ slug: 'm', name: 'm', enabled: true }],
        temperature: 0.7,
        isEnabled: false,
      })
      expect(providerStore.getDefaultLLM()).toBeNull()
    })

    it('returns first enabled provider first enabled model', async () => {
      const { providerStore } = await import('./provider-store')
      providerStore.add({
        id: 'p1', label: 'P1', kind: 'custom', baseURL: 'u1', apiKeySource: 'manual', apiKey: 'k1',
        models: [
          { slug: 'm1a', name: 'm1a', enabled: false },
          { slug: 'm1b', name: 'm1b', enabled: true },
        ],
        temperature: 0.7, isEnabled: true,
      })
      providerStore.add({
        id: 'p2', label: 'P2', kind: 'custom', baseURL: 'u2', apiKeySource: 'manual', apiKey: 'k2',
        models: [{ slug: 'm2', name: 'm2', enabled: true }],
        temperature: 0.7, isEnabled: true,
      })
      const sel = providerStore.getDefaultLLM()
      expect(sel?.provider.id).toBe('p1')
      expect(sel?.model.slug).toBe('m1b')
    })
  })

  describe('ProviderStore.routing', () => {
    it('returns a minimal default RouterConfig v2 when not yet set', async () => {
      const providerStore = await loadProviderStore()
      const cfg = providerStore.getRoutingConfig()
      expect(cfg.schemaVersion).toBe(2)
      expect(cfg.agents).toEqual({})
      expect(cfg.defaults.provider).toBeTruthy()
      expect(cfg.defaults.model).toBeTruthy()
    })

    it('migrates persisted v1 routing config to v2 and re-persists it', async () => {
      const providerStore = await loadProviderStore()
      testState.values.set('routing-config', {
        defaults: { provider: 'anthropic', model: 'claude-sonnet-4', temperature: 0.7 },
        routes: [
          {
            agent: 'writer',
            provider: 'anthropic',
            model: 'claude-opus-4',
            temperature: 0.8,
          },
        ],
      })

      const cfg = providerStore.getRoutingConfig()
      expect(cfg.schemaVersion).toBe(2)
      expect(cfg.agents.writer?.models).toEqual([
        expect.objectContaining({
          provider: 'anthropic',
          model: 'claude-opus-4',
          primary: true,
          tags: [],
          temperature: 0.8,
        }),
      ])

      const persisted = testState.values.get('routing-config') as RouterConfig
      expect(persisted.schemaVersion).toBe(2)
      expect((persisted as any).routes).toBeUndefined()
      expect(providerStore.getRoutingConfig()).toEqual(persisted)
    })

    it('persists and round-trips a full RouterConfig v2', async () => {
      const providerStore = await loadProviderStore()
      const cfg: RouterConfig = {
        schemaVersion: 2,
        agents: {
          writer: {
            models: [
              {
                id: 'writer-primary',
                provider: 'anthropic',
                model: 'claude-opus-4',
                primary: true,
                tags: [],
                temperature: 0.8,
              },
            ],
          },
        },
        defaults: { provider: 'anthropic', model: 'claude-sonnet-4', temperature: 0.7 },
        proseModelClass: 'opus',
        allowStyleClassMixing: false,
      }
      providerStore.setRoutingConfig(cfg)
      const back = providerStore.getRoutingConfig()
      expect(back.agents.writer?.models).toHaveLength(1)
      expect(back.agents.writer?.models[0]?.model).toBe('claude-opus-4')
    })

    it('rejects an invalid RouterConfig payload (parse error)', async () => {
      const providerStore = await loadProviderStore()
      expect(() => providerStore.setRoutingConfig({} as any)).toThrow()
    })

    // Regression: saveProfiles used `store.store = { schemaVersion, profiles }`,
    // which replaces the ENTIRE persisted document and so silently deleted the
    // sibling `routing-config` key. Any provider write (add / removeModel /
    // setEnabled / writeLastTest) wiped the whole router config — on the next
    // read getRoutingConfig() saw raw=undefined and handed back an empty
    // default (agents:{}). User repro: bind a model to Reviser, delete that
    // provider's models, reopen Router page → all routes gone.
    it('keeps the routing config after a provider write (no store clobber)', async () => {
      const providerStore = await loadProviderStore()
      providerStore.setRoutingConfig({
        schemaVersion: 2,
        agents: {
          reviser: {
            models: [
              {
                id: 'reviser-primary',
                provider: 'anthropic',
                model: 'claude-opus-4',
                primary: true,
                tags: [],
                temperature: 0.7,
              },
            ],
          },
        },
        defaults: { provider: 'anthropic', model: 'claude-sonnet-4', temperature: 0.7 },
        allowStyleClassMixing: false,
      })

      // The exact user flow: a provider gets edited (here: delete its model).
      providerStore.add(makeProfile())
      providerStore.removeModel('provider-1', 'test-model')

      const cfg = providerStore.getRoutingConfig()
      expect(cfg.agents.reviser?.models).toHaveLength(1)
      expect(cfg.agents.reviser?.models?.[0]?.model).toBe('claude-opus-4')
    })

    it('keeps the routing config across the v0 → v1 profile migration', async () => {
      ;(global as any).__setStoreRaw?.({
        // v0-shaped profile triggers the migration path in loadProfiles()
        profiles: [
          {
            id: 'p1',
            label: 'P1',
            baseURL: 'https://x/v1',
            encryptedApiKey: 'E',
            defaultModel: 'm',
            temperature: 0.7,
            isActive: true,
          },
        ],
        'routing-config': {
          schemaVersion: 2,
          agents: {
            writer: {
              models: [
                {
                  id: 'w1',
                  provider: 'anthropic',
                  model: 'claude-opus-4',
                  primary: true,
                  tags: [],
                  temperature: 0.8,
                },
              ],
            },
          },
          defaults: { provider: 'anthropic', model: 'claude-sonnet-4', temperature: 0.7 },
          allowStyleClassMixing: false,
        },
      })
      const providerStore = await loadProviderStore()

      // First read migrates profiles v0 → v1 (the path that did store.store = …).
      providerStore.list()

      const cfg = providerStore.getRoutingConfig()
      expect(cfg.agents.writer?.models?.[0]?.model).toBe('claude-opus-4')
    })
  })

  describe('P9 authMode / activeOauthAccountRef migration', () => {
    it('migrates legacy useOauth+oauthTokenRef to canonical auth fields', async () => {
      ;(global as any).__setStoreRaw?.({
        schemaVersion: 1,
        profiles: [
          {
            id: 'oauth-legacy',
            label: 'OpenAI',
            kind: 'preset',
            presetId: 'openai',
            baseURL: 'https://api.openai.com/v1',
            apiKeySource: 'manual',
            encryptedApiKey: '',
            models: [{ slug: 'gpt-5', name: 'GPT-5', enabled: true, capabilities: [] }],
            temperature: 0.7,
            isEnabled: true,
            useOauth: true,
            oauthTokenRef: 'oauth-ref-1',
          },
        ],
      })
      const providerStore = await loadProviderStore()
      const [profile] = providerStore.list()
      expect(profile?.authMode).toBe('oauth')
      expect(profile?.activeOauthAccountRef).toBe('oauth-ref-1')
      expect(profile?.useOauth).toBe(true)
      expect(profile?.oauthTokenRef).toBe('oauth-ref-1')
    })

    it('auth migration is idempotent across reloads', async () => {
      ;(global as any).__setStoreRaw?.({
        schemaVersion: 1,
        profiles: [
          {
            id: 'oauth-legacy-2',
            label: 'OpenAI',
            kind: 'preset',
            presetId: 'openai',
            baseURL: 'https://api.openai.com/v1',
            apiKeySource: 'manual',
            encryptedApiKey: '',
            models: [{ slug: 'gpt-5', name: 'GPT-5', enabled: true, capabilities: [] }],
            temperature: 0.7,
            isEnabled: true,
            useOauth: true,
            oauthTokenRef: 'oauth-ref-2',
          },
        ],
      })
      const providerStore = await loadProviderStore()
      const first = providerStore.list()[0]
      const second = providerStore.list()[0]
      expect(second).toEqual(first)
      expect(second?.authMode).toBe('oauth')
      expect(second?.activeOauthAccountRef).toBe('oauth-ref-2')
    })

    it('api-key profiles get authMode api_key without inventing an oauth ref', async () => {
      ;(global as any).__setStoreRaw?.({
        schemaVersion: 1,
        profiles: [
          {
            id: 'api-key-only',
            label: 'DeepSeek',
            kind: 'preset',
            presetId: 'deepseek',
            baseURL: 'https://api.deepseek.com/v1',
            apiKeySource: 'manual',
            encryptedApiKey: Buffer.from('enc:sk').toString('base64'),
            models: [{ slug: 'deepseek-chat', name: 'DeepSeek', enabled: true, capabilities: [] }],
            temperature: 0.7,
            isEnabled: true,
          },
        ],
      })
      const providerStore = await loadProviderStore()
      const [profile] = providerStore.list()
      expect(profile?.authMode).toBe('api_key')
      expect(profile?.useOauth).toBe(false)
      expect(profile?.activeOauthAccountRef).toBeUndefined()
      expect(profile?.oauthTokenRef).toBeUndefined()
    })

    it('update: legacy UI oauth→api_key patch is exactly {useOauth:false}', async () => {
      const providerStore = await loadProviderStore()
      providerStore.add({
        id: 'ui-oauth-1',
        label: 'OpenAI',
        kind: 'preset',
        presetId: 'openai',
        baseURL: 'https://api.openai.com/v1',
        apiKeySource: 'manual',
        apiKey: '',
        models: [{ slug: 'gpt-5', name: 'GPT-5', enabled: true, capabilities: [] }],
        temperature: 0.7,
        isEnabled: true,
        authMode: 'oauth',
        activeOauthAccountRef: 'ref-ui-1',
        useOauth: true,
        oauthTokenRef: 'ref-ui-1',
      })
      // ProviderConnectionForm line 166: sends ONLY {useOauth}.
      providerStore.update('ui-oauth-1', { useOauth: false })
      const stored = providerStore.listWithKeys().find((p) => p.id === 'ui-oauth-1')
      expect(stored?.authMode).toBe('api_key')
      expect(stored?.useOauth).toBe(false)
      // Account ref may remain selected/inactive after disconnect toggle.
      expect(stored?.activeOauthAccountRef).toBe('ref-ui-1')
      expect(stored?.oauthTokenRef).toBe('ref-ui-1')
    })

    it('update: legacy UI api_key→oauth patch is exactly {useOauth:true} re-enabling existing ref', async () => {
      const providerStore = await loadProviderStore()
      providerStore.add({
        id: 'ui-apikey-1',
        label: 'OpenAI',
        kind: 'preset',
        presetId: 'openai',
        baseURL: 'https://api.openai.com/v1',
        apiKeySource: 'manual',
        apiKey: 'sk-test',
        models: [{ slug: 'gpt-5', name: 'GPT-5', enabled: true, capabilities: [] }],
        temperature: 0.7,
        isEnabled: true,
        authMode: 'api_key',
        useOauth: false,
        activeOauthAccountRef: 'ref-ui-2',
        oauthTokenRef: 'ref-ui-2',
      })
      providerStore.update('ui-apikey-1', { useOauth: true })
      const stored = providerStore.listWithKeys().find((p) => p.id === 'ui-apikey-1')
      expect(stored?.authMode).toBe('oauth')
      expect(stored?.useOauth).toBe(true)
      expect(stored?.activeOauthAccountRef).toBe('ref-ui-2')
      expect(stored?.oauthTokenRef).toBe('ref-ui-2')
    })

    it('update: explicit legacy oauthTokenRef set translates to activeOauthAccountRef when canonical absent', async () => {
      const providerStore = await loadProviderStore()
      providerStore.add({
        id: 'ui-ref-set',
        label: 'OpenAI',
        kind: 'preset',
        presetId: 'openai',
        baseURL: 'https://api.openai.com/v1',
        apiKeySource: 'manual',
        apiKey: '',
        models: [{ slug: 'gpt-5', name: 'GPT-5', enabled: true, capabilities: [] }],
        temperature: 0.7,
        isEnabled: true,
        authMode: 'oauth',
        useOauth: true,
        activeOauthAccountRef: 'ref-old',
        oauthTokenRef: 'ref-old',
      })
      providerStore.update('ui-ref-set', { oauthTokenRef: 'ref-new' } as Partial<ProviderProfile>)
      const stored = providerStore.listWithKeys().find((p) => p.id === 'ui-ref-set')
      expect(stored?.activeOauthAccountRef).toBe('ref-new')
      expect(stored?.oauthTokenRef).toBe('ref-new')
    })

    it('disconnectOauth fail-closed: clears refs, disables provider, keeps authMode oauth; no API-key fallback', async () => {
      const providerStore = await loadProviderStore()
      providerStore.add({
        id: 'disc-1',
        label: 'OpenAI',
        kind: 'preset',
        presetId: 'openai',
        baseURL: 'https://api.openai.com/v1',
        apiKeySource: 'manual',
        apiKey: 'sk-still-there',
        models: [{ slug: 'gpt-5', name: 'GPT-5', enabled: true, capabilities: [] }],
        temperature: 0.7,
        isEnabled: true,
        authMode: 'oauth',
        useOauth: true,
        activeOauthAccountRef: 'ref-active',
        oauthTokenRef: 'ref-active',
      })
      const out = providerStore.disconnectOauth('disc-1')
      expect(out.authMode).toBe('oauth')
      expect(out.useOauth).toBe(true)
      expect(out.isEnabled).toBe(false)
      expect(out.activeOauthAccountRef).toBeUndefined()
      expect(out.oauthTokenRef).toBeUndefined()
      expect(out.apiKey).toBe('***')
      const { resolveConnectionAuth } = await import('./adapter/connection-auth')
      expect(() =>
        resolveConnectionAuth(
          { ...out, apiKey: 'sk-still-there' },
          {
            get: () => ({ refresh: 'r', access: 'a', expires: 1 }),
          } as never,
        ),
      ).toThrow(/ProviderDisabled|AuthDisconnected/)
    })
  })
})
