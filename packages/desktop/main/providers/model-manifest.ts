/**
 * Versioned model metadata manifest (Task 1B).
 * Explicit checked-in rows — bump MODEL_MANIFEST_VERSION when contents change.
 * Metadata enrichment / fallback only — never a second runtime registry.
 *
 * Registry-backed OAuth fallback merges:
 *   pinned pi-ai registry IDs (getModels) ∪ manifest metadata ∪ profile models
 * Account-aware OpenAI, Anthropic, and Antigravity catalogs bypass that union.
 */
import { getModels } from '@earendil-works/pi-ai'
import type { ModelDescriptor } from '../../shared/catalog-types'
import type { ProviderTransportId } from '../../shared/provider-ids'
import type { ReasoningEffort } from '../../shared/session'
import { openaiCodexFallbackDescriptors } from './oauth-model-catalog'

/** Bump when MODEL_MANIFEST rows change. */
export const MODEL_MANIFEST_VERSION = 5 as const

interface ManifestRow {
  readonly provider: string
  readonly slug: string
  readonly displayName: string
  readonly transport: ProviderTransportId
  readonly contextWindow?: number
  readonly maxOutput?: number
  readonly reasoning?: boolean
  readonly reasoningEfforts?: readonly ReasoningEffort[]
  readonly adaptiveThinking?: boolean
  readonly modalities?: ModelDescriptor['modalities']
  readonly capabilities?: readonly string[]
}

/**
 * Explicit checked-in metadata (not derived live from PRESET_CATALOG at runtime).
 * Seed values match current preset defaults; edit rows + version together.
 */
