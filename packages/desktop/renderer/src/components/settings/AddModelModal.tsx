import { useEffect, useState } from 'react'
import { useProviders } from '../../hooks/use-providers'

export interface AddModelModalProps {
  open: boolean
  onClose: () => void
  providerId: string
}

export function AddModelModal({ open, onClose, providerId }: AddModelModalProps) {
  const { addModel } = useProviders()
  const [slug, setSlug] = useState('')
  const [name, setName] = useState('')
  const [capRaw, setCapRaw] = useState('')

  useEffect(() => {
    if (!open) {
      setSlug('')
      setName('')
      setCapRaw('')
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [open, onClose])

  if (!open) return null
  const canSave = slug.trim() !== '' && name.trim() !== ''

  const handleSave = async () => {
    const capabilities = capRaw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
    await addModel(providerId, {
      slug: slug.trim(),
      name: name.trim(),
      enabled: true,
      ...(capabilities.length > 0 ? { capabilities } : {}),
    })
    onClose()
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="add-model-modal" onMouseDown={(e) => e.stopPropagation()}>
        <header className="add-model-head">添加模型</header>
        <div className="add-model-body">
          <label>
            Slug
            <input
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="e.g. gpt-4o-mini"
            />
          </label>
          <label>
            Name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="GPT-4o mini"
            />
          </label>
          <label>
            Capabilities (逗号分隔)
            <input
              value={capRaw}
              onChange={(e) => setCapRaw(e.target.value)}
              placeholder="CTX:128K, 工具, 视觉"
            />
          </label>
        </div>
        <footer className="add-model-actions">
          <button className="settings-btn-ghost" onClick={onClose}>
            取消
          </button>
          <button
            className="settings-btn-primary"
            disabled={!canSave}
            onClick={handleSave}
          >
            添加
          </button>
        </footer>
      </div>
    </div>
  )
}
