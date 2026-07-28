/**
 * xAI Responses research client for Oracle (official REST shapes).
 *
 * - Multi-agent via `reasoning.effort` (NOT top-level agent_count — SDK-only).
 * - Model gate: multi-agent research uses `grok-4.20-multi-agent` when available.
 * - Hosted tools only: web_search / optional x_search.
 * - include: web_search_call.action.sources for citations.
 * - store: false by default (no provider-side retention).
 * - Metadata only from observed call/output entries — never from request tool defs.
 */
import type { CatalogErrorCategory } from '../../shared/catalog-types'

export type OracleProviderErrorCategory = CatalogErrorCategory | 'auth'

/** Models that may run multi-agent research rail. */
export const ORACLE_MULTI_AGENT_MODEL = 'grok-4.20-multi-agent'
/** Current xAI-documented Responses model for hosted X search. */
export const ORACLE_X_SEARCH_MODEL = 'grok-4.5'

/**
 * Model-owned Oracle fields only. Desktop injects trusted identity/input/runMeta
 * and reconciles citations from observed transport sources after parsing.
 */
export const ORACLE_REPORT_OUTPUT_SCHEMA: Readonly<Record<string, unknown>> = {
  type: 'object',
  additionalProperties: false,
  required: [
    'headline',
    'trends',
    'titles',
    'opportunities',
    'risks',
    'recommendations',
    'openers',
    'sources',
  ],
  properties: {
    headline: { type: 'string', minLength: 1, maxLength: 120 },
    trends: {
      type: 'array',
      minItems: 3,
      maxItems: 7,
      items: { type: 'string', minLength: 1 },
    },
    titles: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'genreTags', 'sourceIds'],
        properties: {
          title: { type: 'string' },
          author: { type: 'string' },
          platform: { type: 'string' },
          rank: { type: 'integer', minimum: 1 },
          genreTags: { type: 'array', items: { type: 'string' } },
          hook: { type: 'string' },
          whyItMatters: { type: 'string' },
          sourceIds: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    opportunities: { type: 'array', items: { type: 'string' } },
    risks: { type: 'array', items: { type: 'string' } },
    recommendations: {
      type: 'array',
      minItems: 1,
      maxItems: 8,
      items: { type: 'string', minLength: 1 },
    },
    openers: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['angle'],
        properties: {
          angle: { type: 'string' },
          audience: { type: 'string' },
          avoid: { type: 'string' },
        },
      },
    },
    sources: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title'],
        properties: {
          id: { type: 'string', minLength: 1 },
          title: { type: 'string' },
          url: { type: 'string', format: 'uri' },
          note: { type: 'string' },
        },
      },
    },
    narrative: { type: 'string' },
  },
}

export interface XaiResearchRequest {
  readonly apiKey: string
  /** Validated xAI base from provider profile/adapter (must already be xAI endpoint). */
  readonly baseURL: string
  readonly model: string
  readonly systemPrompt: string
  readonly userMessage: string
  readonly enableWebSearch?: boolean
  readonly enableXSearch?: boolean
  /** Prefer multi-agent when model is the multi-agent descriptor. */
  readonly multiAgent?: boolean
  readonly reasoningEffort?: 'low' | 'medium' | 'high'
  readonly store?: boolean
  readonly signal?: AbortSignal
  readonly fetchImpl?: typeof fetch
}

export interface XaiResearchSource {
  readonly id: string
  readonly title: string
  readonly url?: string
  readonly note?: string
}

export interface XaiResearchResult {
  readonly ok: true
  readonly text: string
  readonly usedServerTools: readonly string[]
  readonly agentCount?: number
  readonly sources: readonly XaiResearchSource[]
  readonly annotations: readonly string[]
  readonly searchLifecycle: readonly string[]
  readonly researchMode: 'live' | 'partial' | 'offline'
  readonly raw: unknown
  readonly requestModel: string
}

export interface XaiResearchFailure {
  readonly ok: false
  readonly error: string
  readonly errorCategory: OracleProviderErrorCategory
}

export type XaiResearchOutcome = XaiResearchResult | XaiResearchFailure

export function normalizeXaiBaseUrl(baseURL: string): string {
  const trimmed = baseURL.replace(/\/+$/, '')
  if (/\/v1$/i.test(trimmed)) return trimmed
  return `${trimmed}/v1`
}

