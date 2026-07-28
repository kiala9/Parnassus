/**
 * OracleRunner — single desktop-main entry for slash / skill / sidebar / orchestrator.
 * Hard 10-minute rejecting timeout race (aborts provider fetch) + hosted xAI research client.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  OracleReportSchema,
  type OracleInput,
  type OracleReport,
  type OracleReportArtifact,
  type OracleSource,
} from '@muses/writing-contracts'
import { OracleAgent } from '@muses/writing-agents'
import { loadPrompt } from '@muses/writing-prompts'
import type { ProviderProfile } from '../../shared/ipc-contract'
import { resolveConnectionAuth } from '../providers/adapter/connection-auth'
import { adapterForProfile } from '../providers/adapter/registry'
import { XAI_OFFICIAL_BASE_URL } from '../providers/adapter/adapters'
import type { OauthStore } from '../oauth/oauth-store'
import {
  ORACLE_MULTI_AGENT_MODEL,
  resolveOracleResearchModel,
  isOracleOauthRetryCategory,
  runXaiResearch,
  type OracleProviderErrorCategory,
  type XaiResearchOutcome,
  type XaiResearchRequest,
} from './xai-research-client'

export const ORACLE_TIMEOUT_MS = 10 * 60 * 1000
export const ORACLE_DEFAULT_AGENT_COUNT = 4
/** Evidenced single-agent OAuth descriptor when profile.models is empty (#99422). */
export const ORACLE_OAUTH_DEFAULT_MODEL = 'grok-3'

export type OracleRouteKind =
  | 'explicit-routing'
  | 'xai-api-key'
  | 'xai-oauth'
  | 'global-offline'
  | 'none'

export interface OracleRoute {
  readonly kind: OracleRouteKind
  readonly profile: ProviderProfile
  readonly modelSlug: string
  readonly authMode: 'api_key' | 'oauth' | 'unknown'
  /** Expected capability of this route — not the final report researchMode. */
  readonly rail: 'xai-research' | 'offline'
  /** Bound OAuth account ref when authMode=oauth (for no-rotation guarantee). */
  readonly oauthAccountRef?: string
  /**
   * Resolved routing entry settings (#99819 / #100083).
   * Explicit agents.oracle → matched:true + ModelRoute settings (incl. retries/reasoningEffort).
   * Global defaults → matched:false + defaults provider/model/temperature;
   * maxTokens only when defaults.maxTokens is set (Router.fallback parity).
   */
  readonly matched: boolean
  readonly temperature: number
  readonly maxTokens?: number
  readonly retries?: { max: number; on: 'parse-error' | 'timeout' | 'rate-limit' | 'any' }
  readonly reasoningEffort?: import('@muses/writing-contracts').ReasoningEffort
}

export interface OracleRunnerDeps {
  readonly listProfiles: () => ProviderProfile[]
  readonly getRoutingOracle?: () =>
    | {
        provider?: string
        model?: string
        temperature?: number
        maxTokens?: number
        retries?: { max: number; on: 'parse-error' | 'timeout' | 'rate-limit' | 'any' }
        reasoningEffort?: import('@muses/writing-contracts').ReasoningEffort
      }
    | undefined
  /**
   * Composer / routing defaults for global-offline fallback.
   * Must NOT fall back to the first enabled profile when unavailable.
   */
  readonly getRoutingDefaults?: () =>
    | { provider: string; model: string; temperature?: number; maxTokens?: number }
    | undefined
  /**
   * Non-xAI offline rail: bind user model via PipelineHost AgentRuntime.execute.
   * Injected for tests; production wires from oracle-service.
   */
  readonly executeGeneric?: (
    req: import('@muses/writing-core').AgentRuntimeRequest,
  ) => Promise<import('@muses/writing-core').AgentRuntimeResult>
  readonly oauthStore?: OauthStore
  readonly loadSystemPrompt?: () => string
  readonly researchFn?: (req: XaiResearchRequest) => Promise<XaiResearchOutcome>
  readonly now?: () => number
  /** Override hard timeout (tests). Default ORACLE_TIMEOUT_MS. */
  readonly timeoutMs?: number
}

