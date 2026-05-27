import { useState } from 'react'
import { useProviders } from '../../hooks/use-providers'
import { IconPlus, IconX } from '../icons'
import { AddModelModal } from './AddModelModal'
import { FetchModelsModal } from './FetchModelsModal'
import type { ModelEntry } from '../../../../shared/ipc-contract'

export interface ProviderModelsCardProps {
  providerId: string
  models: ModelEntry[]
}

interface ModelTestState {
  status: 'idle' | 'running' | 'ok' | 'err'
  msg: string
}

export function ProviderModelsCard({ providerId, models }: ProviderModelsCardProps) {
  const { updateModel, removeModel, testModel } = useProviders()
  const [addOpen, setAddOpen] = useState(false)
  const [fetchOpen, setFetchOpen] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [modelTest, setModelTest] = useState<Record<string, ModelTestState>>({})

  const handleToggle = (slug: string, enabled: boolean) => {
    void updateModel(providerId, slug, { enabled })
  }
  const handleRemove = (slug: string) => {
    void removeModel(providerId, slug)
  }
  const handleTestModel = async (slug: string) => {
    setModelTest((t) => ({ ...t, [slug]: { status: 'running', msg: '' } }))
    try {
      const r = await testModel(providerId, slug)
      setModelTest((t) => ({
        ...t,
        [slug]: { status: r.ok ? 'ok' : 'err', msg: r.ok ? `${r.latencyMs}ms` : (r.error ?? '失败') },
      }))
    } catch (e) {
      setModelTest((t) => ({
        ...t,
        [slug]: { status: 'err', msg: e instanceof Error ? e.message : String(e) },
      }))
    }
  }

  return (
    <div className="prov-card prov-models-card">
      <header className="prov-models-head">
        <h3>Provider 模型</h3>
        <span className="prov-models-count">{models.length} 个</span>
        <button className="settings-btn-ghost" onClick={() => setFetchOpen(true)} title="从远端拉取模型列表">
          ↻ 拉取
        </button>
        <button className="settings-btn-ghost" onClick={() => setAddOpen(true)}>
          <IconPlus size={11} /> 添加模型
        </button>
      </header>
      {models.length === 0 ? (
        <div className="prov-models-empty">
          未加载到模型。点击「↻ 拉取」或手动 + 添加模型。
        </div>
      ) : (
        <div className="prov-models">
          {models.map((m) => {
            const ts = modelTest[m.slug]
            return (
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
                  {ts?.status === 'ok' && <span className="prov-model-test-ok">✓ {ts.msg}</span>}
                  {ts?.status === 'err' && <span className="prov-model-test-err">✗ {ts.msg.slice(0, 30)}</span>}
                  <button
                    className="prov-model-test"
                    title="测试此模型"
                    disabled={ts?.status === 'running'}
                    onClick={(e) => { e.stopPropagation(); void handleTestModel(m.slug) }}
                  >
                    {ts?.status === 'running' ? '…' : '⚡'}
                  </button>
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
            )
          })}
        </div>
      )}
      <AddModelModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        providerId={providerId}
      />
      <FetchModelsModal
        open={fetchOpen}
        onClose={() => setFetchOpen(false)}
        providerId={providerId}
      />
    </div>
  )
}
