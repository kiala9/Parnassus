import { useEffect, useRef, useState } from 'react'
import {
  repairHookDocument,
  serializeHookDocument,
  type HookDocumentStatus,
  type HookDocumentV1,
  type HookPayoffTiming,
} from '@muses/writing-formats'
import {
  IconArrowDown,
  IconArrowUp,
  IconChevronDown,
  IconChevronRight,
  IconPlus,
  IconTrash,
} from '../../icons'

const HOOK_STATUSES: readonly HookDocumentStatus[] = [
  'planted',
  'progressing',
  'pressured',
  'near_payoff',
  'resolved',
  'deferred',
]

const PAYOFF_TIMINGS: readonly HookPayoffTiming[] = [
  'immediate',
  'near-term',
  'mid-arc',
  'slow-burn',
  'endgame',
]

interface HookWorkshopEditorProps {
  raw: string
  onContentChange: (next: string) => void
  disabled: boolean
}

interface ParsedEditorHooks {
  hooks: HookDocumentV1[]
  error: string | null
}

function parseEditorHooks(raw: string): ParsedEditorHooks {
  const result = repairHookDocument(raw)
  if ((result.status === 'valid' || result.status === 'repaired') && result.document) {
    return { hooks: result.document.map((hook) => ({ ...hook })), error: null }
  }
  return {
    hooks: [],
    error: result.diagnostics[0]?.message ?? '伏笔格式无法解析',
  }
}

export function allocateNextHookId(hooks: readonly Pick<HookDocumentV1, 'id'>[]): string {
  const max = hooks.reduce((highest, hook) => {
    const match = /^H(\d+)$/u.exec(hook.id)
    if (!match) return highest
    const value = Number.parseInt(match[1]!, 10)
    return Number.isSafeInteger(value) ? Math.max(highest, value) : highest
  }, 0)
  return `H${String(max + 1).padStart(3, '0')}`
}

interface NewHookDraft {
  description: string
  type: string
  expectedPayoff: string
}

function newHook(id: string, draft: NewHookDraft): HookDocumentV1 {
  return {
    id,
    description: draft.description,
    type: draft.type,
    status: 'planted',
    startChapter: 0,
    lastAdvancedChapter: 0,
    expectedPayoff: draft.expectedPayoff,
    payoffTiming: 'mid-arc',
    coreHook: false,
    notes: '',
  }
}

