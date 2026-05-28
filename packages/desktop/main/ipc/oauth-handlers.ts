/**
 * P5-5 T4 — OAuth IPC handlers
 *
 * Wires the 3-channel OAuth IPC contract:
 *   - 'oauth:start'  { providerId } → { ok }
 *   - 'oauth:status' {} → { active, providerId?, startedAt?, currentMessage? }
 *   - 'oauth:cancel' {} → { ok: true }
 *
 * Broadcasts `event:oauth-progress` { providerId, message, kind? } as
 * the flow advances. The renderer's use-oauth hook subscribes via
 * `window.muses.events.onOauthProgress`.
 *
 * Reference: spec docs/superpowers/specs/2026-05-28-p5-5-oauth-codex-
 * design.md §5.
 */
import { ipcMain } from 'electron'
import type {
  IpcRequest,
  IpcResponse,
  OAuthProviderKey,
  RendererEvents,
} from '../../shared/ipc-contract'
import { OauthFlow } from '../oauth/oauth-flow'
import type { OauthStore } from '../oauth/oauth-store'

export interface OauthHandlersDeps {
  store: OauthStore
  /** Updates ProviderProfile.useOauth + oauthTokenRef after successful login + broadcasts session-updated. */
  onLoginSuccess: (input: { providerId: string; oauthTokenRef: string }) => void
  resolveOauthProviderKey: (providerId: string) => OAuthProviderKey
  /** Broadcasts to all renderer windows. Use makeBroadcast() from session-handlers. */
  broadcast: <TName extends keyof RendererEvents>(channel: TName, payload: RendererEvents[TName]) => void
}

export function wireOauthHandlers(deps: OauthHandlersDeps): OauthFlow {
  const flow = new OauthFlow({
    store: deps.store,
    onLoginSuccess: deps.onLoginSuccess,
    resolveOauthProviderKey: deps.resolveOauthProviderKey,
    emit: (payload) => {
      deps.broadcast('event:oauth-progress', payload)
    },
  })

  ipcMain.handle('oauth:start', async (_e, input: IpcRequest['oauth:start']) => {
    return flow.startLogin(input) as Promise<IpcResponse['oauth:start']>
  })
  ipcMain.handle('oauth:status', async () => {
    return flow.status() as IpcResponse['oauth:status']
  })
  ipcMain.handle('oauth:cancel', async () => {
    return flow.cancel() as IpcResponse['oauth:cancel']
  })
  ipcMain.handle('oauth:submit-code', async (_e, input: IpcRequest['oauth:submit-code']) => {
    return flow.submitCode(input) as IpcResponse['oauth:submit-code']
  })

  return flow
}