export interface OracleRunRequest {
  readonly input: OracleInput
  readonly consentAccepted: boolean
  readonly signal?: AbortSignal
}

export type OracleRunResult =
  | {
      readonly ok: true
      readonly report: OracleReport
      readonly artifact: OracleReportArtifact
      readonly route: OracleRoute
      readonly usedServerTools: readonly string[]
      readonly agentCount?: number
    }
  | {
      readonly ok: false
      readonly error: string
      readonly code:
        | 'consent_required'
        | 'consent_declined'
        | 'no_route'
        | 'timeout'
        | 'cancelled'
        | 'runtime'
      readonly errorCategory?: OracleProviderErrorCategory
      readonly route?: OracleRoute
    }

function isOauth(profile: ProviderProfile): boolean {
  if (profile.authMode === 'oauth') return true
  if (profile.authMode === 'api_key') return false
  return Boolean(profile.useOauth)
}

function isXai(profile: ProviderProfile): boolean {
  return profile.presetId === 'xai' || profile.id === 'xai'
}

function firstEnabledModel(profile: ProviderProfile): string | undefined {
  return profile.models.find((m) => m.enabled)?.slug ?? profile.models[0]?.slug
}

function oauthRef(profile: ProviderProfile): string | undefined {
  return profile.activeOauthAccountRef ?? profile.oauthTokenRef
}

function normalizeSourceUrl(url: string): string {
  return url.trim().replace(/\/+$/, '').toLowerCase()
}

/** Model JSON sourceId → url, captured before inject merges transport sources. */
export function extractModelSourceUrlById(raw: string): Map<string, string> {
  const map = new Map<string, string>()
  try {
    const fence = raw.match(/```json\s*([\s\S]*?)```/i)
    const blob = fence?.[1] ?? raw.match(/(\{[\s\S]*\})/)?.[1]
    if (!blob) return map
    const obj = JSON.parse(blob) as Record<string, unknown>
    const modelSources = Array.isArray(obj.sources) ? obj.sources : []
    for (const s of modelSources) {
      if (!s || typeof s !== 'object') continue
      const so = s as Record<string, unknown>
      if (typeof so.id !== 'string' || typeof so.url !== 'string') continue
      const url = so.url.trim()
      if (!url) continue
      map.set(so.id, url)
    }
  } catch {
    // ignore
  }
  return map
}

/** Merge transport sources into model JSON so Zod can parse, then caller strips fabrications. */
export function injectObservedSourcesForParse(
  raw: string,
  observed: readonly OracleSource[],
): string {
  if (observed.length === 0) return raw
  try {
    const fence = raw.match(/```json\s*([\s\S]*?)```/i)
    const blob = fence?.[1] ?? raw.match(/(\{[\s\S]*\})/)?.[1]
    if (!blob) return raw
    const obj = JSON.parse(blob) as Record<string, unknown>
    const modelSources = Array.isArray(obj.sources) ? (obj.sources as Array<Record<string, unknown>>) : []
    const byId = new Map<string, Record<string, unknown>>()
    for (const s of modelSources) {
      if (s && typeof s.id === 'string') byId.set(s.id, s)
    }
    for (const s of observed) {
      byId.set(s.id, {
        id: s.id,
        title: s.title,
        ...(s.url ? { url: s.url } : {}),
        ...(s.note ? { note: s.note } : {}),
      })
    }
    obj.sources = [...byId.values()]
    return JSON.stringify(obj)
  } catch {
    return raw
  }
}

/**
 * Configured API-key auth eligibility without storing secrets on the route (#98961).
 * - manual: nonempty non-mask inline apiKey
 * - env: apiKeyEnv name present AND process.env[name] currently nonempty
 * Empty/missing env is NOT eligible — fall through to selected OAuth ref / offline.
 */
