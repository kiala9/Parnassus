import React, { useMemo } from 'react'
import type { ModelOverrideKey } from '../../../../shared/session'
import { useRoutingConfig } from '../../hooks/use-routing-config'
import { useProviders } from '../../hooks/use-providers'
import { flattenEnabledModels, modelKey } from '../../utils/model-selection'
import { resolveModelIcon, isMonochromeModelIcon } from '../../utils/model-icon'

export interface ConsoleCreditProps {
  // exactOptionalPropertyTypes: ConsoleTicket passes state.modelOverride
  // (ModelOverrideKey | undefined), so the prop must accept explicit undefined.
  modelOverride?: ModelOverrideKey | undefined
  onOpenRouting: () => void
}

export function ConsoleCredit({ modelOverride, onOpenRouting }: ConsoleCreditProps) {
  const { config } = useRoutingConfig()
  const { profiles } = useProviders()

  const nameByKey = useMemo(() => {
    const map = new Map<string, string>()
    for (const opt of flattenEnabledModels(profiles)) {
      map.set(opt.key, opt.model.name)
    }
    return map
  }, [profiles])

  const defaults = config?.defaults ?? null
  const key = modelOverride ?? (defaults ? modelKey(defaults.provider, defaults.model) : '')

  // Resolve display name
  let name = nameByKey.get(key) ?? ''
  if (!name && key) {
    const parts = key.split('::')
    name = parts[1] ?? key
  }

  const hasOverride = modelOverride !== undefined
  const label = hasOverride ? 'Directed by' : 'Directed by · 预设'

  // Watermark follows the credited model's brand mark (falls back to no
  // watermark for unknown slugs). Was a hardcoded OpenAI whirl before.
  const wmIcon = resolveModelIcon(key)
  const wmMono = isMonochromeModelIcon(key)

  return (
    <div className="cc-credit" onClick={onOpenRouting}>
      <span className="cc-cl">{label}</span>
      <span className="cc-cm">
        {name}
        <span className="cc-arrow">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="m9 6 6 6-6 6" />
          </svg>
        </span>
      </span>
      {wmIcon && (
        <span className="cc-credit-wm">
          <img className={wmMono ? 'is-mono' : ''} src={wmIcon} alt="" />
        </span>
      )}
    </div>
  )
}