/** Capability-gate: multi-agent research only for the official multi-agent model id. */
export function isGrok4FamilyModel(model: string): boolean {
  return /^grok-4(?:[.-]|$)/i.test(model)
}

export function resolveOracleResearchModel(
  requested: string,
  multiAgent: boolean,
  enableXSearch = false,
): string {
  if (multiAgent) return ORACLE_MULTI_AGENT_MODEL
  if (enableXSearch && !isGrok4FamilyModel(requested)) return ORACLE_X_SEARCH_MODEL
  // Non-multi-agent research still allowed on other grok models without promising agent_count.
  return requested || 'grok-3'
}

export function isMultiAgentResearchModel(model: string): boolean {
  return model === ORACLE_MULTI_AGENT_MODEL || /multi-agent/i.test(model)
}

function classifyHttp(status: number, body: string): OracleProviderErrorCategory {
  const lower = body.toLowerCase()
  if (
    lower.includes('insufficient_quota')
    || lower.includes('quota_exceeded')
    || lower.includes('quota exceeded')
    || status === 402
  ) {
    return 'quota'
  }
  if (status === 401) return 'auth'
  if (status === 403) return 'permission'
  if (status === 429) return 'rate-limit'
  if (status === 404 || status === 501) return 'unsupported'
  if (status >= 500) return 'protocol'
  if (status >= 400) return 'protocol'
  return 'protocol'
}

/** Classify error text from Responses body (2xx failed/incomplete or error field). */
export function classifyResponseBodyError(text: string): OracleProviderErrorCategory {
  const lower = text.toLowerCase()
  if (
    lower.includes('insufficient_quota')
    || lower.includes('quota_exceeded')
    || lower.includes('quota exceeded')
    || lower.includes('billing')
  ) {
    return 'quota'
  }
  if (
    lower.includes('permission')
    || lower.includes('forbidden')
    || lower.includes('not allowed')
    || lower.includes('access denied')
  ) {
    return 'permission'
  }
  if (lower.includes('unauthorized') || lower.includes('invalid api key') || lower.includes('authentication')) {
    return 'auth'
  }
  if (lower.includes('rate') && lower.includes('limit')) return 'rate-limit'
  return 'protocol'
}

/** Hosted call counts as executed only when completed/successful (#99797). */
export function isHostedCallExecutedStatus(status: string): boolean {
  const s = status.trim().toLowerCase()
  return s === 'completed' || s === 'complete' || s === 'success' || s === 'succeeded'
}

/**
 * Responses API success gate (#99480 / #99567):
 * accept ONLY a plain object with status === 'completed' and structurally
 * valid output. Reject primitives/arrays/missing/unknown/in_progress/queued;
 * omitted status is NOT success.
 */
export function validateResponsesBody(raw: unknown): {
  readonly ok: true
} | {
  readonly ok: false
  readonly error: string
  readonly errorCategory: OracleProviderErrorCategory
} {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      error: 'Responses body must be a plain object',
      errorCategory: 'protocol',
    }
  }
  const root = raw as Record<string, unknown>
  const status = typeof root.status === 'string' ? root.status : undefined

  // Nested error object even without status field
  const errObj = root.error
  if (errObj && typeof errObj === 'object') {
    const eo = errObj as Record<string, unknown>
    const msg = typeof eo.message === 'string' ? eo.message : JSON.stringify(eo)
    const code = typeof eo.code === 'string' ? eo.code : ''
    const blob = `${code} ${msg}`
    return {
      ok: false,
      error: `Responses error: ${blob.slice(0, 240)}`,
      errorCategory: classifyResponseBodyError(blob),
    }
  }
  if (typeof errObj === 'string' && errObj.length > 0) {
    return {
      ok: false,
      error: `Responses error: ${errObj.slice(0, 240)}`,
      errorCategory: classifyResponseBodyError(errObj),
    }
  }

  if (status === 'failed' || status === 'cancelled' || status === 'canceled') {
    const details = root.error ?? root.incomplete_details ?? status
    const blob = typeof details === 'string' ? details : JSON.stringify(details)
    return {
      ok: false,
      error: `Responses status=${status}: ${blob.slice(0, 200)}`,
      errorCategory: classifyResponseBodyError(blob),
    }
  }

  if (status === 'incomplete') {
    const details = root.incomplete_details
    const reason =
      details && typeof details === 'object' && typeof (details as { reason?: unknown }).reason === 'string'
        ? String((details as { reason: string }).reason)
        : JSON.stringify(details ?? 'incomplete')
    return {
      ok: false,
      error: `Responses incomplete: ${reason.slice(0, 200)}`,
      errorCategory: classifyResponseBodyError(reason),
    }
  }

  if (status !== 'completed') {
    return {
      ok: false,
      error: `Responses status missing or not completed (got ${String(status)})`,
      errorCategory: 'protocol',
    }
  }

  const output = root.output
  if (!Array.isArray(output) || output.length === 0) {
    return {
      ok: false,
      error: 'Responses completed body requires non-empty output array',
      errorCategory: 'protocol',
    }
  }

  const hasTerminal = output.some(isStructurallyValidTerminalOutput)
  if (!hasTerminal) {
    return {
      ok: false,
      error: 'Responses completed body requires a terminal message/output_text item',
      errorCategory: 'protocol',
    }
  }

  return { ok: true }
}

