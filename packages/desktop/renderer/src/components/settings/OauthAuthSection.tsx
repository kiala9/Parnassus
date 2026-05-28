/**
 * P5-5 T5 — 身份验证 section for ProviderConnectionForm
 *
 * Renders one of three states:
 *   1. 未授权: only "通过 OAuth 登录" button
 *   2. 已授权但禁用 (oauthTokenRef set + useOauth: false): show enable toggle + 重新授权
 *   3. 已授权且启用 (oauthTokenRef set + useOauth: true): show "切回 API Key" + 重新授权
 *
 * Live progress strip subscribes to event:oauth-progress while a flow
 * is active; cancel button calls window.muses.oauth.cancel.
 */
import { useEffect, useState } from 'react'
import type { ProviderProfile, RendererEvents, OAuthProviderKey } from '../../../../shared/ipc-contract'

export interface OauthAuthSectionProps {
  profile: ProviderProfile
  /** Set by ProviderDetail from the preset's oauthProviderKey. Render
   *  nothing when undefined (preset has no OAuth path). */
  oauthProviderKey?: OAuthProviderKey
  onUseOauthChange: (useOauth: boolean) => Promise<void>
}

type ProgressEvent = RendererEvents['event:oauth-progress']

// Provider-specific copy for the 身份验证 section, keyed by oauthProviderKey
// so each OAuth provider explains its own subscription + transport. Unknown
// keys fall back to the openai-codex copy.
const OAUTH_COPY: Partial<Record<OAuthProviderKey, { loginHint: string; enabledHint: string }>> = {
  'openai-codex': {
    loginHint: '授权后可使用 ChatGPT Plus / Team / Enterprise 订阅的 Codex 配额，无需 API Key。',
    enabledHint: '启用 OAuth 后, 请求将使用 Responses 传输, 而非 Chat Completions。',
  },
  anthropic: {
    loginHint: '授权后可使用 Claude Pro / Max 订阅配额，无需 API Key。',
    enabledHint:
      '启用 OAuth 后, 请求将使用 Anthropic Messages 传输并附带 Claude Code 身份头。严肃长文生成建议改用 API Key（更干净的系统提示）。',
  },
}

export function OauthAuthSection({
  profile,
  oauthProviderKey,
  onUseOauthChange,
}: OauthAuthSectionProps) {
  const [active, setActive] = useState(false)
  const [progress, setProgress] = useState<ProgressEvent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pasteCode, setPasteCode] = useState('')
  const [submittingCode, setSubmittingCode] = useState(false)

  useEffect(() => {
    if (!window.muses) return
    const off = window.muses.events.onOauthProgress((p) => {
      if (p.providerId !== profile.id) return
      setProgress(p)
      if (p.kind === 'done') {
        setActive(false)
        // Clear strip after a short visible "授权成功" pause.
        const t = window.setTimeout(() => setProgress(null), 1200)
        return () => window.clearTimeout(t)
      }
      if (p.kind === 'error') {
        setActive(false)
      }
      return undefined
    })
    return () => { off?.() }
  }, [profile.id])

  if (!oauthProviderKey) return null

  const hasToken = !!profile.oauthTokenRef
  const enabled = !!profile.useOauth && hasToken
  // oauthProviderKey is defined here (guarded by the early return above).
  const copy = OAUTH_COPY[oauthProviderKey] ?? OAUTH_COPY['openai-codex']!

  const startLogin = async () => {
    setError(null)
    setProgress(null)
    setActive(true)
    try {
      const result = await window.muses?.oauth.start(profile.id)
      if (result && !result.ok) {
        setError(result.message ?? result.error)
        setActive(false)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setActive(false)
    }
  }

  const cancelLogin = async () => {
    try {
      await window.muses?.oauth.cancel()
    } finally {
      setActive(false)
      setProgress(null)
      setPasteCode('')
    }
  }

  const submitCode = async () => {
    const code = pasteCode.trim()
    if (!code) return
    setSubmittingCode(true)
    setError(null)
    try {
      const result = await window.muses?.oauth.submitCode(code)
      if (result && !result.ok) {
        setError(`提交授权码失败: ${result.error}`)
      } else {
        setPasteCode('')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmittingCode(false)
    }
  }

  const toggleEnable = async (next: boolean) => {
    setError(null)
    try {
      await onUseOauthChange(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="prov-section prov-oauth-section">
      <div className="prov-label-row">
        <label className="prov-label">身份验证</label>
      </div>

      {!hasToken && !active && (
        <div className="prov-oauth-state">
          <button
            type="button"
            className="prov-oauth-btn prov-oauth-btn-primary"
            onClick={() => void startLogin()}
          >
            通过 OAuth 登录
          </button>
          <p className="prov-oauth-hint">{copy.loginHint}</p>
        </div>
      )}

      {hasToken && !enabled && !active && (
        <div className="prov-oauth-state">
          <button
            type="button"
            className="prov-oauth-btn prov-oauth-btn-primary"
            onClick={() => void toggleEnable(true)}
          >
            ✓ OAuth 已授权 (点击启用)
          </button>
          <button
            type="button"
            className="prov-oauth-btn"
            onClick={() => void startLogin()}
          >
            ↻ 重新授权
          </button>
          <p className="prov-oauth-hint">当前仍使用 API Key 请求；点击启用切换。</p>
        </div>
      )}

      {hasToken && enabled && !active && (
        <div className="prov-oauth-state">
          <button
            type="button"
            className="prov-oauth-btn prov-oauth-btn-success"
            disabled
          >
            ✓ OAuth 已启用
          </button>
          <button
            type="button"
            className="prov-oauth-btn"
            onClick={() => void toggleEnable(false)}
          >
            ⊘ 切回 API Key
          </button>
          <button
            type="button"
            className="prov-oauth-btn"
            onClick={() => void startLogin()}
          >
            ↻ 重新授权
          </button>
          <p className="prov-oauth-hint">{copy.enabledHint}</p>
        </div>
      )}

      {active && (
        <div className="prov-oauth-progress">
          <div className="prov-oauth-progress-line">
            {progress?.message ?? '初始化授权流程…'}
          </div>
          <button
            type="button"
            className="prov-oauth-btn"
            onClick={() => void cancelLogin()}
          >
            ✖ 取消
          </button>
        </div>
      )}

      {/* P5-5 follow-up: manual code paste fallback. Fires when pi-ai's
        * flow asks for the auth code (browser callback couldn't reach
        * local server — firewall, port collision, network policy). */}
      {active && progress?.kind === 'awaiting-code' && (
        <div className="prov-oauth-paste">
          <p className="prov-oauth-hint">
            从浏览器登录成功页面的 URL 中复制 <code>?code=…</code> 后的授权码，粘贴在下方:
          </p>
          <div className="prov-oauth-paste-row">
            <input
              className="settings-input"
              type="text"
              placeholder="粘贴授权码…"
              value={pasteCode}
              disabled={submittingCode}
              onChange={(e) => setPasteCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void submitCode()
                }
              }}
              autoFocus
            />
            <button
              type="button"
              className="prov-oauth-btn prov-oauth-btn-primary"
              disabled={!pasteCode.trim() || submittingCode}
              onClick={() => void submitCode()}
            >
              {submittingCode ? '提交中…' : '提交授权码'}
            </button>
          </div>
        </div>
      )}

      {!active && progress?.kind === 'done' && (
        <div className="prov-oauth-success">授权成功</div>
      )}

      {error && <div className="prov-oauth-error">授权失败: {error}</div>}
    </div>
  )
}