export const MODEL_MANIFEST: readonly ManifestRow[] = [
  {
    provider: 'openai',
    slug: 'gpt-5',
    displayName: 'GPT-5',
    transport: 'openai-responses',
    contextWindow: 400000,
    reasoning: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    capabilities: ['CTX:400K', '推理', '工具', '视觉'],
  },
  {
    provider: 'openai',
    slug: 'gpt-5-mini',
    displayName: 'GPT-5 mini',
    transport: 'openai-responses',
    contextWindow: 400000,
    reasoning: true,
    modalities: { input: ['text'], output: ['text'] },
    capabilities: ['CTX:400K', '工具'],
  },
  {
    provider: 'anthropic',
    slug: 'claude-opus-5',
    displayName: 'Claude Opus 5',
    transport: 'anthropic-messages',
    contextWindow: 1000000,
    maxOutput: 128000,
    reasoning: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    adaptiveThinking: true,
    modalities: { input: ['text', 'image', 'pdf'], output: ['text'] },
    capabilities: ['CTX:1M', '推理', '自适应', '工具', '视觉', 'PDF'],
  },
  {
    provider: 'anthropic',
    slug: 'claude-fable-5',
    displayName: 'Claude Fable 5',
    transport: 'anthropic-messages',
    contextWindow: 1000000,
    maxOutput: 128000,
    reasoning: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    adaptiveThinking: true,
    modalities: { input: ['text', 'image', 'pdf'], output: ['text'] },
    capabilities: ['CTX:1M', '推理', '自适应', '工具', '视觉', 'PDF'],
  },
  {
    provider: 'anthropic',
    slug: 'claude-sonnet-5',
    displayName: 'Claude Sonnet 5',
    transport: 'anthropic-messages',
    contextWindow: 1000000,
    maxOutput: 128000,
    reasoning: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    adaptiveThinking: true,
    modalities: { input: ['text', 'image', 'pdf'], output: ['text'] },
    capabilities: ['CTX:1M', '推理', '自适应', '工具', '视觉', 'PDF'],
  },
  {
    provider: 'anthropic',
    slug: 'claude-opus-4-8',
    displayName: 'Claude Opus 4.8',
    transport: 'anthropic-messages',
    contextWindow: 1000000,
    maxOutput: 128000,
    reasoning: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    adaptiveThinking: true,
    modalities: { input: ['text', 'image', 'pdf'], output: ['text'] },
    capabilities: ['CTX:1M', '推理', '自适应', '工具', '视觉', 'PDF'],
  },
  {
    provider: 'anthropic',
    slug: 'claude-opus-4-7',
    displayName: 'Claude Opus 4.7',
    transport: 'anthropic-messages',
    contextWindow: 200000,
    reasoning: true,
    reasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    adaptiveThinking: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    capabilities: ['CTX:200K', '推理', '视觉'],
  },
  {
    provider: 'anthropic',
    slug: 'claude-sonnet-4-6',
    displayName: 'Claude Sonnet 4.6',
    transport: 'anthropic-messages',
    contextWindow: 200000,
    reasoning: true,
    reasoningEfforts: ['low', 'medium', 'high', 'max'],
    adaptiveThinking: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    capabilities: ['CTX:200K', '推理', '视觉'],
  },
  {
    provider: 'anthropic',
    slug: 'claude-haiku-4-5',
    displayName: 'Claude Haiku 4.5',
    transport: 'anthropic-messages',
    contextWindow: 200000,
    modalities: { input: ['text'], output: ['text'] },
    capabilities: ['CTX:200K', '工具'],
  },
  {
    provider: 'xai',
    slug: 'grok-4.20-multi-agent',
    displayName: 'Grok 4.20 Multi-Agent',
    transport: 'openai-responses',
    contextWindow: 1000000,
    reasoning: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    capabilities: ['CTX:1M', '推理', '工具', '视觉', '多智能体'],
  },
  {
    provider: 'xai',
    slug: 'grok-4.5',
    displayName: 'Grok 4.5',
    transport: 'openai-responses',
    contextWindow: 500000,
    reasoning: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    capabilities: ['CTX:500K', '推理', '工具', '视觉'],
  },
  {
    provider: 'xai',
    slug: 'grok-3',
    displayName: 'Grok 3',
    transport: 'openai-responses',
    contextWindow: 131072,
    modalities: { input: ['text'], output: ['text'] },
    capabilities: ['CTX:131K'],
  },
  {
    provider: 'antigravity',
    slug: 'gemini-2.5-pro',
    displayName: 'Gemini 2.5 Pro',
    transport: 'google-gemini-cli',
    contextWindow: 1048576,
    modalities: { input: ['text'], output: ['text'] },
    capabilities: ['CTX:1M'],
  },
  {
    provider: 'antigravity',
    slug: 'gemini-3.6-flash-low',
    displayName: 'Gemini 3.6 Flash (Low)',
    transport: 'google-gemini-cli',
    contextWindow: 1048576,
    maxOutput: 65536,
    reasoning: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    capabilities: ['CTX:1M', '推理', '工具', '视觉'],
  },
  {
    provider: 'antigravity',
    slug: 'gemini-3.6-flash-medium',
    displayName: 'Gemini 3.6 Flash (Medium)',
    transport: 'google-gemini-cli',
    contextWindow: 1048576,
    maxOutput: 65536,
    reasoning: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    capabilities: ['CTX:1M', '推理', '工具', '视觉'],
  },
  {
    provider: 'antigravity',
    slug: 'gemini-3.6-flash-high',
    displayName: 'Gemini 3.6 Flash (High)',
    transport: 'google-gemini-cli',
    contextWindow: 1048576,
    maxOutput: 65536,
    reasoning: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    capabilities: ['CTX:1M', '推理', '工具', '视觉'],
  },
  {
    provider: 'antigravity',
    slug: 'gemini-3.5-flash-extra-low',
    displayName: 'Gemini 3.5 Flash (Low)',
    transport: 'google-gemini-cli',
    contextWindow: 1048576,
    maxOutput: 65536,
    reasoning: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    capabilities: ['CTX:1M', '推理', '工具', '视觉'],
  },
  {
    provider: 'antigravity',
    slug: 'gemini-3.5-flash-low',
    displayName: 'Gemini 3.5 Flash (Medium)',
    transport: 'google-gemini-cli',
    contextWindow: 1048576,
    maxOutput: 65536,
    reasoning: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    capabilities: ['CTX:1M', '推理', '工具', '视觉'],
  },
  {
    provider: 'antigravity',
    slug: 'gemini-3-flash-agent',
    displayName: 'Gemini 3.5 Flash (High)',
    transport: 'google-gemini-cli',
    contextWindow: 1048576,
    maxOutput: 65536,
    reasoning: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    capabilities: ['CTX:1M', '推理', '工具', '视觉'],
  },
  {
    provider: 'antigravity',
    slug: 'gemini-3.1-pro-low',
    displayName: 'Gemini 3.1 Pro (Low)',
    transport: 'google-gemini-cli',
    contextWindow: 1048576,
    maxOutput: 65535,
    reasoning: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    capabilities: ['CTX:1M', '推理', '工具', '视觉'],
  },
  {
    provider: 'antigravity',
    slug: 'gemini-pro-agent',
    displayName: 'Gemini 3.1 Pro (High)',
    transport: 'google-gemini-cli',
    contextWindow: 1048576,
    maxOutput: 65535,
    reasoning: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    capabilities: ['CTX:1M', '推理', '工具', '视觉'],
  },
  {
    provider: 'antigravity',
    slug: 'claude-sonnet-4-6',
    displayName: 'Claude Sonnet 4.6 (Thinking)',
    transport: 'google-gemini-cli',
    contextWindow: 200000,
    maxOutput: 64000,
    reasoning: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    capabilities: ['CTX:200K', '推理', '工具', '视觉'],
  },
  {
    provider: 'antigravity',
    slug: 'claude-opus-4-6-thinking',
    displayName: 'Claude Opus 4.6 (Thinking)',
    transport: 'google-gemini-cli',
    contextWindow: 250000,
    maxOutput: 64000,
    reasoning: true,
    modalities: { input: ['text', 'image'], output: ['text'] },
    capabilities: ['CTX:250K', '推理', '工具', '视觉'],
  },
  {
    provider: 'antigravity',
    slug: 'gpt-oss-120b-medium',
    displayName: 'GPT-OSS 120B (Medium)',
    transport: 'google-gemini-cli',
    contextWindow: 131072,
    maxOutput: 32768,
    reasoning: true,
    modalities: { input: ['text'], output: ['text'] },
    capabilities: ['CTX:131K', '推理', '工具'],
  },
] as const