export function hasConfiguredApiKeyAuth(profile: ProviderProfile): boolean {
  if (isOauth(profile)) return false
  if (profile.apiKeySource === 'env') {
    const name = profile.apiKeyEnv?.trim()
    if (!name) return false
    const v = process.env[name]
    return Boolean(v && v.trim().length > 0)
  }
  const key = profile.apiKey
  return Boolean(key && key !== '***')
}

/**
 * Route authMode metadata — must match eligibility helpers so env-backed
 * explicit/global routes are not labeled `unknown` (#98891). Never embeds secrets.
 */
export function routeAuthModeOf(profile: ProviderProfile): 'api_key' | 'oauth' | 'unknown' {
  if (isOauth(profile)) return 'oauth'
  if (hasConfiguredApiKeyAuth(profile)) return 'api_key'
  return 'unknown'
}

/**
 * Routing precedence:
 * 1. explicit routingConfig.agents.oracle
 * 2. xAI API-key research (manual key OR env-configured)
 * 3. currently selected xAI OAuth account
 * 4. global/offline
 * 5. none
 */
export function resolveOracleRoute(deps: OracleRunnerDeps): OracleRoute | null {
  const profiles = deps.listProfiles().filter((p) => p.isEnabled)
  const explicit = deps.getRoutingOracle?.()
  if (explicit?.provider) {
    const p = profiles.find((x) => x.id === explicit.provider)
    if (p) {
      const model = explicit.model ?? firstEnabledModel(p)
      if (model) {
        const ref = oauthRef(p)
        const route: OracleRoute = {
          kind: 'explicit-routing',
          profile: p,
          modelSlug: model,
          authMode: routeAuthModeOf(p),
          rail: isXai(p) ? 'xai-research' : 'offline',
          matched: true,
          temperature:
            typeof explicit.temperature === 'number'
              ? explicit.temperature
              : (p.temperature ?? 0.7),
          ...(typeof explicit.maxTokens === 'number'
            ? { maxTokens: explicit.maxTokens }
            : typeof p.maxTokens === 'number'
              ? { maxTokens: p.maxTokens }
              : {}),
          ...(explicit.retries ? { retries: explicit.retries } : {}),
          ...(explicit.reasoningEffort !== undefined
            ? { reasoningEffort: explicit.reasoningEffort }
            : {}),
        }
        return ref ? { ...route, oauthAccountRef: ref } : route
      }
    }
  }

  const xaiApi = profiles.find(
    (p) => isXai(p) && !isOauth(p) && hasConfiguredApiKeyAuth(p),
  )
  if (xaiApi) {
    // Default API-key research rail is pinned multi-agent (#99237).
    // Explicit routing may still select a non-multi-agent slug.
    return {
      kind: 'xai-api-key',
      profile: xaiApi,
      modelSlug: ORACLE_MULTI_AGENT_MODEL,
      authMode: 'api_key',
      rail: 'xai-research',
      matched: false,
      temperature: xaiApi.temperature ?? 0.7,
      ...(typeof xaiApi.maxTokens === 'number' ? { maxTokens: xaiApi.maxTokens } : {}),
    }
  }

  // Selected OAuth ref may live on an api_key-mode profile when env key is empty (#98961).
  // Prefer activeOauthAccountRef (currently selected) over bare oauthTokenRef / first profile
  // so multi-account stores never silently pick another account (join gate).
  const xaiOauthEligible = (p: ProviderProfile) =>
    isXai(p) && Boolean(oauthRef(p)) && (isOauth(p) || !hasConfiguredApiKeyAuth(p))
  const xaiOauth =
    profiles.find((p) => xaiOauthEligible(p) && Boolean(p.activeOauthAccountRef))
    ?? profiles.find((p) => xaiOauthEligible(p))
  if (xaiOauth) {
    const ref = oauthRef(xaiOauth)!
    // OAuth is not assumed multi-agent (#99422): empty model list → single-agent default.
    // Never ORACLE_MULTI_AGENT_MODEL on OAuth.
    return {
      kind: 'xai-oauth',
      profile: xaiOauth,
      modelSlug: firstEnabledModel(xaiOauth) ?? ORACLE_OAUTH_DEFAULT_MODEL,
      authMode: 'oauth',
      rail: 'xai-research',
      oauthAccountRef: ref,
      matched: false,
      temperature: xaiOauth.temperature ?? 0.7,
      ...(typeof xaiOauth.maxTokens === 'number' ? { maxTokens: xaiOauth.maxTokens } : {}),
    }
  }

  // Global offline: routingConfig.defaults only — never masquerade as first profile.
  const defaults = deps.getRoutingDefaults?.()
  if (defaults?.provider && defaults.model) {
    const p = profiles.find((x) => x.id === defaults.provider)
    if (!p) return null
    const ref = oauthRef(p)
    const route: OracleRoute = {
      kind: 'global-offline',
      profile: p,
      modelSlug: defaults.model,
      authMode: routeAuthModeOf(p),
      rail: 'offline',
      matched: false,
      temperature:
        typeof defaults.temperature === 'number'
          ? defaults.temperature
          : (p.temperature ?? 0.7),
      // Router.fallback() parity: maxTokens only from defaults — never profile (#102132).
      ...(typeof defaults.maxTokens === 'number' ? { maxTokens: defaults.maxTokens } : {}),
    }
    return ref ? { ...route, oauthAccountRef: ref } : route
  }
  return null
}

