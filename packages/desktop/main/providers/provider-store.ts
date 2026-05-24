import { safeStorage } from 'electron'
import Store from 'electron-store'
import type { ProviderProfile } from '../../shared/ipc-contract'

const REDACTED_API_KEY = '***'

type StoredProfile = Omit<ProviderProfile, 'apiKey'> & {
  encryptedApiKey: string
}

interface ProviderStoreShape {
  profiles: StoredProfile[]
}

const store = new Store<ProviderStoreShape>({
  name: 'parnassus-providers',
  defaults: { profiles: [] },
})

function encryptApiKey(apiKey: string): string {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(
      'ProviderStore: safeStorage encryption not available on this platform',
    )
  }

  return safeStorage.encryptString(apiKey).toString('base64')
}

function decryptApiKey(profile: StoredProfile): string {
  try {
    return safeStorage.decryptString(
      Buffer.from(profile.encryptedApiKey, 'base64'),
    )
  } catch {
    throw new Error(
      `ProviderStore: failed to decrypt apiKey for provider ${profile.id}`,
    )
  }
}

function toStoredProfile(profile: ProviderProfile): StoredProfile {
  const { apiKey, ...profileWithoutApiKey } = profile

  return {
    ...profileWithoutApiKey,
    encryptedApiKey: encryptApiKey(apiKey),
  }
}

function toRedactedProfile(profile: StoredProfile): ProviderProfile {
  const { encryptedApiKey: _encryptedApiKey, ...profileWithoutApiKey } = profile

  return {
    ...profileWithoutApiKey,
    apiKey: REDACTED_API_KEY,
  }
}

function toDecryptedProfile(profile: StoredProfile): ProviderProfile {
  const { encryptedApiKey: _encryptedApiKey, ...profileWithoutApiKey } = profile

  return {
    ...profileWithoutApiKey,
    apiKey: decryptApiKey(profile),
  }
}

export const providerStore = {
  list(): ProviderProfile[] {
    return store.get('profiles').map(toRedactedProfile)
  },

  listWithKeys(): ProviderProfile[] {
    return store.get('profiles').map(toDecryptedProfile)
  },

  add(profile: ProviderProfile): ProviderProfile {
    const stored = toStoredProfile(profile)
    store.set('profiles', [...store.get('profiles'), stored])
    return toRedactedProfile(stored)
  },

  remove(id: string): void {
    store.set(
      'profiles',
      store.get('profiles').filter((profile) => profile.id !== id),
    )
  },

  setActive(id: string): void {
    const profiles = store.get('profiles')
    if (!profiles.some((profile) => profile.id === id)) {
      throw new Error(`ProviderStore: provider not found: ${id}`)
    }

    store.set(
      'profiles',
      profiles.map((profile) => ({
        ...profile,
        isActive: profile.id === id,
      })),
    )
  },

  getActive(): ProviderProfile | null {
    const active = store.get('profiles').find((profile) => profile.isActive)
    return active ? toDecryptedProfile(active) : null
  },
} as const