/**
 * Map Muses preset id → pi-ai KnownProvider registry key (pinned 0.74.2).
 * Registry-backed OAuth fallback only — no second registry install.
 * - openai OAuth → openai-codex
 * - Anthropic and Antigravity are account-aware and deliberately have no
 *   fixed registry key
 */
export function piRegistryKeyForPreset(presetId: string): string | undefined {
  switch (presetId) {
    case 'openai':
      return 'openai-codex'
    case 'anthropic':
      return undefined
    case 'xai':
      return 'xai'
    case 'antigravity':
      return undefined
    default:
      return undefined
  }
}

function rowToDescriptor(row: ManifestRow, source: ModelDescriptor['source']): ModelDescriptor {
  return {
    provider: row.provider,
    slug: row.slug,
    displayName: row.displayName,
    transport: row.transport,
    ...(row.contextWindow !== undefined ? { contextWindow: row.contextWindow } : {}),
    ...(row.maxOutput !== undefined ? { maxOutput: row.maxOutput } : {}),
    ...(row.reasoning !== undefined ? { reasoning: row.reasoning } : {}),
    ...(row.reasoningEfforts ? { reasoningEfforts: [...row.reasoningEfforts] } : {}),
    ...(row.adaptiveThinking !== undefined
      ? { adaptiveThinking: row.adaptiveThinking }
      : {}),
    ...(row.modalities ? { modalities: row.modalities } : {}),
    ...(row.capabilities ? { capabilities: [...row.capabilities] } : {}),
    metadataStatus: 'complete',
    source,
  }
}

export function listManifestDescriptors(providerId: string): ModelDescriptor[] {
  return MODEL_MANIFEST.filter((row) => row.provider === providerId).map((row) =>
    rowToDescriptor(row, 'manifest'),
  )
}

export function manifestFallbackDescriptors(providerId: string): ModelDescriptor[] {
  return listManifestDescriptors(providerId)
}

/**
 * Live IDs are the exact available **set**. Enrich matching IDs from the
 * manifest; never append a manifest-only model that live did not return.
 * Duplicate live IDs are collapsed (first-seen order) so the catalog is a set.
 */
export function enrichLiveModels(
  providerId: string,
  liveSlugs: readonly string[],
  transport: ProviderTransportId,
): ModelDescriptor[] {
  const bySlug = new Map(
    MODEL_MANIFEST.filter((row) => row.provider === providerId).map((row) => [row.slug, row]),
  )
  const seen = new Set<string>()
  const uniqueSlugs: string[] = []
  for (const slug of liveSlugs) {
    if (seen.has(slug)) continue
    seen.add(slug)
    uniqueSlugs.push(slug)
  }
  return uniqueSlugs.map((slug) => {
    const row = bySlug.get(slug)
    if (row) {
      return {
        ...rowToDescriptor(row, 'live'),
        transport,
        source: 'live' as const,
        metadataStatus: 'complete' as const,
      }
    }
    return {
      provider: providerId,
      slug,
      displayName: slug,
      transport,
      metadataStatus: 'partial' as const,
      source: 'live' as const,
    }
  })
}

/**
 * Preserve the exact upstream model set while preferring Models API metadata
 * over the checked-in manifest. The manifest only fills fields omitted by an
 * older endpoint/account response; it never adds an unavailable model.
 */