/**
 * Packaged Oracle system prompt via static `@muses/writing-prompts` import.
 * Filesystem fallback for unpackaged test layouts.
 */
export function loadOracleSystemPrompt(): string {
  try {
    const loaded = loadPrompt({
      agent: 'oracle',
      version: '0.0.1',
      language: 'zh',
      domain: 'webnovel',
    })
    if (loaded.systemPrompt.trim()) return loaded.systemPrompt.trim()
  } catch {
    // fall through to fs candidates
  }

  const candidates = [
    join(process.cwd(), 'packages/writing-prompts/prompts/zh/oracle.md'),
    join(process.cwd(), '../../writing-prompts/prompts/zh/oracle.md'),
    join(dirname(fileURLToPath(import.meta.url)), '../../../../writing-prompts/prompts/zh/oracle.md'),
  ]
  for (const p of candidates) {
    try {
      if (!existsSync(p)) continue
      const raw = readFileSync(p, 'utf-8')
      const body = raw.replace(/^---[\s\S]*?---\s*/m, '').trim()
      if (body.length > 0) return body
    } catch {
      // try next
    }
  }
  return '你是中文网文市场情报官 Oracle。输出结构化 JSON 报告；联网检索时标注来源。'
}

/**
 * Hard timeout: rejects after `ms` and aborts `controller` so in-flight
 * provider fetch is cancelled (I4).
 */
export function raceTimeout<T>(
  promise: Promise<T>,
  ms: number,
  controller: AbortController,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      controller.signal.removeEventListener('abort', onAbort)
      fn()
    }
    if (controller.signal.aborted) {
      reject(Object.assign(new Error('cancelled'), { code: 'cancelled' }))
      return
    }
    const timer = setTimeout(() => {
      // Abort provider fetch first; mark timeout (not cancelled) as the reason.
      finish(() => {
        try {
          controller.abort()
        } catch {
          // ignore
        }
        reject(Object.assign(new Error(`Oracle hard timeout after ${ms}ms`), { code: 'timeout' }))
      })
    }, ms)
    const onAbort = () => {
      finish(() => {
        reject(Object.assign(new Error('cancelled'), { code: 'cancelled' }))
      })
    }
    controller.signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (v) => {
        finish(() => resolve(v))
      },
      (e) => {
        finish(() => reject(e))
      },
    )
  })
}

