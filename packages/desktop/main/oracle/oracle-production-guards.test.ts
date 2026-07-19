/**
 * Production source guards — fail if the six #98027 live defects reappear.
 * Asserts shipped source + module contracts (not green mocks alone).
 * Avoids importing oracle-service (pulls electron-store providerStore).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createXaiAdapter, XAI_OFFICIAL_BASE_URL } from '../providers/adapter/adapters'
import { extractResearchMetadata } from './xai-research-client'
import { ORCHESTRATOR_TOOLS } from '../sessions/orchestrator-tools'

function read(rel: string): string {
  // vitest cwd is packages/desktop
  return readFileSync(join(process.cwd(), rel), 'utf-8')
}

describe('Oracle production guards (#98027)', () => {
  it('oracle-runner has no createRequire and no void adapter / profile.baseURL research fallback', () => {
    const src = read('main/oracle/oracle-runner.ts')
    expect(src).not.toMatch(/\bcreateRequire\b/)
    expect(src).not.toMatch(/void adapter\b/)
    expect(src).not.toMatch(/baseURL = route\.profile\.baseURL/)
    expect(src).toMatch(/from '@muses\/writing-prompts'/)
    expect(src).toMatch(/auth\.baseUrl/)
    expect(src).toMatch(/authMode === 'api_key'/)
    expect(src).not.toMatch(/activeRoute\.kind === 'xai-api-key'/)
    // Single-profile OAuth fallback: method must not filter isOauth(p)
    expect(src).toMatch(/resolveSelectedXaiOauthOnly/)
    const fallbackBody = src.slice(src.indexOf('resolveSelectedXaiOauthOnly'))
    const methodEnd = fallbackBody.indexOf('\n  private async invokeRoute')
    const method = methodEnd > 0 ? fallbackBody.slice(0, methodEnd) : fallbackBody.slice(0, 800)
    expect(method).not.toMatch(/isOauth\(/)
    expect(method).toMatch(/activeOauthAccountRef/)
    // invokeRoute honors route.authMode for oauth
    expect(src).toMatch(/route\.authMode === 'oauth'/)
    expect(src).toMatch(/oauthAccountRef/)
    // Env API-key eligibility without requiring inline apiKey (#98873)
    expect(src).toMatch(/hasConfiguredApiKeyAuth|apiKeySource === 'env'/)
    expect(src).toMatch(/routeAuthModeOf/)
    expect(src).not.toMatch(/p\.apiKey \? 'api_key' : 'unknown'/)
    // Offline rail must bind AgentRuntime — never canned 知识库推断 (#99474)
    expect(src).not.toMatch(/知识库推断/)
    expect(src).toMatch(/executeGeneric/)
    expect(src).not.toMatch(/profiles\[0\]/)
    expect(src).toMatch(/getRoutingDefaults/)
    expect(src).toMatch(/extractModelSourceUrlById/)
    expect(src).toMatch(/matched: true/)
    expect(src).toMatch(/route\.matched/)
  })

  it('xAI adapter toRequestAuth pins official baseUrl for api_key and oauth', () => {
    const adapter = createXaiAdapter()
    const api = adapter.toRequestAuth({ mode: 'api_key', apiKey: 'k' })
    expect(api.baseUrl).toBe(XAI_OFFICIAL_BASE_URL)
    const oauth = adapter.toRequestAuth({
      mode: 'oauth',
      credentials: {
        refresh: 'r',
        access: 'a',
        expires: Date.now() + 60_000,
      } as never,
    })
    expect(oauth.baseUrl).toBe(XAI_OFFICIAL_BASE_URL)
  })

  it('xai client only counts web_search_call / x_search_call; validates 2xx body status', () => {
    const src = read('main/oracle/xai-research-client.ts')
    expect(src).toMatch(/type === 'web_search_call'/)
    expect(src).not.toMatch(/type === 'web_search_call' \|\| type === 'web_search'/)
    expect(src).toMatch(/res\.status < 200 \|\| res\.status >= 300/)
    expect(src).toMatch(/validateResponsesBody/)
    expect(src).toMatch(/status === 'failed'|status === 'incomplete'/)
    expect(src).toMatch(/status !== 'completed'/)
    expect(src).toMatch(/typeof c === 'string'/)
    expect(src).toMatch(/isHostedCallExecutedStatus|isStructurallyValidTerminalOutput/)
    const meta = extractResearchMetadata({
      output: [{ type: 'web_search' }, { type: 'output_text', text: 'x' }],
    })
    expect(meta.usedServerTools).toEqual([])
  })

  it('orchestrator tools include oracle; session uses shared runner; public IPC blocks oracle', () => {
    expect(ORCHESTRATOR_TOOLS.some((t) => t.name === 'oracle')).toBe(true)
    const sessionSrc = read('main/ipc/session-handlers.ts')
    expect(sessionSrc).toMatch(/agent === 'oracle'/)
    expect(sessionSrc).toMatch(/getSharedOracleRunner/)
    const orchSrc = read('main/ipc/orchestrator-handlers.ts')
    expect(orchSrc).toMatch(/cannot be dispatched via public orchestrator:dispatch-agent/)
    expect(orchSrc).not.toMatch(/new OracleRunner\(/)
    expect(orchSrc).not.toMatch(/getSharedOracleRunner/)
  })

  it('handlers use multi-run registry + identity cancel (not cancel-all only)', () => {
    const handlers = read('main/ipc/oracle-handlers.ts')
    expect(handlers).not.toMatch(/let activeRun:/)
    expect(handlers).toMatch(/registerOracleRun/)
    expect(handlers).toMatch(/abortOracleRun/)
    expect(handlers).toMatch(/runId required for identity-addressed cancel/)
    // Gate registered before broadcast; decision MUST be awaited (#98735)
    expect(handlers).toMatch(/waitForToolCallConsent|registerToolCallGate/)
    expect(handlers).toMatch(/await decisionPromise|await waitForToolCallConsent/)
    expect(handlers).not.toMatch(/const decision = new Promise/)
    const service = read('main/oracle/oracle-service.ts')
    expect(service).toMatch(/from '\.\/oracle-run-registry'/)
    expect(service).toMatch(/getRoutingDefaults/)
    expect(service).toMatch(/executeGeneric/)
    expect(service).toMatch(/PipelineHost\.get/)
    expect(service).not.toMatch(/activeRuns = new Map/)
    const registry = read('main/oracle/oracle-run-registry.ts')
    expect(registry).toMatch(/activeRuns = new Map/)
    expect(registry).toMatch(/export function abortOracleRun/)
  })

  it('session store exposes durable pending segment patch used by oracle + chat handlers', () => {
    const storeSrc = read('main/sessions/session-store.ts')
    expect(storeSrc).toMatch(/patchPendingAssistantSegments/)
    const handlers = read('main/ipc/oracle-handlers.ts')
    expect(handlers).toMatch(/patchPendingAssistantSegments/)
    const session = read('main/ipc/session-handlers.ts')
    expect(session).toMatch(/patchPendingAssistantSegments/)
    expect(session).toMatch(/consentPreview/)
  })

  it('public orchestrator IPC cannot run Oracle without chat consent path', () => {
    const orch = read('main/ipc/orchestrator-handlers.ts')
    expect(orch).toMatch(/cannot be dispatched via public orchestrator:dispatch-agent/)
    expect(orch).not.toMatch(/consentAccepted: true/)
  })

  it('no standalone oracle:run IPC handler or contract (#99269)', () => {
    const handlers = read('main/ipc/oracle-handlers.ts')
    expect(handlers).not.toMatch(/'oracle:run'/)
    expect(handlers).toMatch(/'oracle:run-in-session'/)
    expect(handlers).toMatch(/broadcastSessionUpdated\(store, loc\)/)
    expect(handlers).toMatch(/event:chat-streaming-done/)
    expect(handlers).not.toMatch(/broadcast\('event:session-updated', \{ id: payload\.sessionId \}\)/)
    expect(handlers).not.toMatch(/readSessionEither\(store, bookManager, sessionId\)/)
    const contract = read('shared/ipc-contract.ts')
    // request map must not advertise oracle:run channel
    expect(contract).not.toMatch(/'oracle:run':\s*\{/)
    expect(contract).toMatch(/'oracle:run-in-session'/)
    const preload = read('preload/index.ts')
    expect(preload).not.toMatch(/ipcRenderer\.invoke\('oracle:run'/)
  })

  it('default xAI API-key route pins multi-agent model (#99237)', () => {
    const src = read('main/oracle/oracle-runner.ts')
    // xai-api-key branch assigns ORACLE_MULTI_AGENT_MODEL, not firstEnabledModel alone
    const idx = src.indexOf("kind: 'xai-api-key'")
    expect(idx).toBeGreaterThan(0)
    const slice = src.slice(idx, idx + 250)
    expect(slice).toMatch(/ORACLE_MULTI_AGENT_MODEL/)
    expect(slice).not.toMatch(/firstEnabledModel\(xaiApi\)/)
  })

  it('run-oracle-flow has no confirm() fallback; skill + scratch ensure session', () => {
    const flow = read('renderer/src/oracle/run-oracle-flow.ts')
    expect(flow).not.toMatch(/\.confirm\s*\(/)
    expect(flow).toMatch(/ensureOracleSessionId/)
    expect(flow).toMatch(/runOracleFromSkill/)
    expect(flow).toMatch(/createScratch/)
  })

  it('Sidebar/Composer do not pre-ensure before parse (#102986)', () => {
    const sidebar = read('renderer/src/components/sidebar/SidebarContent.tsx')
    expect(sidebar).toMatch(/runOracleFromSlash\(\s*['"]\/oracle['"]\s*,\s*api\s*,\s*activeTabId\s*\)/)
    expect(sidebar).not.toMatch(/ensureOracleSessionId\s*\(/)

    const composer = read('renderer/src/components/canvas/Composer.tsx')
    expect(composer).toMatch(/runOracleFromSkill\(\s*trigger\s*,\s*api\s*,\s*sessionId\s*\)/)
    // runOracleEntry must not pre-call ensure before shared parse→ensure→run order
    expect(composer).not.toMatch(/ensureOracleSessionId\s*\(/)
  })
})
