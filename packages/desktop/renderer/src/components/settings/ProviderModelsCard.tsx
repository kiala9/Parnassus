import { useState } from 'react'
import { useProviders } from '../../hooks/use-providers'
import { IconPlus, IconX } from '../icons'
import { AddModelModal } from './AddModelModal'
import type { ModelEntry } from '../../../../shared/ipc-contract'

export interface ProviderModelsCardProps {
  providerId: string
  models: ModelEntry[]
}

export function ProviderModelsCard({ providerId, models }: ProviderModelsCardProps) {
  const { updateModel, removeModel } = useProviders()
  const [addOpen, setAddOpen] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)

  const handleToggle = (slug: string, enabled: boolean) => {
    void updateModel(providerId, slug, { enabled })
  }
  const handleRemove = (slug: string) => {
    void removeModel(providerId, slug)
  }

  return (
    <div className="prov-card prov-models-card">
      <header className="prov-models-head">
        <h3>Provider 模型</h3>
        <span className="prov-models-count">{models.length} 个</span>
        <button className="settings-btn-ghost" onClick={() => setAddOpen(true)}>
          <IconPlus size={11} /> 添加模型
        </button>
      </header>
      {models.length === 0 ? (
        <div className="prov-models-empty">
          未加载到模型。点击「测试连接」或手动 + 添加模型。
        </div>
      ) : (
        <div className="prov-models">
          {models.map((m) => (
            <div key={m.slug} className="prov-model">
              <div className="prov-model-row" onClick={() => setExpanded(expanded === m.slug ? null : m.slug)}>
                <div className="prov-model-text">
                  <div className="prov-model-name">{m.name}</div>
                  <div className="prov-model-slug">{m.slug}</div>
                </div>
                <div className="prov-model-badges">
                  {(m.capabilities ?? []).map((c, i) => (
                    <span key={i} className="prov-badge">{c}</span>
                  ))}
                </div>
                <span
                  role="switch"
                  aria-checked={m.enabled}
                  className={`skill-toggle${m.enabled ? ' is-on' : ''}`}
                  onClick={(e) => { e.stopPropagation(); handleToggle(m.slug, !m.enabled) }}
                >
                  <span className="skill-toggle-knob" />
                </span>
                <button
                  className="prov-model-remove"
                  onClick={(e) => { e.stopPropagation(); handleRemove(m.slug) }}
                  title="删除模型"
                >
                  <IconX size={11} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <AddModelModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        providerId={providerId}
      />
    </div>
  )
}