export class OracleRunner {
  private readonly agent = new OracleAgent()

  constructor(private readonly deps: OracleRunnerDeps) {}

  async run(req: OracleRunRequest): Promise<OracleRunResult> {
    if (!req.consentAccepted) {
      return { ok: false, error: 'Oracle requires accepted research consent', code: 'consent_required' }
    }

    const route = resolveOracleRoute(this.deps)
    if (!route) {
      return { ok: false, error: 'No Oracle route: configure xAI or any provider', code: 'no_route' }
    }

    // Own AbortController so hard timeout aborts the provider fetch (I4).
    const controller = new AbortController()
    const linkParent = () => {
      if (!controller.signal.aborted) controller.abort()
    }
    if (req.signal?.aborted) {
      controller.abort()
    } else {
      req.signal?.addEventListener('abort', linkParent, { once: true })
    }

    try {
      return await raceTimeout(
        this.runInner({ ...req, signal: controller.signal }, route),
        this.deps.timeoutMs ?? ORACLE_TIMEOUT_MS,
        controller,
      )
    } catch (e) {
      const code =
        e && typeof e === 'object' && 'code' in e
          ? String((e as { code: string }).code)
          : 'runtime'
      if (code === 'timeout' || code === 'cancelled') {
        return {
          ok: false,
          error: e instanceof Error ? e.message : String(e),
          code: code as 'timeout' | 'cancelled',
          route,
        }
      }
      const errorCategory =
        e && typeof e === 'object' && 'errorCategory' in e
          ? (e as { errorCategory?: OracleProviderErrorCategory }).errorCategory
          : undefined
      const fail: Extract<OracleRunResult, { ok: false }> = {
        ok: false,
        error: e instanceof Error ? e.message : String(e),
        code: 'runtime',
        route,
      }
      return errorCategory ? { ...fail, errorCategory } : fail
    } finally {
      req.signal?.removeEventListener('abort', linkParent)
    }
  }

