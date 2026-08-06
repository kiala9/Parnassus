import { useEffect, useState } from 'react'
import { usePrompts } from '../../contexts/PromptsContext'

export interface AddPromptModalProps {
  open: boolean
  onClose: () => void
  onCreated?: (id: string) => void
}

type Kind = 'role' | 'editor-preset'

export function AddPromptModal({ open, onClose, onCreated }: AddPromptModalProps) {
  const { addCustom } = usePrompts()
  const [kind, setKind] = useState<Kind>('editor-preset')
  const [label, setLabel] = useState('')
  const [body, setBody] = useState('')
  const [role, setRole] = useState<'system' | 'plan' | 'sideChat'>('system')
  const [desc, setDesc] = useState('')
  const [group, setGroup] = useState('自定义')
  const [surface, setSurface] = useState<'chapter' | 'synopsis'>('chapter')
  const [dispatch, setDispatch] = useState<'rewrite' | 'compose'>('rewrite')
  const [applyMode, setApplyMode] = useState<'replace-selection' | 'insert-after-selection'>('replace-selection')

  useEffect(() => {
    if (!open) {
      setKind('editor-preset'); setLabel(''); setBody(''); setRole('system'); setDesc(''); setGroup('自定义')
      setSurface('chapter'); setDispatch('rewrite'); setApplyMode('replace-selection')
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

  const canSave = label.trim() !== '' && body.trim() !== ''

  const handleSave = async () => {
    if (!canSave) return
    const created = kind === 'role'
      ? await addCustom({ kind, label: label.trim(), body, role })
      : await addCustom({
          kind,
          label: label.trim(),
          body,
          ...(desc.trim() ? { desc: desc.trim() } : {}),
          ...(group.trim() ? { group: group.trim() } : {}),
          surface,
          dispatch,
          applyMode,
        })
    onCreated?.(created.id)
    onClose()
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => { e.stopPropagation(); onClose() }}
    >
      <div className="add-prompt-modal" onMouseDown={(e) => e.stopPropagation()}>
        <header className="add-prompt-head">新建 prompt</header>
        <div className="add-prompt-body">
          <label>
            Kind
            <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              <option value="editor-preset">Editor preset (选区快捷)</option>
              <option value="role">Role prompt (system / plan / side-chat)</option>
            </select>
          </label>
          <label>
            Label
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="My Prompt" />
          </label>
          {kind === 'role' && (
            <label>
              Role
              <select value={role} onChange={(e) => setRole(e.target.value as 'system' | 'plan' | 'sideChat')}>
                <option value="system">System</option>
                <option value="plan">Plan</option>
                <option value="sideChat">Side chat</option>
              </select>
            </label>
          )}
          {kind === 'editor-preset' && (
            <>
              <label>
                Description (一行小字)
                <input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. 扩写，增加细节" />
              </label>
              <label>
                Group
                <input value={group} onChange={(e) => setGroup(e.target.value)} placeholder="改长改短 / 改写 / 自定义" />
              </label>
              <label>Surface<select value={surface} onChange={(e) => setSurface(e.target.value as 'chapter' | 'synopsis')}><option value="chapter">Chapter</option><option value="synopsis">Synopsis</option></select></label>
              <label>Dispatch<select value={dispatch} onChange={(e) => setDispatch(e.target.value as 'rewrite' | 'compose')}><option value="rewrite">Rewrite</option><option value="compose">Composer</option></select></label>
              <label>Apply mode<select value={applyMode} onChange={(e) => setApplyMode(e.target.value as 'replace-selection' | 'insert-after-selection')}><option value="replace-selection">Replace selection</option><option value="insert-after-selection">Insert after selection</option></select></label>
            </>
          )}
          <label>
            Body (markdown)
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={8}
              placeholder="你的任务是 ..."
            />
          </label>
        </div>
        <footer className="add-prompt-actions">
          <button className="settings-btn-ghost" onClick={onClose}>取消</button>
          <button className="settings-btn-primary" disabled={!canSave} onClick={handleSave}>新建</button>
        </footer>
      </div>
    </div>
  )
}
