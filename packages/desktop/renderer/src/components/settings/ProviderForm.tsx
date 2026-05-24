import { useState } from 'react'
import type { ProviderProfile } from '../../../../shared/ipc-contract'
import { IconCheck, IconX } from '../icons'

export interface ProviderFormProps {
  initial?: ProviderProfile
  onSave: (profile: ProviderProfile) => void | Promise<void>
  onTest?: (profile: ProviderProfile) => Promise<{
    ok: boolean
    latencyMs: number
    modelEcho?: string
    error?: string
  }>
  onCancel: () => void
}

function makeId(): string {
  return (crypto as { randomUUID?: () => string }).randomUUID?.() ??
    `prov-${Date.now().toString(36)}`
}

export function ProviderForm({
  initial,
  onSave,
  onTest,
  onCancel,
}: ProviderFormProps) {
  const [label, setLabel] = useState(initial?.label ?? '')
  const [baseURL, setBaseURL] = useState(
    initial?.baseURL ?? 'https://api.openai.com/v1',
  )
  const [apiKey, setApiKey] = useState(initial?.apiKey ?? '')
  const [defaultModel, setDefaultModel] = useState(initial?.defaultModel ?? '')
  const [temperature, setTemperature] = useState(initial?.temperature ?? 0.7)
  const [testStatus, setTestStatus] = useState<
    | { kind: 'idle' }
    | { kind: 'running' }
    | { kind: 'ok'; latencyMs: number; modelEcho?: string }
    | { kind: 'err'; message: string }
  >({ kind: 'idle' })

  const canSave =
    label.trim() !== '' &&
    baseURL.trim() !== '' &&
    defaultModel.trim() !== '' &&
    apiKey.trim() !== ''

  const buildProfile = (): ProviderProfile => ({
    id: initial?.id ?? makeId(),
    label: label.trim(),
    baseURL: baseURL.trim(),
    apiKey: apiKey.trim(),
    defaultModel: defaultModel.trim(),
    temperature,
    isActive: initial?.isActive ?? false,
  })

  const handleSave = async () => {
    if (!canSave) return
    await onSave(buildProfile())
  }

  const handleTest = async () => {
    if (!canSave || !onTest) return
    setTestStatus({ kind: 'running' })
    try {
      const r = await onTest(buildProfile())
      setTestStatus(
        r.ok
          ? {
              kind: 'ok',
              latencyMs: r.latencyMs,
              ...(r.modelEcho ? { modelEcho: r.modelEcho } : {}),
            }
          : { kind: 'err', message: r.error ?? '未知错误' },
      )
    } catch (e) {
      setTestStatus({
        kind: 'err',
        message: e instanceof Error ? e.message : String(e),
      })
    }
  }

  return (
    <form
      className="provider-form"
      onSubmit={(e) => {
        e.preventDefault()
        void handleSave()
      }}
    >
      <label className="prov-field">
        <span className="prov-field-label">标签</span>
        <input
          className="prov-field-input"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="DeepSeek main"
          required
        />
      </label>

      <label className="prov-field">
        <span className="prov-field-label">Base URL</span>
        <input
          className="prov-field-input"
          value={baseURL}
          onChange={(e) => setBaseURL(e.target.value)}
          placeholder="https://api.openai.com/v1"
          required
        />
      </label>

      <label className="prov-field">
        <span className="prov-field-label">API Key</span>
        <input
          className="prov-field-input"
          type="password"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="sk-..."
          autoComplete="off"
          required
        />
      </label>

      <label className="prov-field">
        <span className="prov-field-label">Default Model</span>
        <input
          className="prov-field-input"
          value={defaultModel}
          onChange={(e) => setDefaultModel(e.target.value)}
          placeholder="deepseek-chat / gpt-4o-mini / claude-sonnet-4"
          required
        />
      </label>

      <label className="prov-field">
        <span className="prov-field-label">
          Temperature <span className="prov-field-hint">{temperature.toFixed(2)}</span>
        </span>
        <input
          type="range"
          min={0}
          max={2}
          step={0.05}
          value={temperature}
          onChange={(e) => setTemperature(Number(e.target.value))}
          className="prov-field-range"
        />
      </label>

      <div className="prov-form-actions">
        <button
          type="button"
          className="prov-btn prov-btn-test"
          onClick={handleTest}
          disabled={!canSave || testStatus.kind === 'running'}
        >
          {testStatus.kind === 'running' ? '测试中…' : '测试连接'}
        </button>
        {testStatus.kind === 'ok' && (
          <span className="prov-test-ok">
            <IconCheck size={11} /> {testStatus.latencyMs}ms
          </span>
        )}
        {testStatus.kind === 'err' && (
          <span className="prov-test-err" title={testStatus.message}>
            <IconX size={11} /> {testStatus.message.slice(0, 40)}
          </span>
        )}
        <div className="prov-form-spacer" />
        <button
          type="button"
          className="prov-btn prov-btn-cancel"
          onClick={onCancel}
        >
          取消
        </button>
        <button
          type="submit"
          className="prov-btn prov-btn-save"
          disabled={!canSave}
        >
          保存
        </button>
      </div>
    </form>
  )
}