  private async runInner(
    req: OracleRunRequest,
    route: OracleRoute,
  ): Promise<Extract<OracleRunResult, { ok: true }>> {
    const researchFn = this.deps.researchFn ?? runXaiResearch
    const systemPrompt = this.deps.loadSystemPrompt?.() ?? loadOracleSystemPrompt()
    const userMessage = this.agent.formatUserMessage(req.input)

    let activeRoute = route
    let degraded: { reason: string } | undefined
    let outcome = await this.invokeRoute(
      activeRoute,
      systemPrompt,
      userMessage,
      req.signal,
      researchFn,
      req.input.bookId ?? 'scratch',
    )

    // Exactly once OAuth fallback for quota/permission only when current route
    // is xAI research on API-key auth (includes explicit-routing with api_key).
    // Not kind-only — authMode + rail decide eligibility; OAuth binds selected ref.
    if (
      !outcome.ok
      && activeRoute.rail === 'xai-research'
      && activeRoute.authMode === 'api_key'
      && isOracleOauthRetryCategory(outcome.errorCategory)
    ) {
      const oauthRoute = this.resolveSelectedXaiOauthOnly()
      if (oauthRoute) {
        degraded = { reason: `api_key ${outcome.errorCategory}: ${outcome.error}` }
        activeRoute = oauthRoute
        outcome = await this.invokeRoute(
          activeRoute,
          systemPrompt,
          userMessage,
          req.signal,
          researchFn,
          req.input.bookId ?? 'scratch',
        )
      }
    }

    if (!outcome.ok) {
      throw Object.assign(new Error(outcome.error), {
        code: 'runtime',
        errorCategory: outcome.errorCategory,
      })
    }

    // runMeta.model = actual requested model from transport (#98946 D), not route slug alone.
    const runMeta: OracleReport['runMeta'] = {
      provider: activeRoute.profile.presetId ?? activeRoute.profile.id,
      model: outcome.requestModel || activeRoute.modelSlug,
      authMode: activeRoute.authMode,
      researchMode: degraded && outcome.researchMode === 'live' ? 'partial' : outcome.researchMode,
      usedServerTools: [...outcome.usedServerTools],
      ...(outcome.agentCount !== undefined ? { agentCount: outcome.agentCount } : {}),
      ...(degraded ? { degraded: true, degradeReason: degraded.reason } : {}),
    }

    // #99003: transport-observed sources are canonical; never trust model-fabricated ids.
    // Capture model id→url BEFORE inject merges, so title sourceIds like "s1" can
    // remap to canonical observed ids via shared URL (#99694).
    const modelSourceUrlById = extractModelSourceUrlById(outcome.text)
    const observedSources: OracleSource[] = outcome.sources.map((s) => ({
      id: s.id,
      title: s.title,
      ...(s.url ? { url: s.url } : {}),
      ...(s.note ? { note: s.note } : {}),
    }))
    const observedIdSet = new Set(observedSources.map((s) => s.id))
    const observedUrlToId = new Map(
      observedSources
        .filter((s) => s.url)
        .map((s) => [normalizeSourceUrl(s.url!), s.id] as const),
    )

    const textForParse = injectObservedSourcesForParse(outcome.text, observedSources)
    const parseResult = this.agent.parseReportResult(textForParse, req.input, runMeta)
    let report = parseResult.report
    const finalRunMeta = report.runMeta
    const reconciledTitles = report.titles
      .map((t) => {
        const mappedIds = (t.sourceIds ?? [])
          .map((sid) => {
            if (observedIdSet.has(sid)) return sid
            const modelUrl = modelSourceUrlById.get(sid)
            if (modelUrl) {
              const viaModelUrl = observedUrlToId.get(normalizeSourceUrl(modelUrl))
              if (viaModelUrl) return viaModelUrl
            }
            return observedUrlToId.get(normalizeSourceUrl(sid))
          })
          .filter((x): x is string => Boolean(x))
        const unique = [...new Set(mappedIds)]
        if (t.rank !== undefined && unique.length === 0) {
          // Ranked claim without valid observed citation must not survive.
          return null
        }
        return { ...t, sourceIds: unique }
      })
      .filter((t): t is NonNullable<typeof t> => t !== null)

    // Always persist canonical observed sources only (#99003).
    report = OracleReportSchema.parse({
      ...report,
      id: report.id || randomUUID(),
      sources: observedSources,
      titles: reconciledTitles,
      runMeta: finalRunMeta,
    })

    const artifact: OracleReportArtifact = { kind: 'oracle-report', report }
    const ok: Extract<OracleRunResult, { ok: true }> = {
      ok: true,
      report,
      artifact,
      route: activeRoute,
      usedServerTools: finalRunMeta.usedServerTools,
    }
    return finalRunMeta.agentCount !== undefined
      ? { ...ok, agentCount: finalRunMeta.agentCount }
      : ok
  }

  /**
   * OAuth fallback uses the currently selected xAI account ref only —
   * never rotates accounts. Real ProviderStore is often ONE xAI preset in
   * api_key mode that still carries activeOauthAccountRef (#98735).
   * Do not require profile.authMode === 'oauth' (that filters out the only profile).
   */
  private resolveSelectedXaiOauthOnly(): OracleRoute | null {
    const profiles = this.deps.listProfiles().filter((p) => p.isEnabled && isXai(p))
    // Prefer activeOauthAccountRef (selected); fall back to oauthTokenRef; same profile.
    const selected =
      profiles.find((p) => Boolean(p.activeOauthAccountRef))
      ?? profiles.find((p) => Boolean(p.oauthTokenRef))
      ?? null
    if (!selected) return null
    const ref = selected.activeOauthAccountRef ?? selected.oauthTokenRef
    if (!ref) return null
    return {
      kind: 'xai-oauth',
      profile: selected,
      modelSlug: firstEnabledModel(selected) ?? ORACLE_OAUTH_DEFAULT_MODEL,
      authMode: 'oauth',
      rail: 'xai-research',
      oauthAccountRef: ref,
      matched: false,
      temperature: selected.temperature ?? 0.7,
      ...(typeof selected.maxTokens === 'number' ? { maxTokens: selected.maxTokens } : {}),
    }
  }

