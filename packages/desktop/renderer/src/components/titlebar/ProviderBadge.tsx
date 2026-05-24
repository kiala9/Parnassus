import { useProviders } from '../../hooks/use-providers'

export interface ProviderBadgeProps {
  onClick: () => void
}

export function ProviderBadge({ onClick }: ProviderBadgeProps) {
  const { active, hasActive } = useProviders()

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
      title={`Provider: ${active!.label} (${active!.defaultModel})`}
      aria-label={`Provider 已配置: ${active!.label}`}
    >
      <span className="provider-badge-dot" />
      <span>{active!.label}</span>
    </button>
  )
}
