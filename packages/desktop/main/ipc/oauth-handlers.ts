/**
 * P5-5 / P9 2A — OAuth IPC handlers
 *
 * Channels:
 *   - oauth:start / status / cancel / submit-code
 *   - oauth:list-accounts / rename-account / select-account / delete-account
 *
 * Broadcasts discriminated `event:oauth-progress`.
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
  /** New login becomes the active account on the provider profile. */
  onLoginSuccess: (
    input: { providerId: string; oauthTokenRef: string },
  ) => void | Promise<void>
  /**
   * Select an existing account as active (authMode oauth + refs).
   * Called only after store validates the ref.
   */
  onSelectAccount: (input: { providerId: string; oauthTokenRef: string }) => void
  /**
   * Disconnect when the active account is deleted: fail-closed —
   * retain authMode=oauth / useOauth=true, clear refs, set isEnabled=false.
   * Must NOT auto-select another account or fall back to API key.
   */
  onDisconnectOauth: (input: { providerId: string }) => void
  /** Resolve active oauth account ref for a provider profile (if any). */
  getActiveOauthAccountRef: (providerId: string) => string | undefined
  resolveOauthProviderKey: (providerId: string) => OAuthProviderKey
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

  ipcMain.handle(
    'oauth:list-accounts',
    async (_e, input: IpcRequest['oauth:list-accounts'] = {}) => {
      return {
        accounts: deps.store.listAccounts(input.providerId),
      } satisfies IpcResponse['oauth:list-accounts']
    },
  )

  ipcMain.handle(
    'oauth:rename-account',
    async (_e, input: IpcRequest['oauth:rename-account']) => {
      return {
        account: deps.store.rename(input.ref, input.label),
      } satisfies IpcResponse['oauth:rename-account']
    },
  )

  ipcMain.handle(
    'oauth:select-account',
    async (_e, input: IpcRequest['oauth:select-account']) => {
      // Look up globally by ref first so provider-mismatch is reachable.
      const account = deps.store.listAccounts().find((a) => a.ref === input.ref)
      if (!account) {
        return {
          ok: false as const,
          error: 'not-found' as const,
          message: `OAuth account ${input.ref} not found`,
        }
      }
      if (account.providerId !== input.providerId) {
        return {
          ok: false as const,
          error: 'provider-mismatch' as const,
          message: 'Account belongs to a different provider',
        }
      }
      if (account.status === 'invalid') {
        return {
          ok: false as const,
          error: 'invalid' as const,
          message: 'Account credentials are corrupt; re-authorize required',
        }
      }
      deps.onSelectAccount({ providerId: input.providerId, oauthTokenRef: input.ref })
      return { ok: true as const }
    },
  )

  ipcMain.handle(
    'oauth:delete-account',
    async (_e, input: IpcRequest['oauth:delete-account']) => {
      const accounts = deps.store.listAccounts(input.providerId)
      const account = accounts.find((a) => a.ref === input.ref)
      if (!account) {
        return {
          ok: false as const,
          error: 'not-found' as const,
          message: `OAuth account ${input.ref} not found`,
        }
      }
      const activeRef = deps.getActiveOauthAccountRef(input.providerId)
      const wasActive = activeRef === input.ref
      deps.store.delete(input.ref)
      if (wasActive) {
        deps.onDisconnectOauth({ providerId: input.providerId })
      }
      return { ok: true as const, disconnected: wasActive }
    },
  )

  return flow
}
