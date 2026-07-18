/**
 * P5-5 / P9 2A — 身份验证 section for ProviderConnectionForm
 *
 * Multi-account list (list / rename / select / delete), OAuth login,
 * Antigravity non-official ToS warning (always visible), discriminated
 * progress strip. Antigravity is OAuth-only — never offers API Key switchback.
 */
import { useCallback, useEffect, useState } from 'react'
import type {
  OauthAccountSummary,
  ProviderProfile,
  RendererEvents,
  OAuthProviderKey,
} from '../../../../shared/ipc-contract'

export interface OauthAuthSectionProps {
  profile: ProviderProfile
  oauthProviderKey?: OAuthProviderKey
  onUseOauthChange: (useOauth: boolean) => Promise<void>
}

type ProgressEvent = RendererEvents['event:oauth-progress']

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
  xai: {
    loginHint: '授权后可使用 xAI 订阅配额（设备码流程），无需 API Key。',
    enabledHint: '启用 OAuth 后请求走 xAI Responses 传输。',
  },
  'google-antigravity': {
    loginHint: 'Antigravity 仅支持 OAuth（Gemini / Claude 家族）。非 Google 官方 Vertex 通路。',
    enabledHint: '启用后走 google-gemini-cli 传输；Vertex 官方 OAuth 仍未接入，勿与 Antigravity 混淆。',
  },
}

const ANTIGRAVITY_WARNING =
  '警告：Antigravity 为非官方第三方 OAuth 通路，可能违反 Google / Anthropic 服务条款并带来账号风险。请自行评估后再登录。'