export function enrichLiveDescriptors(
  providerId: string,
  liveDescriptors: readonly ModelDescriptor[],
  transport: ProviderTransportId,
): ModelDescriptor[] {
  const fallbackBySlug = new Map(
    listManifestDescriptors(providerId).map((descriptor) => [descriptor.slug, descriptor]),
  )
  const seen = new Set<string>()
  const enriched: ModelDescriptor[] = []

  for (const live of liveDescriptors) {
    if (seen.has(live.slug)) continue
    seen.add(live.slug)
    const fallback = fallbackBySlug.get(live.slug)
    const displayName =
      live.displayName && live.displayName !== live.slug
        ? live.displayName
        : fallback?.displayName ?? live.slug
    const contextWindow = live.contextWindow ?? fallback?.contextWindow
    const maxOutput = live.maxOutput ?? fallback?.maxOutput
    const reasoning = live.reasoning ?? fallback?.reasoning
    const reasoningEfforts = live.reasoningEfforts ?? fallback?.reasoningEfforts
    const adaptiveThinking = live.adaptiveThinking ?? fallback?.adaptiveThinking
    const modalities = live.modalities ?? fallback?.modalities
    const capabilities = live.capabilities ?? fallback?.capabilities
    enriched.push({
      provider: providerId,
      slug: live.slug,
      displayName,
      transport,
      ...(contextWindow !== undefined ? { contextWindow } : {}),
      ...(maxOutput !== undefined ? { maxOutput } : {}),
      ...(reasoning !== undefined ? { reasoning } : {}),
      ...(reasoningEfforts ? { reasoningEfforts: [...reasoningEfforts] } : {}),
      ...(adaptiveThinking !== undefined ? { adaptiveThinking } : {}),
      ...(modalities ? { modalities } : {}),
      ...(capabilities ? { capabilities: [...capabilities] } : {}),
      metadataStatus:
        live.metadataStatus === 'complete' || fallback ? 'complete' : 'partial',
      source: 'live',
    })
  }
  return enriched
}

/** Read pinned pi-ai registry model IDs without installing a second registry. */
export function listPinnedRegistrySlugs(registryKey: string): string[] {
  try {
    const models = getModels(registryKey as Parameters<typeof getModels>[0])
    return models
      .map((m) => m.id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
  } catch {
    return []
  }
}

/**
 * Registry-backed OAuth fallback: pinned registry ∪ versioned manifest ∪
 * profile models. Account-aware providers are deliberately excluded from
 * generic registry ownership; this helper returns only their controlled
 * fallback if called defensively.
 */
export function registryManifestCatalog(
  providerId: string,
  transport: ProviderTransportId,
  profileModels?: ReadonlyArray<{
    slug: string
    name: string
    enabled: boolean
    capabilities?: readonly string[]
  }>,
  options?: {
    /** Override pi registry key; default from piRegistryKeyForPreset(providerId). */
    readonly registryKey?: string
  },
): ModelDescriptor[] {
  if (providerId === 'openai') {
    const enabledProfiles = new Map(
      (profileModels ?? []).filter((model) => model.enabled).map((model) => [model.slug, model]),
    )
    return openaiCodexFallbackDescriptors().map((descriptor) => {
      const profile = enabledProfiles.get(descriptor.slug)
      return {
        ...descriptor,
        ...(profile?.name ? { displayName: profile.name } : {}),
        ...(profile?.capabilities ? { capabilities: [...profile.capabilities] } : {}),
      }
    })
  }

  const manifestBySlug = new Map(
    MODEL_MANIFEST.filter((r) => r.provider === providerId).map((r) => [r.slug, r]),
  )
  const profileBySlug = new Map(
    (profileModels ?? []).filter((m) => m.enabled).map((m) => [m.slug, m]),
  )

  const registryKey = options?.registryKey ?? piRegistryKeyForPreset(providerId)
  const registrySlugs = registryKey ? listPinnedRegistrySlugs(registryKey) : []

  const orderedSlugs: string[] = []
  const seen = new Set<string>()
  const push = (slug: string) => {
    if (seen.has(slug)) return
    seen.add(slug)
    orderedSlugs.push(slug)
  }

  // 1) Enabled profile models first (user selection)
  for (const m of profileModels ?? []) {
    if (m.enabled) push(m.slug)
  }
  // 2) Pinned registry IDs (may include registry-only models)
  for (const slug of registrySlugs) push(slug)
  // 3) Manifest fill
  for (const row of MODEL_MANIFEST) {
    if (row.provider === providerId) push(row.slug)
  }

  return orderedSlugs.map((slug) => {
    const row = manifestBySlug.get(slug)
    const profile = profileBySlug.get(slug)
    if (row) {
      return {
        ...rowToDescriptor(row, 'registry'),
        transport,
        source: 'registry' as const,
        displayName: profile?.name || row.displayName,
        ...(profile?.capabilities ? { capabilities: profile.capabilities } : {}),
        metadataStatus: 'complete' as const,
      }
    }
    // Registry-only or profile-only: partial, no invented reasoning.
    return {
      provider: providerId,
      slug,
      displayName: profile?.name ?? slug,
      transport,
      metadataStatus: 'partial' as const,
      source: 'registry' as const,
      ...(profile?.capabilities ? { capabilities: profile.capabilities } : {}),
    }
  })
}
