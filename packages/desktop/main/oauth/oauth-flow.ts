/**
 * P5-5 T3 — OAuth login flow wrapper
 *
 * Wraps pi-ai's `openaiCodexOAuthProvider.login()` with:
 *   - per-app concurrency lock (only one active flow at a time)
 *   - AbortController for `oauth:cancel` IPC
 *   - 5-minute timeout
 *   - progress event emission through an injected emit function
 *
 * Reference: spec docs/superpowers/specs/2026-05-28-p5-5-oauth-codex-
 * design.md §4.
 */
import { shell } from 'electron'
import { openaiCodexOAuthProvider } from '@earendil-works/pi-ai/oauth'
import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
import type { OauthStore } from './oauth-store'

export type OauthProgressEmit = (payload: {
  providerId: string
  message: string
  kind?: 'info' | 'warn' | 'error' | 'done'
}) => void

export interface OauthFlowDeps {
  store: OauthStore
  emit: OauthProgressEmit
  /**
   * Called after successful login + storage. Implementations wire this
   * to providerStore.update() to set `oauthTokenRef` and `useOauth:
   * true` on the matching ProviderProfile, then broadcast session-
   * updated.
   */
  onLoginSuccess: (input: { providerId: string; oauthTokenRef: string }) => void
  /** Default 5 * 60_000 ms. Tests override to keep wall-clock cheap. */
  timeoutMs?: number
  /** For tests: override the actual login function. */
  loginOverride?: (callbacks: {
    onAuth: (info: { url: string; instructions?: string }) => void
    onPrompt: (prompt: { message: string }) => Promise<string>
    onProgress?: (message: string) => void
    onManualCodeInput?: () => Promise<string>
    originator?: string
    signal?: AbortSignal
  }) => Promise<OAuthCredentials>
  /** For tests: override shell.openExternal. Default uses Electron's. */
  openExternalOverride?: (url: string) => Promise<void>
}

interface ActiveFlow {
  providerId: string
  abortController: AbortController
  startedAt: string
  currentMessage: string
}

export type StartLoginResult =
  | { ok: true }
  | {
      ok: false
      error: 'oauth-in-progress' | 'cancelled' | 'timeout' | 'pi-ai-error'
      message?: string
    }

export class OauthFlow {
  private active: ActiveFlow | null = null

  constructor(private readonly deps: OauthFlowDeps) {}

  status():
    | { active: false }
    | { active: true; providerId: string; startedAt: string; currentMessage: string } {
    if (!this.active) return { active: false }
    return {
      active: true,
      providerId: this.active.providerId,
      startedAt: this.active.startedAt,
      currentMessage: this.active.currentMessage,
    }
  }

  cancel(): { ok: true } {
    if (this.active) {
      this.active.abortController.abort()
    }
    return { ok: true }
  }

  /** Begin OAuth login for the given providerId. Returns immediately
   *  with start status; actual completion fires through emit + the
   *  provider store update on success. */
  async startLogin(input: { providerId: string }): Promise<StartLoginResult> {
    if (this.active) {
      return { ok: false, error: 'oauth-in-progress' }
    }

    const abortController = new AbortController()
    const startedAt = new Date().toISOString()
    const flow: ActiveFlow = {
      providerId: input.providerId,
      abortController,
      startedAt,
      currentMessage: '初始化授权流程…',
    }
    this.active = flow

    const emit = (message: string, kind: 'info' | 'warn' | 'error' | 'done' = 'info') => {
      flow.currentMessage = message
      this.deps.emit({ providerId: input.providerId, message, kind })
    }

    const timeoutMs = this.deps.timeoutMs ?? 5 * 60_000
    const timeoutId = setTimeout(() => {
      if (this.active === flow) {
        abortController.abort()
        emit('授权超时 (5 分钟未完成)', 'error')
      }
    }, timeoutMs)

    try {
      emit('开启本地回调监听…')

      const openExternal =
        this.deps.openExternalOverride ?? ((url: string) => shell.openExternal(url))

      const callbacks = {
        onAuth: (info: { url: string; instructions?: string }) => {
          emit('正在打开浏览器登录页…')
          void openExternal(info.url)
        },
        onPrompt: async (_prompt: { message: string }) => {
          // v1 does not surface manual paste UX through prompt callback.
          // We reject — the browser flow is the primary path; users
          // who can't auto-redirect can still use the URL shown in the
          // inline progress strip.
          emit('需要交互式输入，但 v1 不支持手动粘贴', 'error')
          throw new Error('OauthFlow: onPrompt unsupported in v1')
        },
        onProgress: (message: string) => {
          emit(message)
        },
        signal: abortController.signal,
      }

      const credentials = this.deps.loginOverride
        ? await this.deps.loginOverride(callbacks)
        : await openaiCodexOAuthProvider.login(callbacks)

      emit('授权码已收到，正在交换 token…')
      const ref = this.deps.store.save(input.providerId, credentials)
      emit('授权完成，绑定中…')
      this.deps.onLoginSuccess({ providerId: input.providerId, oauthTokenRef: ref })
      emit('授权成功', 'done')

      return { ok: true }
    } catch (err) {
      if (
        (err as Error)?.name === 'AbortError' ||
        abortController.signal.aborted
      ) {
        // Distinguish timeout (which sets aborted via the setTimeout
        // above) from user-cancel by checking whether the timeout
        // handler had already fired its emit.
        const wasTimedOut = flow.currentMessage.includes('超时')
        if (wasTimedOut) {
          return { ok: false, error: 'timeout', message: flow.currentMessage }
        }
        emit('用户取消了授权', 'warn')
        return { ok: false, error: 'cancelled' }
      }
      const message = err instanceof Error ? err.message : String(err)
      emit(`授权失败: ${message}`, 'error')
      return { ok: false, error: 'pi-ai-error', message }
    } finally {
      clearTimeout(timeoutId)
      if (this.active === flow) this.active = null
    }
  }
}