/** Terminal shapes extractor can actually read — trim-nonempty output_text,
 *  or message with array content parts (never bare string content). */
function isStructurallyValidTerminalOutput(item: unknown): boolean {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false
  const o = item as Record<string, unknown>
  const type = typeof o.type === 'string' ? o.type : ''
  if (type === 'output_text' && typeof o.text === 'string') {
    return o.text.trim().length > 0
  }
  if (type === 'message' && Array.isArray(o.content)) {
    return o.content.some(isStructurallyValidTerminalOutput)
  }
  return false
}

/**
 * Official REST Responses body for Oracle research.
 * No top-level agent_count (xAI SDK only).
 */
export function buildXaiResearchPayload(input: {
  readonly model: string
  readonly systemPrompt: string
  readonly userMessage: string
  readonly enableWebSearch?: boolean
  readonly enableXSearch?: boolean
  readonly multiAgent?: boolean
  readonly reasoningEffort?: 'low' | 'medium' | 'high'
  readonly store?: boolean
}): Record<string, unknown> {
  const model = resolveOracleResearchModel(
    input.model,
    Boolean(input.multiAgent),
    Boolean(input.enableXSearch),
  )
  const tools: Array<Record<string, unknown>> = []
  if (input.enableWebSearch !== false) tools.push({ type: 'web_search' })
  if (input.enableXSearch) tools.push({ type: 'x_search' })

  const body: Record<string, unknown> = {
    model,
    input: [
      { role: 'system', content: input.systemPrompt },
      { role: 'user', content: input.userMessage },
    ],
    store: input.store === true,
  }

  if (tools.length > 0) {
    body.tools = tools
    // Ask Responses to include sources on web_search_call actions.
    body.include = ['web_search_call.action.sources']
  }

  // xAI only supports structured outputs + hosted tools on Grok 4 family.
  if (isGrok4FamilyModel(model)) {
    body.text = {
      format: {
        type: 'json_schema',
        name: 'oracle_report',
        schema: ORACLE_REPORT_OUTPUT_SCHEMA,
        strict: true,
      },
    }
  }

  // Multi-agent REST config = reasoning.effort (not agent_count).
  if (isMultiAgentResearchModel(model)) {
    body.reasoning = { effort: input.reasoningEffort ?? 'medium' }
  }

  return body
}

/**
 * Extract metadata only from response *output* call entries / citations.
 * Must NOT count request-echoed `tools: [{type:web_search}]` as executed.
 */
