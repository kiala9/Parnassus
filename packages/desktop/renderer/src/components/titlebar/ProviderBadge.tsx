import { useProviders } from '../../hooks/use-providers'

export interface ProviderBadgeProps {
  onClick: () => void
}

export function ProviderBadge({ onClick }: ProviderBadgeProps) {
  const { profiles, hasActive } = useProviders()
  const providerLabel =
    profiles.find((profile) => profile.isEnabled)?.label ?? 'No provider'

  if (!hasActive) {
    return (
      <button
        className="provider-badge provider-badge-empty"
        onClick={onClick}
        title="未配置 Provider — 点击打开设置"
        aria-label="未配置 Provider — 打开设置"
      >
        <span className="provider-badge-warn">⚠</span>
        <span>未配置 Provider</span>
      </button>
    )
  }

  return (
    <button
      className="provider-badge provider-badge-active"
      onClick={onClick}
      title={`Provider: ${providerLabel}`}
      aria-label={`Provider 已配置: ${providerLabel}`}
    >
      <span className="provider-badge-dot" />
      <span>{providerLabel}</span>
    </button>
  )
}
