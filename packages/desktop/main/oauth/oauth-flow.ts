/**
 * P5-5 / P9 2A — OAuth login flow wrapper
 *
 * Wraps ProviderAdapter.login with:
 *   - per-app concurrency lock (only one active flow at a time)
 *   - AbortController for `oauth:cancel` IPC
 *   - 5-minute timeout
 *   - discriminated progress events (browser / manual-code / device-code)
 */
import { shell } from 'electron'
import type { OAuthCredentials } from '@earendil-works/pi-ai/oauth'
import type { OauthStore } from './oauth-store'
import { adapterForOauthProvider } from '../providers/adapter/adapters'
import type { OAuthProviderKey, OauthProgressEvent } from '../../shared/ipc-contract'

export type OauthProgressEmit = (payload: OauthProgressEvent) => void

export interface OauthFlowDeps {
  store: OauthStore
  emit: OauthProgressEmit
  onLoginSuccess: (
    input: { providerId: string; oauthTokenRef: string },
  ) => void | Promise<void>
  resolveOauthProviderKey: (providerId: string) => OAuthProviderKey
  timeoutMs?: number
  loginOverride?: (callbacks: {
    onAuth: (info: { url: string; instructions?: string }) => void
    onPrompt: (prompt: { message: string }) => Promise<string>
    onProgress?: (message: string) => void
    onManualCodeInput?: () => Promise<string>
    notify?: (event: {
      type: 'device_code'
      userCode: string
      verificationUri: string
      expiresIn?: number
    }) => void
    originator?: string
    signal?: AbortSignal
  }) => Promise<OAuthCredentials>
  openExternalOverride?: (url: string) => Promise<void>
}

interface ActiveFlow {
  providerId: string
  abortController: AbortController
  startedAt: string
  currentMessage: string
  pendingCodeResolver: ((code: string) => void) | null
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

  submitCode(input: { code: string }):
    | { ok: true }
    | { ok: false; error: 'no-pending' | 'no-active-flow' } {
    if (!this.active) return { ok: false, error: 'no-active-flow' }
    if (!this.active.pendingCodeResolver) return { ok: false, error: 'no-pending' }
    const resolver = this.active.pendingCodeResolver
    this.active.pendingCodeResolver = null
    resolver(input.code.trim())
    return { ok: true }
  }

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
      pendingCodeResolver: null,
    }
    this.active = flow

    const emitStatus = (
      message: string,
      kind: 'info' | 'warn' | 'error' | 'done' | 'awaiting-code' = 'info',
    ) => {
      flow.currentMessage = message
      this.deps.emit({
        providerId: input.providerId,
        phase: 'status',
        message,
        kind,
      })
    }

    const awaitManualCode = () =>
      new Promise<string>((resolve, reject) => {
        if (abortController.signal.aborted) {
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          return
        }
        flow.pendingCodeResolver = resolve
        const message = '请从浏览器复制授权码后粘贴到此处'
        flow.currentMessage = message
        this.deps.emit({
          providerId: input.providerId,
          phase: 'manual-code',
          message,
          kind: 'awaiting-code',
        })
        abortController.signal.addEventListener('abort', () => {
          if (flow.pendingCodeResolver === resolve) {
            flow.pendingCodeResolver = null
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          }
        })
      })

    const timeoutMs = this.deps.timeoutMs ?? 5 * 60_000
    const timeoutId = setTimeout(() => {
      if (this.active === flow) {
        abortController.abort()
        emitStatus('授权超时 (5 分钟未完成)', 'error')
      }
    }, timeoutMs)

    try {
      emitStatus('开启本地回调监听…')

      const openExternal =
        this.deps.openExternalOverride ?? ((url: string) => shell.openExternal(url))

      const callbacks = {
        onAuth: (info: { url: string; instructions?: string }) => {
          flow.currentMessage = '正在打开浏览器登录页…'
          this.deps.emit({
            providerId: input.providerId,
            phase: 'browser',
            message: flow.currentMessage,
            uri: info.url,
            kind: 'info',
          })
          void openExternal(info.url)
        },
        onPrompt: async (_prompt: { message: string }) => awaitManualCode(),
        onManualCodeInput: () => awaitManualCode(),
        notify: (event: {
          type: 'device_code'
          userCode: string
          verificationUri: string
          intervalSeconds?: number
          expiresInSeconds?: number
        }) => {
          const message = `设备码授权：在浏览器打开 ${event.verificationUri} 并输入 ${event.userCode}`
          flow.currentMessage = message
          this.deps.emit({
            providerId: input.providerId,
            phase: 'device-code',
            message,
            userCode: event.userCode,
            verificationUri: event.verificationUri,
            ...(typeof event.expiresInSeconds === 'number'
              ? {
                  expiresAt: new Date(
                    Date.now() + event.expiresInSeconds * 1000,
                  ).toISOString(),
                }
              : {}),
            kind: 'awaiting-code',
          })
          // xAI reports its device authorization page through `notify`
          // instead of `onAuth`, so this branch owns the browser handoff.
          void openExternal(event.verificationUri)
        },
        onProgress: (message: string) => {
          emitStatus(message)
        },
        signal: abortController.signal,
      }

      const oauthProviderKey = this.deps.resolveOauthProviderKey(input.providerId)
      const credentials = this.deps.loginOverride
        ? await this.deps.loginOverride(callbacks)
        : await adapterForOauthProvider(oauthProviderKey).login(callbacks)

      emitStatus('授权码已收到，正在交换 token…')
      const credExtras = credentials as unknown as { email?: unknown }
      const email = typeof credExtras.email === 'string' ? credExtras.email : undefined
      const ref = this.deps.store.save(
        input.providerId,
        credentials,
        oauthProviderKey,
        undefined,
        {
          label: email ?? oauthProviderKey,
          ...(email ? { email } : {}),
        },
      )
      emitStatus('授权完成，绑定中…')
      await this.deps.onLoginSuccess({ providerId: input.providerId, oauthTokenRef: ref })
      emitStatus('授权成功', 'done')

      return { ok: true }
    } catch (err) {
      if (
        (err as Error)?.name === 'AbortError' ||
        abortController.signal.aborted
      ) {
        const wasTimedOut = flow.currentMessage.includes('超时')
        if (wasTimedOut) {
          return { ok: false, error: 'timeout', message: flow.currentMessage }
        }
        emitStatus('用户取消了授权', 'warn')
        return { ok: false, error: 'cancelled' }
      }
      const message = err instanceof Error ? err.message : String(err)
      emitStatus(`授权失败: ${message}`, 'error')
      return { ok: false, error: 'pi-ai-error', message }
    } finally {
      clearTimeout(timeoutId)
      if (this.active === flow) this.active = null
    }
  }
}