  private async invokeRoute(
    route: OracleRoute,
    systemPrompt: string,
    userMessage: string,
    signal: AbortSignal | undefined,
    researchFn: (req: XaiResearchRequest) => Promise<XaiResearchOutcome>,
    bookId: string,
  ): Promise<XaiResearchOutcome> {
    if (route.rail !== 'xai-research') {
      const execute = this.deps.executeGeneric
      if (!execute) {
        return {
          ok: false,
          error: 'Offline Oracle requires AgentRuntime (executeGeneric)',
          errorCategory: 'unsupported',
        }
      }
      try {
        const result = await execute({
          agent: 'oracle',
          stage: 'chat',
          bookId,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userMessage },
          ],
          route: {
            matched: route.matched,
            provider: route.profile.id,
            model: route.modelSlug,
            temperature: route.temperature,
            ...(typeof route.maxTokens === 'number' ? { maxTokens: route.maxTokens } : {}),
            ...(route.retries ? { retries: route.retries } : {}),
            ...(route.reasoningEffort !== undefined
              ? { reasoningEffort: route.reasoningEffort }
              : {}),
          },
          ...(signal ? { signal } : {}),
          // no tools on offline rail
        })
        const text = typeof result.content === 'string' ? result.content : ''
        return {
          ok: true,
          text,
          usedServerTools: [],
          sources: [],
          annotations: [],
          searchLifecycle: [],
          researchMode: 'offline',
          raw: { offline: true, via: 'agent-runtime' },
          requestModel: route.modelSlug,
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        const name = e instanceof Error ? e.name : ''
        if (name === 'AbortError' || /abort|cancel/i.test(msg)) {
          return { ok: false, error: msg, errorCategory: 'protocol' }
        }
        return { ok: false, error: msg, errorCategory: 'protocol' }
      }
    }

    // Real adapter seam (#97942): adapterForProfile → transport gate →
    // resolveModel → resolveConnectionAuth → auth.baseUrl only.
    let adapter
    try {
      adapter = adapterForProfile(route.profile)
    } catch (e) {
      return {
        ok: false,
        error: `No provider adapter: ${e instanceof Error ? e.message : String(e)}`,
        errorCategory: 'unsupported',
      }
    }
    if (adapter.presetId !== 'xai') {
      return {
        ok: false,
        error: `Oracle research requires xAI adapter, got ${String(adapter.presetId)}`,
        errorCategory: 'unsupported',
      }
    }
    if (adapter.transport !== 'openai-responses') {
      return {
        ok: false,
        error: `Oracle research requires openai-responses transport, got ${adapter.transport}`,
        errorCategory: 'unsupported',
      }
    }