export function HookWorkshopEditor({
  raw,
  onContentChange,
  disabled,
}: HookWorkshopEditorProps) {
  const initial = parseEditorHooks(raw)
  const [hooks, setHooks] = useState<HookDocumentV1[]>(initial.hooks)
  const [formatError, setFormatError] = useState<string | null>(initial.error)
  const [expandedId, setExpandedId] = useState<string | null>(initial.hooks[0]?.id ?? null)
  const [newHookDraft, setNewHookDraft] = useState<NewHookDraft | null>(null)
  const observedRawRef = useRef(raw)

  useEffect(() => {
    if (observedRawRef.current === raw) return
    observedRawRef.current = raw
    const parsed = parseEditorHooks(raw)
    setHooks(parsed.hooks)
    setFormatError(parsed.error)
    setNewHookDraft(null)
    setExpandedId((current) => (
      current && parsed.hooks.some((hook) => hook.id === current)
        ? current
        : parsed.hooks[0]?.id ?? null
    ))
  }, [raw])

  const applyHooks = (next: HookDocumentV1[]): void => {
    setHooks(next)
    const serialized = serializeHookDocument(next)
    setFormatError(null)
    onContentChange(serialized)
  }

  const updateHook = <Field extends keyof HookDocumentV1>(
    index: number,
    field: Field,
    value: HookDocumentV1[Field],
  ): void => {
    const next = hooks.map((hook, candidate) => (
      candidate === index ? { ...hook, [field]: value } : hook
    ))
    applyHooks(next)
  }

  const moveHook = (index: number, offset: -1 | 1): void => {
    const target = index + offset
    if (target < 0 || target >= hooks.length) return
    const next = [...hooks]
    const [moved] = next.splice(index, 1)
    if (!moved) return
    next.splice(target, 0, moved)
    applyHooks(next)
  }

  const removeHook = (index: number): void => {
    const next = hooks.filter((_, candidate) => candidate !== index)
    const removed = hooks[index]
    applyHooks(next)
    if (removed?.id === expandedId) {
      setExpandedId(next[Math.min(index, next.length - 1)]?.id ?? null)
    }
  }

  const addHook = (): void => {
    if (!newHookDraft) return
    const id = allocateNextHookId(hooks)
    applyHooks([...hooks, newHook(id, newHookDraft)])
    setNewHookDraft(null)
    setExpandedId(id)
  }

  if (formatError && hooks.length === 0) {
    return (
      <div className="aw-hooks-form aw-hooks-format-error" role="alert">
        <strong>伏笔格式待补全</strong>
        <span>{formatError}</span>
      </div>
    )
  }

  return (
    <div className="aw-hooks-form">
      <ol className="aw-hooks-list">
        {hooks.map((hook, index) => {
          const expanded = hook.id === expandedId
          return (
            <li className="aw-hook-form-card" data-hook-id={hook.id} key={hook.id}>
              <div className="aw-hook-form-head">
                <button
                  type="button"
                  className="aw-hook-form-toggle"
                  aria-expanded={expanded}
                  aria-label={`${expanded ? '折叠' : '展开'} ${hook.id}`}
                  onClick={() => setExpandedId(expanded ? null : hook.id)}
                >
                  {expanded ? <IconChevronDown size={11} /> : <IconChevronRight size={11} />}
                </button>
                <span className="aw-hook-form-id">{hook.id}</span>
                <span className="aw-hook-form-summary">
                  {hook.description || '待补全伏笔'}
                </span>
                <span className={`aw-hook-status aw-hook-status-${hook.status}`}>
                  {hook.status}
                </span>
              </div>

              {expanded && (
                <div className="aw-hook-form-body">
                  <div className="aw-hook-form-grid">
                    <label className="aw-hook-field aw-hook-field-id">
                      <span>ID</span>
                      <output aria-label={`${hook.id} ID`}>{hook.id}</output>
                    </label>
                    <label className="aw-hook-field aw-hook-field-wide">
                      <span>描述</span>
                      <input
                        aria-label={`${hook.id} 描述`}
                        value={hook.description}
                        required
                        disabled={disabled}
                        onChange={(event) => {
                          if (event.target.value.trim()) {
                            updateHook(index, 'description', event.target.value)
                          }
                        }}
                      />
                    </label>
                    <label className="aw-hook-field">
                      <span>类型</span>
                      <input
                        aria-label={`${hook.id} 类型`}
                        value={hook.type}
                        required
                        disabled={disabled}
                        onChange={(event) => {
                          if (event.target.value.trim()) {
                            updateHook(index, 'type', event.target.value)
                          }
                        }}
                      />
                    </label>
                    <label className="aw-hook-field">
                      <span>状态</span>
                      <select
                        aria-label={`${hook.id} 状态`}
                        value={hook.status}
                        disabled={disabled}
                        onChange={(event) => updateHook(
                          index,
                          'status',
                          event.target.value as HookDocumentStatus,
                        )}
                      >
                        {HOOK_STATUSES.map((status) => (
                          <option key={status} value={status}>{status}</option>
                        ))}
                      </select>
                    </label>
                    <label className="aw-hook-field">
                      <span>起始章</span>
                      <input
                        aria-label={`${hook.id} 起始章`}
                        type="number"
                        min={0}
                        value={hook.startChapter}
                        disabled={disabled}
                        onChange={(event) => updateHook(
                          index,
                          'startChapter',
                          Math.max(0, Number.parseInt(event.target.value, 10) || 0),
                        )}
                      />
                    </label>
                    <label className="aw-hook-field">
                      <span>最后推进章</span>
                      <input
                        aria-label={`${hook.id} 最后推进章`}
                        type="number"
                        min={0}
                        value={hook.lastAdvancedChapter}
                        disabled={disabled}
                        onChange={(event) => updateHook(
                          index,
                          'lastAdvancedChapter',
                          Math.max(0, Number.parseInt(event.target.value, 10) || 0),
                        )}
                      />
                    </label>
                    <label className="aw-hook-field aw-hook-field-wide">
                      <span>预期回收</span>
                      <input
                        aria-label={`${hook.id} 预期回收`}
                        value={hook.expectedPayoff}
                        required
                        disabled={disabled}
                        onChange={(event) => {
                          if (event.target.value.trim()) {
                            updateHook(index, 'expectedPayoff', event.target.value)
                          }
                        }}
                      />
                    </label>
                    <label className="aw-hook-field">
                      <span>回收时机</span>
                      <select
                        aria-label={`${hook.id} 回收时机`}
                        value={hook.payoffTiming}
                        disabled={disabled}
                        onChange={(event) => updateHook(
                          index,
                          'payoffTiming',
                          event.target.value as HookPayoffTiming,
                        )}
                      >
                        {PAYOFF_TIMINGS.map((timing) => (
                          <option key={timing} value={timing}>{timing}</option>
                        ))}
                      </select>
                    </label>
                    <label className="aw-hook-field aw-hook-field-check">
                      <input
                        aria-label={`${hook.id} 核心伏笔`}
                        type="checkbox"
                        checked={hook.coreHook}
                        disabled={disabled}
                        onChange={(event) => updateHook(index, 'coreHook', event.target.checked)}
                      />
                      <span>核心伏笔</span>
                    </label>
                    <label className="aw-hook-field aw-hook-field-wide">
                      <span>备注</span>
                      <textarea
                        aria-label={`${hook.id} 备注`}
                        rows={2}
                        value={hook.notes}
                        disabled={disabled}
                        onChange={(event) => updateHook(index, 'notes', event.target.value)}
                      />
                    </label>
                  </div>

                  <div className="aw-hook-form-actions">
                    <button
                      type="button"
                      aria-label={`上移 ${hook.id}`}
                      disabled={disabled || index === 0}
                      onClick={() => moveHook(index, -1)}
                    >
                      <IconArrowUp size={11} /> 上移
                    </button>
                    <button
                      type="button"
                      aria-label={`下移 ${hook.id}`}
                      disabled={disabled || index === hooks.length - 1}
                      onClick={() => moveHook(index, 1)}
                    >
                      <IconArrowDown size={11} /> 下移
                    </button>
                    <button
                      type="button"
                      className="aw-hook-form-delete"
                      aria-label={`删除 ${hook.id}`}
                      disabled={disabled}
                      onClick={() => removeHook(index)}
                    >
                      <IconTrash size={11} /> 删除伏笔
                    </button>
                  </div>
                </div>
              )}
            </li>
          )
        })}
      </ol>

      {newHookDraft && (
        <div className="aw-hook-create" role="group" aria-label="新伏笔">
          <label className="aw-hook-field aw-hook-field-wide">
            <span>描述</span>
            <input
              aria-label="新伏笔 描述"
              autoFocus
              value={newHookDraft.description}
              disabled={disabled}
              onChange={(event) => setNewHookDraft({
                ...newHookDraft,
                description: event.target.value,
              })}
            />
          </label>
          <label className="aw-hook-field">
            <span>类型</span>
            <input
              aria-label="新伏笔 类型"
              value={newHookDraft.type}
              disabled={disabled}
              onChange={(event) => setNewHookDraft({
                ...newHookDraft,
                type: event.target.value,
              })}
            />
          </label>
          <label className="aw-hook-field aw-hook-field-wide">
            <span>预期回收</span>
            <input
              aria-label="新伏笔 预期回收"
              value={newHookDraft.expectedPayoff}
              disabled={disabled}
              onChange={(event) => setNewHookDraft({
                ...newHookDraft,
                expectedPayoff: event.target.value,
              })}
            />
          </label>
          <div className="aw-hook-create-actions">
            <button
              type="button"
              disabled={disabled}
              onClick={() => setNewHookDraft(null)}
            >
              取消
            </button>
            <button
              type="button"
              disabled={
                disabled
                || !newHookDraft.description.trim()
                || !newHookDraft.type.trim()
                || !newHookDraft.expectedPayoff.trim()
              }
              onClick={addHook}
            >
              确认添加
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        className="aw-hooks-add"
        disabled={disabled || newHookDraft !== null}
        onClick={() => setNewHookDraft({
          description: '',
          type: 'mystery',
          expectedPayoff: '',
        })}
      >
        <IconPlus size={11} /> 添加伏笔
      </button>
    </div>
  )
}
