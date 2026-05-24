import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderProfile } from '../../shared/ipc-contract'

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

function makeProfile(overrides: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    id: 'provider-1',
    label: 'Provider 1',
    baseURL: 'https://example.test/v1',
    apiKey: 'secret-key-1',
    defaultModel: 'test-model',
    temperature: 0.7,
    isActive: false,
    ...overrides,
  }
}

async function loadProviderStore() {
  const module = await import('./provider-store')
  return module.providerStore
}

describe('providerStore', () => {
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

  it('setActive leaves exactly one profile active', async () => {
    const providerStore = await loadProviderStore()

    providerStore.add(makeProfile({ id: 'provider-1', isActive: true }))
    providerStore.add(
      makeProfile({
        id: 'provider-2',
        label: 'Provider 2',
        apiKey: 'secret-key-2',
        isActive: false,
      }),
    )
    providerStore.setActive('provider-2')

    const listed = providerStore.list()
    expect(listed.filter((profile) => profile.isActive)).toHaveLength(1)
    expect(listed.find((profile) => profile.id === 'provider-1')?.isActive).toBe(
      false,
    )
    expect(listed.find((profile) => profile.id === 'provider-2')?.isActive).toBe(
      true,
    )
  })

  it('setActive throws for a missing provider id', async () => {
    const providerStore = await loadProviderStore()

    providerStore.add(makeProfile())

    expect(() => providerStore.setActive('missing')).toThrow(
      'ProviderStore: provider not found: missing',
    )
  })

  it('getActive returns the active profile with decrypted apiKey or null', async () => {
    const providerStore = await loadProviderStore()

    expect(providerStore.getActive()).toBeNull()

    providerStore.add(makeProfile({ isActive: true }))

    expect(providerStore.getActive()).toEqual(makeProfile({ isActive: true }))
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
      'ProviderStore: failed to decrypt apiKey for provider provider-1',
    )
    expect((caught as Error).message).not.toContain('secret-key-1')
  })
})