    // Honor route.authMode — do not blindly use profile.authMode (#98735).
    // Single-profile api_key + selected OAuth ref: fallback sets authMode=oauth
    // while profile remains api_key; must use oauthAccountRef credentials.
    let auth
    try {
      if (route.authMode === 'oauth') {
        const ref = route.oauthAccountRef
        if (!ref) {
          return {
            ok: false,
            error: 'OAuth route missing oauthAccountRef',
            errorCategory: 'auth',
          }
        }
        if (!this.deps.oauthStore) {
          return {
            ok: false,
            error: 'OAuthMissingStore: Oracle OAuth route requires OauthStore',
            errorCategory: 'auth',
          }
        }
        const credentials = this.deps.oauthStore.get(ref)
        if (!credentials) {
          return {
            ok: false,
            error: `OAuthMissingToken: no credentials for ${ref}`,
            errorCategory: 'auth',
          }
        }
        auth = adapter.toRequestAuth({ mode: 'oauth', credentials })
      } else {
        auth = resolveConnectionAuth(route.profile, this.deps.oauthStore)
      }
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : String(e),
        errorCategory: 'auth',
      }
    }
    if (!auth.baseUrl) {
      return {
        ok: false,
        error: 'Adapter toRequestAuth must supply validated baseUrl for Oracle research',
        errorCategory: 'protocol',
      }
    }
    // Enforce official xAI endpoint (adapter pins XAI_OFFICIAL_BASE_URL).
    if (auth.baseUrl.replace(/\/+$/, '') !== XAI_OFFICIAL_BASE_URL.replace(/\/+$/, '')) {
      return {
        ok: false,
        error: `Oracle research baseUrl must be official xAI endpoint, got ${auth.baseUrl}`,
        errorCategory: 'protocol',
      }
    }

    // #98946 D: multi-agent ONLY from explicit model descriptor — never from authMode.
    const multiAgent =
      route.modelSlug === ORACLE_MULTI_AGENT_MODEL
      || /multi-agent/i.test(route.modelSlug)
    const enableXSearch = route.authMode === 'oauth'
    const researchModel = resolveOracleResearchModel(
      route.modelSlug,
      multiAgent,
      enableXSearch,
    )
    if (!auth.apiKey || !auth.apiKey.trim()) {
      return {
        ok: false,
        error: 'Empty API credential for Oracle research',
        errorCategory: 'auth',
      }
    }
    const _descriptor = adapter.resolveModel(route.profile, researchModel, auth)
    if (!_descriptor || !_descriptor.slug) {
      return {
        ok: false,
        error: `Adapter could not resolve research model ${researchModel}`,
        errorCategory: 'unsupported',
      }
    }

    const baseURL = auth.baseUrl
    const buildReq = (apiKey: string): XaiResearchRequest => ({
      apiKey,
      baseURL,
      model: researchModel,
      systemPrompt,
      userMessage,
      enableWebSearch: true,
      enableXSearch,
      multiAgent,
      store: false,
      ...(multiAgent ? { reasoningEffort: 'medium' as const } : {}),
      ...(signal ? { signal } : {}),
    })

    let outcome = await researchFn(buildReq(auth.apiKey))

    // #98973: OAuth route auth/401 → refresh exact selected ref once, retry same route.
    if (
      !outcome.ok
      && route.authMode === 'oauth'
      && route.oauthAccountRef
      && this.deps.oauthStore
      && outcome.errorCategory === 'auth'
    ) {
      try {
        const fresh = await this.deps.oauthStore.refresh(route.oauthAccountRef, {
          failedApiKey: auth.apiKey,
        })
        const retriedAuth = adapter.toRequestAuth({ mode: 'oauth', credentials: fresh })
        if (retriedAuth.apiKey && retriedAuth.apiKey.trim()) {
          outcome = await researchFn(buildReq(retriedAuth.apiKey))
        }
      } catch {
        // keep original auth failure
      }
    }

    return outcome
  }
}

export function buildOracleConsentPreview(input: OracleInput): {
  readonly track: string
  readonly agentCount: number
  readonly quotaWarning: string
  readonly summary: string
} {
  return {
    track: 'xAI research rail (hosted web_search · OAuth x_search · multi-agent capable)',
    agentCount: ORACLE_DEFAULT_AGENT_COUNT,
    quotaWarning:
      '扫榜会调用联网检索与多 agent，可能快速消耗 xAI 额度；请确认后再运行。',
    summary: `${input.platform}/${input.board} · ${input.timeWindow} · ${input.query.slice(0, 48)}`,
  }
}
