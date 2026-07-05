import React, { useMemo } from 'react'
import { ROUTABLE_AGENTS, AGENT_META } from '@muses/writing-contracts'
import { useRoutingConfig } from '../../hooks/use-routing-config'
import { useProviders } from '../../hooks/use-providers'
import { useSettings } from '../../contexts/SettingsContext'
import { flattenEnabledModels, modelKey } from '../../utils/model-selection'
import { resolveModelIcon, isMonochromeModelIcon } from '../../utils/model-icon'

export interface ConsoleRoutingViewProps {
  onBack: () => void
}

export function ConsoleRoutingView({ onBack }: ConsoleRoutingViewProps) {
  const { config } = useRoutingConfig()
  const { profiles } = useProviders()
  const { openSettings } = useSettings()

  const nameByKey = useMemo(() => {
    const map = new Map<string, string>()
    for (const opt of flattenEnabledModels(profiles)) {
      map.set(opt.key, opt.model.name)
    }
    return map
  }, [profiles])

  const defaults = config?.defaults ?? null
  const defaultKey = defaults ? modelKey(defaults.provider, defaults.model) : ''

  let defaultName = nameByKey.get(defaultKey) ?? ''
  if (!defaultName && defaultKey) {
    const parts = defaultKey.split('::')
    defaultName = parts[1] ?? defaultKey
  }

  const defaultIcon = defaultKey ? resolveModelIcon(defaultKey) : undefined
  const defaultMono = defaultKey ? isMonochromeModelIcon(defaultKey) : false

  const entries = useMemo(() => {
    return ROUTABLE_AGENTS.map((agent) => {
      const models = config?.agents?.[agent]?.models ?? []
      return {
        agent,
        label: AGENT_META[agent].role,
        desc: AGENT_META[agent].desc,
        models,
        inherited: models.length === 0,
      }
    })
  }, [config])

  const inheritedCount = entries.filter((e) => e.inherited).length
  const customCount = entries.length - inheritedCount

  return (
    <div className="cc-routing">
      <div className="cc-planner-hd">
        <button className="cc-rt-back" type="button" aria-label="返回放映" onClick={onBack}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
        <span className="cc-logo">ROUTING</span>
        <span className="cc-dft">
          <span className="cc-dft-logo">
            {defaultIcon ? (
              <img className={defaultMono ? 'is-mono' : ''} src={defaultIcon} alt="" width={13} height={13} />
            ) : (
              <span className="fallback" />
            )}
          </span>
          <span className="cc-dft-name">
            {defaultName}
            <span className="cc-star">
              <svg viewBox="0 0 24 24">
                <polygon points="12 2 15 9 22 9.3 16.5 14 18.5 21 12 17 5.5 21 7.5 14 2 9.3 9 9" />
              </svg>
            </span>
          </span>
        </span>
        <span className="cc-hd-prog">
          <span className="cc-cnt">
            <b>{customCount}</b>/{ROUTABLE_AGENTS.length}
          </span>
          <span className="cc-track">
            <span className="cc-fill" style={{ width: `${(customCount / ROUTABLE_AGENTS.length) * 100}%` }} />
          </span>
        </span>
      </div>

      <div className="cc-planner-meta">
        house default · {defaults?.provider ?? '—'} <span className="cc-sep">·</span> <b>{inheritedCount}</b> inherited <span className="cc-sep">·</span> <b>{customCount}</b> custom
      </div>

      <div className="cc-strip">
        <div className="cc-fperf" />
        <div className="cc-cells">
          {entries.map((e, idx) => {
            const numStr = String(idx + 1).padStart(2, '0')
            if (e.inherited) {
              return (
                <div key={e.agent} className="cc-frame is-inherited" onClick={() => openSettings({ page: 'routing' })}>
                  {/* Inherited = runs on the default route, so the watermark
                      carries the default model's brand mark (was a hardcoded
                      OpenAI whirl). No match → no watermark. */}
                  {defaultIcon && (
                    <img
                      className={`cc-wm${defaultMono ? ' is-mono' : ''}`}
                      src={defaultIcon}
                      alt=""
                    />
                  )}
                  <span className="cc-no">№ {numStr}</span>
                  <span className="cc-desc">{e.desc}</span>
                  <span className="cc-tt">{e.label}</span>
                  <span className="cc-rt">
                    <span className="house-tag">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                        <polyline points="9 22 9 12 15 12 15 22" />
                      </svg>
                      HOUSE
                    </span>
                  </span>
                </div>
              )
            } else {
              const primaryModel = e.models.find((m) => m.primary) ?? e.models[0]!
              const pmKey = modelKey(primaryModel.provider, primaryModel.model)
              const pmIcon = resolveModelIcon(pmKey)
              const pmMono = isMonochromeModelIcon(pmKey)
              const pmName = nameByKey.get(pmKey) ?? primaryModel.model

              return (
                <div key={e.agent} className="cc-frame is-custom" onClick={() => openSettings({ page: 'routing' })}>
                  <span className="cc-star">
                    <svg viewBox="0 0 24 24">
                      <polygon points="12 2 15 9 22 9.3 16.5 14 18.5 21 12 17 5.5 21 7.5 14 2 9.3 9 9" />
                    </svg>
                  </span>
                  <span className="cc-no">№ {numStr}</span>
                  <span className="cc-desc">{e.desc}</span>
                  <span className="cc-tt">{e.label}</span>
                  <span className="cc-rt">
                    <span className="cc-lg">
                      {pmIcon ? (
                        <img className={pmMono ? 'is-mono' : ''} src={pmIcon} alt="" width={13} height={13} />
                      ) : (
                        <span className="fallback" />
                      )}
                    </span>
                    <span className="cc-nm">{pmName}</span>
                  </span>
                </div>
              )
            }
          })}
        </div>
      </div>

      <button className="cc-rt-foot" type="button" onClick={() => openSettings({ page: 'routing' })}>
        <span>在设置中编辑路由</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </button>
    </div>
  )
}
