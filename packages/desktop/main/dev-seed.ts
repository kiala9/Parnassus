/**
 * Dev-only test-provider seeding.
 *
 * On Electron main startup, if `<repo-root>/test-fixtures/provider.local.json`
 * exists, read it and seed a ProviderProfile into the encrypted ProviderStore.
 * Idempotent: if a profile with the same `id` is already in store, skip seed.
 *
 * The repo-root `test-fixtures/` directory is fully gitignored. In production
 * builds the file is absent so the seed no-ops naturally — no env-var gating
 * needed.
 *
 * See docs/dev/test-fixtures.md for full setup instructions.
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ProviderProfile } from '../shared/ipc-contract'
import { providerStore } from './providers/provider-store'

const here = dirname(fileURLToPath(import.meta.url))
// dist/main/dev-seed.js → up four levels lands at repo root.
// (dist/main → dist → packages/desktop → packages → <repo-root>)
const FIXTURE_PATH = join(here, '..', '..', '..', '..', 'test-fixtures', 'provider.local.json')

export function maybeSeedTestProvider(): void {
  if (!existsSync(FIXTURE_PATH)) return
  let profile: ProviderProfile
  try {
    const raw = readFileSync(FIXTURE_PATH, 'utf8')
    profile = JSON.parse(raw) as ProviderProfile
  } catch (err) {
    console.error('[dev-seed] failed to parse fixture:', err)
    return
  }
  if (!profile.id || !profile.apiKey || profile.apiKey.startsWith('REPLACE_')) {
    console.warn('[dev-seed] fixture has missing/placeholder fields, skipping')
    return
  }
  const existing = providerStore.list().find((p) => p.id === profile.id)
  if (existing) {
    if (profile.isEnabled && !existing.isEnabled) {
      providerStore.setEnabled(profile.id, true)
      console.log(`[dev-seed] provider ${profile.id} already present, re-activated`)
    }
    return
  }
  try {
    providerStore.add(profile)
    if (profile.isEnabled) providerStore.setEnabled(profile.id, true)
    console.log(`[dev-seed] seeded provider ${profile.id} from test fixture`)
  } catch (err) {
    console.error('[dev-seed] add failed:', err)
  }
}