function progressKind(p: ProgressEvent | null): ProgressEvent['kind'] | undefined {
  return p?.kind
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
  const [accounts, setAccounts] = useState<OauthAccountSummary[]>([])
  const [renameDraft, setRenameDraft] = useState<Record<string, string>>({})

  const refreshAccounts = useCallback(async () => {
    const result = await window.muses?.oauth.listAccounts(profile.id)
    if (result?.accounts) setAccounts(result.accounts)
  }, [profile.id])

  useEffect(() => {
    void refreshAccounts()
  }, [refreshAccounts, profile.activeOauthAccountRef, profile.oauthTokenRef, profile.authMode])

  useEffect(() => {
    if (!window.muses) return
    const off = window.muses.events.onOauthProgress((p) => {
      if (p.providerId !== profile.id) return
      setProgress(p)
      if (progressKind(p) === 'done') {
        setActive(false)
        void refreshAccounts()
        const t = window.setTimeout(() => setProgress(null), 1200)
        return () => window.clearTimeout(t)
      }
      if (progressKind(p) === 'error') {
        setActive(false)
      }
      return undefined
    })
    return () => {
      off?.()
    }
  }, [profile.id, refreshAccounts])

  if (!oauthProviderKey) return null

  const isAntigravity = oauthProviderKey === 'google-antigravity'
  const activeRef = profile.activeOauthAccountRef ?? profile.oauthTokenRef
  const activeAccount = accounts.find((a) => a.ref === activeRef)
  const activeValid = !!activeRef && activeAccount?.status === 'valid'
  const activeInvalid = !!activeRef && activeAccount?.status === 'invalid'
  // Fail-closed after active delete: authMode stays oauth, refs cleared, disabled.
  const failClosed =
    profile.authMode === 'oauth'
    && !!profile.useOauth
    && !activeRef
    && profile.isEnabled === false
  const hasToken = !!activeRef || accounts.some((a) => a.ref !== '__store_corrupt__')
  // Enabled only when canonical oauth mode AND active summary is valid AND provider enabled.
  const enabled =
    !failClosed
    && profile.isEnabled !== false
    && (profile.authMode === 'oauth' || !!profile.useOauth)
    && activeValid
  const copy = OAUTH_COPY[oauthProviderKey] ?? OAUTH_COPY['openai-codex']!
  const awaitingCode = progressKind(progress) === 'awaiting-code'
  const deviceCode = progress?.phase === 'device-code' ? progress : null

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

  const selectAccount = async (ref: string) => {
    setError(null)
    const result = await window.muses?.oauth.selectAccount(profile.id, ref)
    if (result && !result.ok) {
      setError(result.message ?? result.error)
      return
    }
    await refreshAccounts()
  }

  const renameAccount = async (ref: string) => {
    const label = (renameDraft[ref] ?? '').trim()
    if (!label) return
    await window.muses?.oauth.renameAccount(ref, label)
    setRenameDraft((d) => {
      const next = { ...d }
      delete next[ref]
      return next
    })
    await refreshAccounts()
  }

  const deleteAccount = async (ref: string) => {
    setError(null)
    const result = await window.muses?.oauth.deleteAccount(profile.id, ref)
    if (result && !result.ok) {
      setError(result.message ?? result.error)
      return
    }
    await refreshAccounts()
  }

  const showLoginPrimary =
    (!hasToken && !active) || failClosed || (activeInvalid && !active)

  return (
    <div className="prov-section prov-oauth-section">
      <div className="prov-label-row">
        <label className="prov-label">身份验证</label>
      </div>

      {isAntigravity && (
        <div className="prov-oauth-warning" role="alert" data-testid="antigravity-warning">
          {ANTIGRAVITY_WARNING}
        </div>
      )}

      {accounts.length > 0 && (
        <ul className="prov-oauth-accounts">
          {accounts.map((account) => {
            const isActive = account.ref === activeRef
            return (
              <li
                key={account.ref}
                className={`prov-oauth-account${isActive ? ' is-active' : ''}${account.status === 'invalid' ? ' is-invalid' : ''}`}
                data-testid={`oauth-account-${account.ref}`}
              >
                <div className="prov-oauth-account-main">
                  <span className="prov-oauth-account-label">{account.label}</span>
                  {account.email ? (
                    <span className="prov-oauth-account-email">{account.email}</span>
                  ) : null}
                  <span className="prov-oauth-account-status">
                    {account.status === 'invalid'
                      ? '无效'
                      : isActive && enabled
                        ? '使用中'
                        : isActive
                          ? '待启用'
                          : '可用'}
                  </span>
                </div>
                <div className="prov-oauth-account-actions">
                  <input
                    className="settings-input prov-oauth-rename"
                    placeholder="重命名"
                    aria-label={`重命名 ${account.label}`}
                    value={renameDraft[account.ref] ?? ''}
                    onChange={(e) =>
                      setRenameDraft((d) => ({ ...d, [account.ref]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void renameAccount(account.ref)
                    }}
                  />
                  <button
                    type="button"
                    className="prov-oauth-btn"
                    disabled={account.status === 'invalid' || (isActive && enabled)}
                    onClick={() => void selectAccount(account.ref)}
                  >
                    选用
                  </button>
                  <button
                    type="button"
                    className="prov-oauth-btn"
                    onClick={() => void renameAccount(account.ref)}
                  >
                    保存名
                  </button>
                  <button
                    type="button"
                    className="prov-oauth-btn"
                    onClick={() => void deleteAccount(account.ref)}
                  >
                    删除
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {showLoginPrimary && (
        <div className="prov-oauth-state">
          <button
            type="button"
            className="prov-oauth-btn prov-oauth-btn-primary"
            onClick={() => void startLogin()}
          >
            {activeInvalid ? '重新授权 OAuth' : '通过 OAuth 登录'}
          </button>
          <p className="prov-oauth-hint">
            {failClosed
              ? isAntigravity
                ? '已断开 OAuth。Antigravity 仅支持 OAuth，请重新登录。'
                : '已断开身份验证。请重新 OAuth 登录，或明确切回 API Key。'
              : activeInvalid
                ? '当前账户凭证无效，请重新授权。不会自动回退到 API Key。'
                : copy.loginHint}
          </p>
          {failClosed && !isAntigravity && (
            <button
              type="button"
              className="prov-oauth-btn"
              onClick={() => void toggleEnable(false)}
            >
              使用 API Key
            </button>
          )}
        </div>
      )}

      {hasToken && !enabled && !active && !failClosed && !activeInvalid && (
        <div className="prov-oauth-state">
          <button
            type="button"
            className="prov-oauth-btn prov-oauth-btn-primary"
            disabled={!activeValid}
            onClick={() => void toggleEnable(true)}
          >
            ✓ OAuth 已授权 (点击启用)
          </button>
          <button
            type="button"
            className="prov-oauth-btn"
            onClick={() => void startLogin()}
          >
            ＋ 添加账户 / 重新授权
          </button>
          <p className="prov-oauth-hint">
            {isAntigravity
              ? '选用有效账户后点击启用。Antigravity 不支持 API Key。'
              : '当前仍使用 API Key 请求；选用账户后点击启用。'}
          </p>
        </div>
      )}

      {hasToken && enabled && !active && (
        <div className="prov-oauth-state">
          <button type="button" className="prov-oauth-btn prov-oauth-btn-success" disabled>
            ✓ OAuth 已启用
          </button>
          {!isAntigravity && (
            <button
              type="button"
              className="prov-oauth-btn"
              onClick={() => void toggleEnable(false)}
            >
              ⊘ 切回 API Key
            </button>
          )}
          <button
            type="button"
            className="prov-oauth-btn"
            onClick={() => void startLogin()}
          >
            ＋ 添加账户
          </button>
          <p className="prov-oauth-hint">{copy.enabledHint}</p>
        </div>
      )}

      {active && (
        <div className="prov-oauth-progress">
          <div className="prov-oauth-progress-line">
            {progress?.message ?? '初始化授权流程…'}
          </div>
          {deviceCode ? (
            <div className="prov-oauth-device" data-testid="oauth-device-code">
              <code>{deviceCode.userCode}</code>
              {deviceCode.verificationUri ? (
                <span className="prov-oauth-hint">{deviceCode.verificationUri}</span>
              ) : null}
            </div>
          ) : null}
          <button type="button" className="prov-oauth-btn" onClick={() => void cancelLogin()}>
            ✖ 取消
          </button>
        </div>
      )}

      {active && awaitingCode && progress?.phase !== 'device-code' && (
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

      {!active && progressKind(progress) === 'done' && (
        <div className="prov-oauth-success">授权成功</div>
      )}

      {error && <div className="prov-oauth-error">授权失败: {error}</div>}
    </div>
  )
}