export function extractResearchMetadata(raw: unknown): {
  readonly text: string
  readonly usedServerTools: string[]
  readonly agentCount?: number
  readonly sources: XaiResearchSource[]
  readonly annotations: string[]
  readonly searchLifecycle: string[]
  readonly researchMode: 'live' | 'partial' | 'offline'
} {
  const used = new Set<string>()
  const sources: XaiResearchSource[] = []
  const annotations: string[] = []
  const lifecycle: string[] = []
  let text = ''
  let agentCount: number | undefined
  let sawExecutedCall = false

  const pushSource = (s: { id?: string; title?: string; url?: string; note?: string }) => {
    const title = s.title || s.url || 'source'
    const id = s.id || `src-${sources.length + 1}`
    if (sources.some((x) => x.id === id || (x.url && x.url === s.url))) return
    const entry: XaiResearchSource = { id, title }
    if (s.url) (entry as { url?: string }).url = s.url
    if (s.note) (entry as { note?: string }).note = s.note
    sources.push({
      id: entry.id,
      title: entry.title,
      ...(entry.url ? { url: entry.url } : {}),
      ...(entry.note ? { note: entry.note } : {}),
    })
  }

  const sourceFromUnknown = (so: Record<string, unknown>): void => {
    const raw: { id?: string; title?: string; url?: string } = {}
    if (typeof so.id === 'string') raw.id = so.id
    if (typeof so.title === 'string') raw.title = so.title
    else if (typeof so.name === 'string') raw.title = so.name
    if (typeof so.url === 'string') raw.url = so.url
    pushSource(raw)
  }

  const visitOutputItem = (item: unknown, path: string): void => {
    if (!item || typeof item !== 'object') return
    const o = item as Record<string, unknown>
    const type = typeof o.type === 'string' ? o.type : ''

    // Executed hosted tool calls ONLY — never request tool defs (`type: web_search`).
    // Count as executed only when status is completed/successful (#99797).
    if (type === 'web_search_call') {
      const st = typeof o.status === 'string' ? o.status : ''
      lifecycle.push(`${path}:web_search_call${st ? `:${st}` : ''}`)
      if (isHostedCallExecutedStatus(st)) {
        sawExecutedCall = true
        used.add('web_search')
        const action = o.action as Record<string, unknown> | undefined
        const actionSources = action?.sources
        if (Array.isArray(actionSources)) {
          for (const s of actionSources) {
            if (s && typeof s === 'object') sourceFromUnknown(s as Record<string, unknown>)
          }
        }
      }
    }
    if (type === 'x_search_call') {
      const st = typeof o.status === 'string' ? o.status : ''
      lifecycle.push(`${path}:x_search_call${st ? `:${st}` : ''}`)
      if (isHostedCallExecutedStatus(st)) {
        sawExecutedCall = true
        used.add('x_search')
      }
    }

    if (type === 'output_text' && typeof o.text === 'string') {
      text += o.text
    }
    if (typeof o.text === 'string' && type !== 'web_search_call') {
      // some shapes put final text on message content parts
      if (type === 'message' || type === 'output_text' || path.includes('content')) {
        // already handled output_text; avoid double for random text fields
      }
    }

    // Inline annotations on text parts
    if (Array.isArray(o.annotations)) {
      for (const a of o.annotations) {
        if (typeof a === 'string') annotations.push(a)
        else if (a && typeof a === 'object') {
          const ao = a as Record<string, unknown>
          if (typeof ao.url === 'string') {
            annotations.push(ao.url)
            pushSource({
              title: typeof ao.title === 'string' ? ao.title : ao.url,
              url: ao.url,
            })
          }
        }
      }
    }

    // Nested content arrays on message items
    if (Array.isArray(o.content)) {
      for (const c of o.content) visitOutputItem(c, `${path}.content`)
    }
  }

  if (raw && typeof raw === 'object') {
    const root = raw as Record<string, unknown>

    // Only trust agent count if response explicitly reports it (rare on REST).
    if (typeof root.agent_count === 'number' && Number.isFinite(root.agent_count)) {
      agentCount = root.agent_count
    }
    if (typeof root.agentCount === 'number' && Number.isFinite(root.agentCount)) {
      agentCount = root.agentCount
    }

    // Top-level citations — official xAI shape is string URL list (#99480/#99567).
    // Convert each URL string into a deduped canonical source (not annotations-only).
    if (Array.isArray(root.citations)) {
      for (const c of root.citations) {
        if (c && typeof c === 'object') {
          sourceFromUnknown(c as Record<string, unknown>)
        } else if (typeof c === 'string') {
          const url = c.trim()
          if (!url) continue
          annotations.push(url)
          pushSource({ title: url, url })
        }
      }
    }

    // Walk only response output / choices — NOT request.tools echo.
    const output = root.output
    if (Array.isArray(output)) {
      for (const item of output) visitOutputItem(item, 'output')
    }
    // Some gateways nest under response.output
    const nested = (root.response as Record<string, unknown> | undefined)?.output
    if (Array.isArray(nested)) {
      for (const item of nested) visitOutputItem(item, 'response.output')
    }

    // Collect remaining text from output_text if empty
    if (!text) {
      text = collectOutputText(root)
    }
  }

  const usedServerTools = [...used]
  // live only if we observed an executed call AND have text or sources
  let researchMode: 'live' | 'partial' | 'offline' = 'offline'
  if (sawExecutedCall && (text.length > 0 || sources.length > 0)) researchMode = 'live'
  else if (sawExecutedCall || text.length > 0) researchMode = 'partial'
  else researchMode = 'offline'

  return {
    text: text.trim(),
    usedServerTools,
    ...(agentCount !== undefined ? { agentCount } : {}),
    sources,
    annotations,
    searchLifecycle: lifecycle,
    researchMode,
  }
}

