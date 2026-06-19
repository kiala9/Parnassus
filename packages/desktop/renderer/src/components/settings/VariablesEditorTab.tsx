import { useEffect, useState } from 'react'
import { IconCheck, IconSquare, IconTrash } from '../icons'
import type { PromptVariable } from '@muses/writing-contracts'

export interface VariablesEditorTabProps {
  promptId: string
  variables: PromptVariable[]
  onSave: (promptId: string, variables: PromptVariable[]) => Promise<void>
}

export function VariablesEditorTab({ promptId, variables, onSave }: VariablesEditorTabProps) {
  const [draft, setDraft] = useState<PromptVariable[]>(variables)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setDraft(variables)
    setError(null)
  }, [variables, promptId])

  const updateRow = (index: number, patch: Partial<PromptVariable>) => {
    setDraft((prev) => prev.map((v, i) => (i === index ? { ...v, ...patch } : v)))
  }

  const deleteRow = (index: number) => {
    setDraft((prev) => prev.filter((_, i) => i !== index))
  }

  const addRow = () => {
    setDraft((prev) => [...prev, { name: '', required: false }])
  }

  const handleSave = async () => {
    setError(null)
    if (!draft.every((v) => v.name.trim())) {
      setError('变量名不能为空')
      return
    }
    try {
      setSaving(true)
      await onSave(promptId, draft)
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const handleCancel = () => {
    setDraft(variables)
    setError(null)
  }

  if (draft.length === 0) {
    return (
      <div className="tm-var-empty">
        <span>无变量</span>
        <button className="tm-var-add-btn" onClick={addRow}>+ 添加变量</button>
      </div>
    )
  }

  return (
    <div className="tm-var-root">
      {error && <div className="tm-var-error" role="alert">{error}</div>}
      <table className="tm-var-table">
        <thead>
          <tr>
            <th>变量名</th>
            <th>必填</th>
            <th>描述</th>
            <th>默认值</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {draft.map((v, i) => (
            <tr key={i}>
              <td>
                <input
                  className="tm-var-input"
                  value={v.name}
                  placeholder="变量名"
                  onChange={(e) => updateRow(i, { name: e.target.value })}
                />
              </td>
              <td>
                <button
                  className="tm-var-check"
                  onClick={() => updateRow(i, { required: !v.required })}
                  aria-label={v.required ? '取消必填' : '设为必填'}
                >
                  {v.required ? <IconCheck size={12} /> : <IconSquare size={12} />}
                </button>
              </td>
              <td>
                <input
                  className="tm-var-input"
                  value={v.description ?? ''}
                  placeholder="描述"
                  onChange={(e) => updateRow(i, { description: e.target.value })}
                />
              </td>
              <td>
                <input
                  className="tm-var-input"
                  value={v.defaultValue ?? ''}
                  placeholder="默认值"
                  onChange={(e) => updateRow(i, { defaultValue: e.target.value })}
                />
              </td>
              <td>
                <button
                  className="tm-var-delete-btn"
                  onClick={() => deleteRow(i)}
                  aria-label={`删除 ${v.name || '变量'}`}
                >
                  <IconTrash size={12} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="tm-var-actions">
        <button className="tm-var-add-btn" onClick={addRow}>+ 添加变量</button>
        <div className="tm-var-actions-right">
          <button className="tm-var-cancel-btn" onClick={handleCancel} disabled={saving}>取消</button>
          <button className="tm-var-save-btn" onClick={() => void handleSave()} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  )
}
