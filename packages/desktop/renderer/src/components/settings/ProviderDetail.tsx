import { useMemo } from 'react'
import { useProviders } from '../../hooks/use-providers'
import { ProviderConnectionForm } from './ProviderConnectionForm'
import { ProviderModelsCard } from './ProviderModelsCard'
import type { ProviderProfile } from '../../../../shared/ipc-contract'

export interface ProviderDetailProps {
  providerId: string | null
}

function formatRelative(iso: string): string {
  const then = new Date(iso).getTime()
  const diffMs = Date.now() - then
  if (diffMs < 60_000) return '刚刚'
  if (diffMs < 3600_000) return `${Math.floor(diffMs / 60_000)} 分钟前`
  if (diffMs < 86_400_000) return `${Math.floor(diffMs / 3600_000)} 小时前`
  if (diffMs < 7 * 86_400_000) return `${Math.floor(diffMs / 86_400_000)} 天前`
  return iso.slice(0, 16).replace('T', ' ')
}

function statusLabel(p: ProviderProfile): { label: string; cls: string } {
  if (!p.isEnabled) return { label: '未启用', cls: 'is-off' }
  if (!p.lastTest) return { label: '未验证', cls: 'is-untested' }
  if (p.lastTest.ok) return { label: '已连接', cls: 'is-ok' }
  return { label: '连接失败', cls: 'is-err' }
}

export function ProviderDetail({ providerId }: ProviderDetailProps) {
  const { profiles, presets, add, update, remove, test, testDraft } = useProviders()

  const view = useMemo(() => {
    if (!providerId) return null
    // configured profile (preset or custom)
    const configured = profiles.find((p) => p.id === providerId)
    if (configured) {
      const preset = configured.kind === 'preset' ? presets.find((x) => x.id === configured.presetId) : null
      return { kind: 'configured' as const, profile: configured, preset }
    }
    // preset-only (not yet enabled — id matches preset.id)
    const preset = presets.find((x) => x.id === providerId)
    if (preset) {
      const draft: ProviderProfile = {
        id: preset.id,
        label: preset.label,
        kind: 'preset',
        presetId: preset.id,
        baseURL: preset.baseURL,
        apiKeySource: preset.envVar ? 'env' : 'manual',
        ...(preset.envVar ? { apiKeyEnv: preset.envVar } : {}),
        apiKey: '',
        models: preset.defaultModels.map((m) => ({ ...m, enabled: true })),
        temperature: 0.7,
        isEnabled: false,
      }
      return { kind: 'preset-draft' as const, profile: draft, preset }
    }
    return null
  }, [providerId, profiles, presets])

  if (!view) return <div className="prov-detail prov-detail-empty">未选中 Provider</div>

  const { profile, preset } = view
  const isCustom = profile.kind === 'custom'
  const status = statusLabel(profile)

  const handleSave = async (patch: Partial<ProviderProfile>) => {
    if (view.kind === 'preset-draft') {
      await add({ ...profile, ...patch, isEnabled: true })
    } else {
      await update(profile.id, patch)
    }
  }

  const handleDelete = isCustom ? () => remove(profile.id) : undefined

  return (
    <div className="prov-detail">
      <div className="prov-card">
        <header className="prov-header">
          <span
            className="prov-avatar prov-avatar-lg"
            style={{ background: preset?.tone ?? 'oklch(0.5 0.02 30)' }}
          >
            {preset?.letter ?? profile.label[0]?.toUpperCase() ?? '?'}
          </span>
          <div className="prov-header-text">
            <div className="prov-header-name">{profile.label}</div>
            <div className="prov-header-meta">
              <span className={`prov-status-dot ${status.cls}`} />
              <span>{status.label}</span>
              {profile.lastTest?.latencyMs !== undefined && profile.lastTest.ok && (
                <><span className="prov-sep">·</span><span>{profile.lastTest.latencyMs}ms</span></>
              )}
              {profile.lastTest?.at && (
                <><span className="prov-sep">·</span><span>测试于 {formatRelative(profile.lastTest.at)}</span></>
              )}
              <span className="prov-sep">·</span><span>全应用共享</span>
            </div>
          </div>
        </header>
        <ProviderConnectionForm
          profile={profile}
          {...(preset?.envVar ? { envVarDefault: preset.envVar } : {})}
          {...(preset?.requiresApiKey === false ? { requiresApiKey: false } : {})}
          {...(preset?.oauthProviderKey ? { oauthProviderKey: preset.oauthProviderKey } : {})}
          isCustom={isCustom}
          onSave={handleSave}
          {...(handleDelete ? { onDelete: handleDelete } : {})}
          onTestDraft={testDraft}
        />
      </div>
      {view.kind === 'configured' && (
        <ProviderModelsCard providerId={profile.id} models={profile.models} />
      )}
    </div>
  )
}