function collectOutputText(root: Record<string, unknown>): string {
  const chunks: string[] = []
  const walk = (n: unknown, underOutput: boolean): void => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) {
      n.forEach((x) => walk(x, underOutput))
      return
    }
    const o = n as Record<string, unknown>
    if (underOutput && o.type === 'output_text' && typeof o.text === 'string') {
      chunks.push(o.text)
    }
    for (const [k, v] of Object.entries(o)) {
      // Skip tools definition arrays entirely
      if (k === 'tools') continue
      walk(v, underOutput || k === 'output' || k === 'content')
    }
  }
  walk(root, false)
  return chunks.join('\n')
}

export async function runXaiResearch(
  input: XaiResearchRequest,
): Promise<XaiResearchOutcome> {
  const fetchImpl = input.fetchImpl ?? globalThis.fetch
  const model = resolveOracleResearchModel(
    input.model,
    Boolean(input.multiAgent ?? isMultiAgentResearchModel(input.model)),
    Boolean(input.enableXSearch),
  )
  const url = `${normalizeXaiBaseUrl(input.baseURL)}/responses`
  const payload = buildXaiResearchPayload({
    model,
    systemPrompt: input.systemPrompt,
    userMessage: input.userMessage,
    ...(input.enableWebSearch !== undefined ? { enableWebSearch: input.enableWebSearch } : {}),
    ...(input.enableXSearch !== undefined ? { enableXSearch: input.enableXSearch } : {}),
    multiAgent: isMultiAgentResearchModel(model),
    reasoningEffort: input.reasoningEffort ?? 'medium',
    store: input.store === true,
  })

  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      ...(input.signal ? { signal: input.signal } : {}),
    })

    const bodyText = await res.text()
    // Strict 2xx validation (not merely !ok — reject 3xx and other non-success).
    if (res.status < 200 || res.status >= 300) {
      return {
        ok: false,
        error: `HTTP ${res.status}: ${bodyText.slice(0, 240)}`,
        errorCategory: classifyHttp(res.status, bodyText),
      }
    }

    let raw: unknown
    try {
      raw = JSON.parse(bodyText) as unknown
    } catch (e) {
      return {
        ok: false,
        error: `JSON decode failed: ${e instanceof Error ? e.message : String(e)}`,
        errorCategory: 'protocol',
      }
    }

    // 2xx is not enough — Responses status/error/incomplete must be validated.
    const bodyCheck = validateResponsesBody(raw)
    if (!bodyCheck.ok) {
      return {
        ok: false,
        error: bodyCheck.error,
        errorCategory: bodyCheck.errorCategory,
      }
    }

    const meta = extractResearchMetadata(raw)
    return {
      ok: true,
      text: meta.text || bodyText.slice(0, 4000),
      usedServerTools: meta.usedServerTools,
      ...(meta.agentCount !== undefined ? { agentCount: meta.agentCount } : {}),
      sources: meta.sources,
      annotations: meta.annotations,
      searchLifecycle: meta.searchLifecycle,
      researchMode: meta.researchMode,
      raw,
      requestModel: model,
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return {
      ok: false,
      error: message,
      errorCategory: 'network',
    }
  }
}

export function isOracleOauthRetryCategory(cat: OracleProviderErrorCategory): boolean {
  return cat === 'quota' || cat === 'permission'
}
