import { useEffect, useState } from 'react'
import type { ModelDescriptor } from '../../../../shared/catalog-types'
import type { ModelEntry, ModelProfile } from '../../../../shared/ipc-contract'
import { useProviders } from '../../hooks/use-providers'

export interface FetchModelsModalProps {
  open: boolean
  onClose: () => void
  providerId: string
}

interface FetchedSlug {
  slug: string
  alreadyAdded: boolean
  selected: boolean
  descriptor?: ModelDescriptor
}

function modelEntryFromFetchedSlug(item: FetchedSlug): ModelEntry {
  const descriptor = item.descriptor
  const profile: ModelProfile = {
    ...(descriptor?.contextWindow !== undefined
      ? { contextTokens: descriptor.contextWindow }
      : {}),
    ...(descriptor?.maxOutput !== undefined
      ? { maxOutputTokens: descriptor.maxOutput }
      : {}),
    ...(descriptor?.reasoningEfforts
      ? { reasoningEfforts: [...descriptor.reasoningEfforts] }
      : {}),
    ...(descriptor?.adaptiveThinking !== undefined
      ? { adaptiveThinking: descriptor.adaptiveThinking }
      : {}),
    ...(descriptor?.modalities
      ? {
          inputModalities: [...descriptor.modalities.input],
          outputModalities: [...descriptor.modalities.output],
        }
      : {}),
  }
  const hasProfile = Object.keys(profile).length > 0
  return {
    slug: item.slug,
    name: descriptor?.displayName ?? item.slug,
    enabled: true,
    ...(descriptor?.capabilities
      ? { capabilities: [...descriptor.capabilities] }
      : {}),
    ...(hasProfile ? { profile } : {}),
    ...(descriptor ? { metadataStatus: descriptor.metadataStatus } : {}),
  }
}

export function FetchModelsModal({ open, onClose, providerId }: FetchModelsModalProps) {
  const { fetchModels, addModel } = useProviders()
  const [status, setStatus] = useState<'idle' | 'loading' | 'done' | 'err'>('idle')
  const [error, setError] = useState('')
  const [slugs, setSlugs] = useState<FetchedSlug[]>([])
  const [importing, setImporting] = useState(false)
  const [search, setSearch] = useState('')

  useEffect(() => {
    if (!open) {
      setStatus('idle')
      setError('')
      setSlugs([])
      setSearch('')
      return
    }
    setStatus('loading')
    fetchModels({ kind: 'persisted', providerId })
      .then((res) => {
        if (!res.ok) {
          setStatus('err')
          setError(res.error ?? '拉取失败')
          return
        }
        const descriptors = new Map(
          (res.descriptors ?? []).map((descriptor) => [descriptor.slug, descriptor]),
        )
        setSlugs((res.models ?? []).map((model) => {
          const descriptor = descriptors.get(model.slug)
          return {
            ...model,
            selected: !model.alreadyAdded,
            ...(descriptor ? { descriptor } : {}),
          }
        }))
        setStatus('done')
      })
      .catch((e: unknown) => {
        setStatus('err')
        setError(e instanceof Error ? e.message : String(e))
      })
  }, [open, providerId, fetchModels])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const filtered = slugs.filter((s) => !search || s.slug.includes(search))
  const toggleSelect = (slug: string) => {
    setSlugs((ss) => ss.map((s) => s.slug === slug ? { ...s, selected: !s.selected } : s))
  }
  const setAllSelected = (selected: boolean) => {
    setSlugs((items) => items.map((item) =>
      item.alreadyAdded ? item : { ...item, selected },
    ))
  }
  const selectableCount = slugs.filter((s) => !s.alreadyAdded).length
  const selectedNew = slugs.filter((s) => s.selected && !s.alreadyAdded)
  const allSelected = selectableCount > 0 && selectedNew.length === selectableCount

  const handleImport = async () => {
    if (selectedNew.length === 0) return
    setImporting(true)
    try {
      for (const s of selectedNew) {
        await addModel(providerId, modelEntryFromFetchedSlug(s))
      }
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setImporting(false)
    }
  }

  if (!open) return null

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-box fetch-models-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>拉取远端模型</h3>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>

        {status === 'loading' && <div className="modal-body">正在拉取…</div>}
        {status === 'err' && <div className="modal-body modal-err">错误：{error}</div>}
        {status === 'done' && (
          <div className="modal-body">
            <input
              className="settings-input"
              placeholder="搜索 slug…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="fetch-selection-bar">
              <span className="fetch-selection-count">
                已选 {selectedNew.length} / {selectableCount}
              </span>
              <div className="fetch-selection-actions">
                <button
                  type="button"
                  className="fetch-selection-action"
                  disabled={selectableCount === 0 || allSelected}
                  onClick={() => setAllSelected(true)}
                >
                  全选
                </button>
                <span className="fetch-selection-separator">·</span>
                <button
                  type="button"
                  className="fetch-selection-action"
                  disabled={selectedNew.length === 0}
                  onClick={() => setAllSelected(false)}
                >
                  取消全选
                </button>
              </div>
            </div>
            <div className="fetch-model-list">
              {filtered.map((s) => (
                <label key={s.slug} className={`fetch-model-row${s.alreadyAdded ? ' already-added' : ''}`}>
                  <input
                    type="checkbox"
                    checked={s.selected}
                    disabled={s.alreadyAdded}
                    onChange={() => toggleSelect(s.slug)}
                  />
                  <span className="fetch-slug">{s.slug}</span>
                  {s.alreadyAdded && <span className="fetch-badge-added">已添加</span>}
                </label>
              ))}
              {filtered.length === 0 && <div className="fetch-empty">无匹配</div>}
            </div>
          </div>
        )}

        <div className="modal-actions">
          <button className="settings-btn-ghost" onClick={onClose}>取消</button>
          <button
            className="settings-btn-primary"
            disabled={selectedNew.length === 0 || importing || status !== 'done'}
            onClick={() => void handleImport()}
          >
            {importing ? '导入中…' : `导入 ${selectedNew.length} 个`}
          </button>
        </div>
      </div>
    </div>
  )
}
