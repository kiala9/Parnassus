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
                  <svg className="cc-wm is-mono" fill="currentColor" fillRule="evenodd" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                    <path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z" />
                  </svg>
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
