import { useEffect, useState } from 'react'
import { useProviders } from '../../hooks/use-providers'
import type { ProviderProfile } from '../../../../shared/ipc-contract'

type Transport = NonNullable<ProviderProfile['transport']>
/** Ship4 B4 (E22): request/stream dialect choices — thin selector, no
 *  auto-detection. openai-chat is the historical default. */
const TRANSPORTS: ReadonlyArray<{ value: Transport; label: string }> = [
  { value: 'openai-chat', label: 'OpenAI Chat' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'openai-responses', label: 'OpenAI Responses' },
]

function makeId(): string {
  return (
    (crypto as { randomUUID?: () => string }).randomUUID?.() ??
    `custom-${Date.now().toString(36)}`
  )
}

export interface AddCustomProviderModalProps {
  open: boolean
  onClose: () => void
  onCreated?: (id: string) => void
}

export function AddCustomProviderModal({
  open,
  onClose,
  onCreated,
}: AddCustomProviderModalProps) {
  const { add } = useProviders()
  const [label, setLabel] = useState('')
  const [baseURL, setBaseURL] = useState('https://api.openai.com/v1')
  const [apiKey, setApiKey] = useState('')
  const [initialModelSlug, setInitialModelSlug] = useState('')
  const [transport, setTransport] = useState<Transport>('openai-chat')

  useEffect(() => {
    if (!open) {
      setLabel('')
      setBaseURL('https://api.openai.com/v1')
      setApiKey('')
      setInitialModelSlug('')
      setTransport('openai-chat')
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
  const canSave =
    label.trim() !== '' && baseURL.trim() !== '' && apiKey.trim() !== ''

  const handleSave = async () => {
    const profile: ProviderProfile = {
      id: makeId(),
      label: label.trim(),
      kind: 'custom',
      baseURL: baseURL.trim(),
      apiKeySource: 'manual',
      apiKey: apiKey.trim(),
      models:
        initialModelSlug.trim() !== ''
          ? [
              {
                slug: initialModelSlug.trim(),
                name: initialModelSlug.trim(),
                enabled: true,
              },
            ]
          : [],
      temperature: 0.7,
      isEnabled: true,
      // default stays implicit: absent transport ≡ openai-chat (zero-migration)
      ...(transport !== 'openai-chat' ? { transport } : {}),
    }
    const created = await add(profile)
    onCreated?.(created.id)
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
      <div className="add-custom-modal" onMouseDown={(e) => e.stopPropagation()}>
        <header className="add-custom-head">添加自定义 Provider</header>
        <div className="add-custom-body">
          <label htmlFor="acpm-label">
            Label
            <input
              id="acpm-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="My LLM"
            />
          </label>
          <label htmlFor="acpm-base">
            Base URL
            <input
              id="acpm-base"
              value={baseURL}
              onChange={(e) => setBaseURL(e.target.value)}
              placeholder="https://api.openai.com/v1"
            />
          </label>
          <label htmlFor="acpm-key">
            API key
            <input
              id="acpm-key"
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-…"
            />
          </label>
          <fieldset className="acpm-transport" aria-label="接口方言">
            <legend>接口方言</legend>
            {TRANSPORTS.map((t) => (
              <label key={t.value} className="acpm-transport-opt">
                <input
                  type="radio"
                  name="acpm-transport"
                  value={t.value}
                  checked={transport === t.value}
                  onChange={() => setTransport(t.value)}
                />
                {t.label}
              </label>
            ))}
          </fieldset>
          <label htmlFor="acpm-model">
            初始 model slug（可选）
            <input
              id="acpm-model"
              value={initialModelSlug}
              onChange={(e) => setInitialModelSlug(e.target.value)}
              placeholder="gpt-4o-mini"
            />
          </label>
        </div>
        <footer className="add-custom-actions">
          <button className="settings-btn-ghost" onClick={onClose}>
            取消
          </button>
          <button
            className="settings-btn-primary"
            disabled={!canSave}
            onClick={handleSave}
          >
            保存
          </button>
        </footer>
      </div>
    </div>
  )
}
