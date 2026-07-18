/**
 * Shared OracleRunner + multi-run abort registry.
 * Single production entry for IPC handlers, session chat dispatch, and orchestrator.
 */
import {
  OracleRunner,
  loadOracleSystemPrompt,
  type OracleRunnerDeps,
} from './oracle-runner'
import { providerStore } from '../providers/provider-store'
import { PipelineHost } from '../pipeline-host'
import type { OauthStore } from '../oauth/oauth-store'
import {
  abortAllOracleRuns,
  abortOracleRun,
  activeOracleRunCount,
  registerOracleRun,
  unregisterOracleRun,
  __resetOracleRunRegistryForTests,
} from './oracle-run-registry'
import { selectExplicitOracleRouting, type OracleRoutingConfigSlice } from './oracle-routing-select'

export {
  abortAllOracleRuns,
  abortOracleRun,
  activeOracleRunCount,
  registerOracleRun,
  unregisterOracleRun,
}
export { selectExplicitOracleRouting } from './oracle-routing-select'

let sharedRunner: OracleRunner | null = null
let sharedDeps: OracleRunnerDeps | null = null

export function buildDefaultOracleRunnerDeps(oauthStore?: OauthStore): OracleRunnerDeps {
  const base: OracleRunnerDeps = {
    listProfiles: () => providerStore.listWithKeys(),
    loadSystemPrompt: () => loadOracleSystemPrompt(),
    executeGeneric: async (req) => {
      const host = PipelineHost.get()
      return host.buildAgentRuntime(host.bus).execute(req)
    },
    getRoutingDefaults: () => {
      try {
        const d = providerStore.getRoutingConfig().defaults
        if (d?.provider && d?.model) {
          return {
            provider: d.provider,
            model: d.model,
            ...(typeof d.temperature === 'number' ? { temperature: d.temperature } : {}),
            ...(typeof d.maxTokens === 'number' ? { maxTokens: d.maxTokens } : {}),
          }
        }
      } catch {
        // ignore
      }
      return undefined
    },
  }
  return {
    ...base,
    getRoutingOracle: () => {
      try {
        return selectExplicitOracleRouting(
          providerStore.getRoutingConfig() as OracleRoutingConfigSlice,
        )
      } catch {
        return undefined
      }
    },
    ...(oauthStore ? { oauthStore } : {}),
  }
}

export function configureSharedOracleRunner(deps: OracleRunnerDeps): OracleRunner {
  sharedDeps = deps
  sharedRunner = new OracleRunner(deps)
  return sharedRunner
}

export function getSharedOracleRunner(): OracleRunner {
  if (!sharedRunner) {
    sharedRunner = new OracleRunner(sharedDeps ?? buildDefaultOracleRunnerDeps())
  }
  return sharedRunner
}

export function __resetOracleServiceForTests(): void {
  sharedRunner = null
  sharedDeps = null
  __resetOracleRunRegistryForTests()
}
