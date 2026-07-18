import { useEffect, useState } from 'react'
import { IconChevronDown } from '../icons'
import type { ProviderProfile, OAuthProviderKey } from '../../../../shared/ipc-contract'
import { OauthAuthSection } from './OauthAuthSection'

// IconEye and IconEyeOff defined locally since they are not exported by icons.tsx
const IconEye = ({ size = 16 }: { size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
)

const IconEyeOff = ({ size = 16 }: { size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
    <line x1="1" y1="1" x2="23" y2="23" />
  </svg>
)

export interface ProviderConnectionFormProps {
  profile: ProviderProfile
  envVarDefault?: string                  // from preset catalog
  requiresApiKey?: boolean                // from preset (default true)
  isCustom: boolean
  /** P5-5: preset's oauthProviderKey when set — renders 身份验证 section. */
  oauthProviderKey?: OAuthProviderKey
  onSave: (patch: Partial<ProviderProfile>) => Promise<void>
  onDelete?: () => Promise<void>          // custom only
  onTestDraft: (draft: ProviderProfile) => Promise<{ ok: boolean; latencyMs: number; error?: string }>
}

export function ProviderConnectionForm({
  profile,
  envVarDefault,
  requiresApiKey = true,
  isCustom,
  oauthProviderKey,
  onSave,
  onDelete,
  onTestDraft,
}: ProviderConnectionFormProps) {
  const [draft, setDraft] = useState<ProviderProfile>(profile)
  const [showKey, setShowKey] = useState(false)
  const [advOpen, setAdvOpen] = useState(false)
  const [testStatus, setTestStatus] = useState<'idle' | 'running' | 'ok' | 'err'>('idle')
  const [testMsg, setTestMsg] = useState('')

  useEffect(() => {
    setDraft(profile)
    setTestStatus('idle')
    setTestMsg('')
  }, [profile.id])

  // Sync server-owned fields when parent updates the same profile id
  // (OAuth login / account select / active delete / addModel), without
  // clobbering dirty user-edited fields like apiKey, baseURL, label, etc.
  useEffect(() => {
    setDraft((d) => {
      const next: ProviderProfile = {
        ...d,
        models: profile.models,
        isEnabled: profile.isEnabled,
      }
      if (profile.authMode !== undefined) next.authMode = profile.authMode
      if (profile.useOauth !== undefined) next.useOauth = profile.useOauth
      else delete next.useOauth
      if (profile.lastTest !== undefined) next.lastTest = profile.lastTest
      if (profile.activeOauthAccountRef !== undefined) {
        next.activeOauthAccountRef = profile.activeOauthAccountRef
      } else {
        delete next.activeOauthAccountRef
      }
      if (profile.oauthTokenRef !== undefined) {
        next.oauthTokenRef = profile.oauthTokenRef
      } else {
        delete next.oauthTokenRef
      }
      return next
    })
  }, [
    profile.models,
    profile.lastTest,
    profile.authMode,
    profile.useOauth,
    profile.activeOauthAccountRef,
    profile.oauthTokenRef,
    profile.isEnabled,
  ])

  const setField = <K extends keyof ProviderProfile>(k: K, v: ProviderProfile[K]) =>
    setDraft((d) => ({ ...d, [k]: v }))

  const envVarName = draft.apiKeyEnv ?? envVarDefault ?? ''
  const canEnv = envVarName.length > 0
  const canSave =
    draft.label.trim() !== '' &&
    draft.baseURL.trim() !== '' &&
    (!requiresApiKey ||
      (draft.apiKeySource === 'env' && envVarName.length > 0) ||
      (draft.apiKeySource === 'manual' && (draft.apiKey === '***' || draft.apiKey.trim().length > 0)))

  const handleSave = async () => { if (canSave) await onSave(draft) }

  const handleTest = async () => {
    setTestStatus('running')
    try {
      const r = await onTestDraft(draft)
      setTestStatus(r.ok ? 'ok' : 'err')
      setTestMsg(r.ok ? `${r.latencyMs}ms` : (r.error ?? '失败'))
    } catch (e) {
      setTestStatus('err')
      setTestMsg(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className="prov-card">
      {requiresApiKey && (
        <div className="prov-section">
          <div className="prov-section-title">连接方式</div>
          <label className="prov-radio">
            <input
              type="radio"
              name={`conn-${profile.id}`}
              checked={draft.apiKeySource === 'env'}
              disabled={!canEnv}
              onChange={() => setField('apiKeySource', 'env')}
            />
            <span>使用环境变量 <code>{envVarName || '(未设)'}</code></span>
          </label>
          <label className="prov-radio">
            <input
              type="radio"
              name={`conn-${profile.id}`}
              checked={draft.apiKeySource === 'manual'}
              onChange={() => setField('apiKeySource', 'manual')}
            />
            <span>手动输入 API key</span>
          </label>
        </div>
      )}

      {requiresApiKey && draft.apiKeySource === 'manual' && (
        <div className="prov-section">
          <div className="prov-label-row">
            <label className="prov-label">API key</label>
          </div>
          <div className="prov-key-row">
            <input
              className="settings-input"
              type={showKey ? 'text' : 'password'}
              value={draft.apiKey === '***' ? '' : draft.apiKey}
              placeholder={draft.apiKey === '***' ? '已保存（输入新值覆盖）' : 'sk-…'}
              onChange={(e) => setField('apiKey', e.target.value)}
            />
            <button
              className="prov-eye"
              type="button"
              onClick={() => setShowKey((s) => !s)}
              title={showKey ? '隐藏' : '显示'}
            >
              {showKey ? <IconEyeOff size={13} /> : <IconEye size={13} />}
            </button>
          </div>
        </div>
      )}

      {/* P5-5 — OAuth tri-state section, only rendered for presets with oauthProviderKey */}
      <OauthAuthSection
        profile={profile}
        {...(oauthProviderKey ? { oauthProviderKey } : {})}
        onUseOauthChange={async (useOauth) => {
          // Explicit reconnect (OAuth enable or API-key switch) must re-enable
          // the provider after fail-closed active-delete (isEnabled=false).
          await onSave({ useOauth, isEnabled: true })
        }}
      />

      {isCustom && (
        <div className="prov-section">
          <div className="prov-label-row">
            <label className="prov-label">Label</label>
          </div>
          <input
            className="settings-input"
            value={draft.label}
            onChange={(e) => setField('label', e.target.value)}
          />
        </div>
      )}

      {/* Ship4 B4 (E22): dialect selector — custom only (presets take their
          dialect from the pi-ai registry; rendering it there would be a dead
          control). Absent ≡ openai-chat, so existing profiles read as the
          first option without migration. */}
      {isCustom && (
        <div className="prov-section">
          <div className="prov-section-title">接口方言</div>
          {(
            [
              ['openai-chat', 'OpenAI Chat'],
              ['anthropic', 'Anthropic'],
              ['openai-responses', 'OpenAI Responses'],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="prov-radio">
              <input
                type="radio"
                name={`transport-${profile.id}`}
                checked={(draft.transport ?? 'openai-chat') === value}
                onChange={() => setField('transport', value)}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      )}

      <button
        className={`prov-adv-toggle${advOpen ? ' is-open' : ''}`}
        onClick={() => setAdvOpen((o) => !o)}
        type="button"
      >
        <span>高级设置</span>
        <IconChevronDown size={11} />
      </button>
      {advOpen && (
        <div className="prov-adv">
          <div className="settings-field">
            <div className="settings-field-label"><span>Base URL</span></div>
            <div className="settings-field-control">
              <input
                className="settings-input"
                value={draft.baseURL}
                onChange={(e) => setField('baseURL', e.target.value)}
              />
            </div>
          </div>
          <div className="settings-field">
            <div className="settings-field-label">
              <span>Temperature</span>
              <span className="settings-field-hint">{draft.temperature.toFixed(2)}</span>
            </div>
            <div className="settings-field-control">
              <input
                className="settings-range"
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={draft.temperature}
                onChange={(e) => setField('temperature', Number(e.target.value))}
              />
            </div>
          </div>
          <div className="settings-field">
            <div className="settings-field-label"><span>Max tokens</span></div>
            <div className="settings-field-control">
              <input
                className="settings-input settings-input-num"
                type="number"
                value={draft.maxTokens ?? 4096}
                onChange={(e) => setField('maxTokens', Number(e.target.value))}
              />
            </div>
          </div>
        </div>
      )}

      <div className="prov-actions">
        <button className="settings-btn-ghost" onClick={handleTest} disabled={testStatus === 'running'}>
          {testStatus === 'running' ? '测试中…' : '测试连接'}
        </button>
        {testStatus === 'ok' && <span className="prov-test-ok">✓ {testMsg}</span>}
        {testStatus === 'err' && <span className="prov-test-err">✗ {testMsg.slice(0, 40)}</span>}
        <div className="prov-actions-spacer" />
        <button className="settings-btn-primary" onClick={handleSave} disabled={!canSave}>
          保存设置
        </button>
        {isCustom && onDelete && (
          <button className="settings-btn-ghost prov-btn-delete" onClick={onDelete}>
            删除
          </button>
        )}
      </div>
    </div>
  )
}
