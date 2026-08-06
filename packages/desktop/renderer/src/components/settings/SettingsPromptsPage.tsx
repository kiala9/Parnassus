import { useEffect, useMemo, useState } from 'react'
import { usePrompts } from '../../contexts/PromptsContext'
import type { Prompt } from '../../../../shared/ipc-contract'
import { AddPromptModal } from './AddPromptModal'
import { IconChevronDown, IconChevronRight, IconFileText, IconFolder, IconPlus, IconSearch } from '../icons'

export interface SettingsPromptsPageProps {
  initialSelectedId?: string
}

type GroupId = 'roles' | 'chapter' | 'synopsis'

interface DisplayGroup {
  id: GroupId
  label: string
  items: Prompt[]
}

function classifyGroups(prompts: Prompt[]): DisplayGroup[] {
  const surfaceOf = (prompt: Prompt): 'chapter' | 'synopsis' | undefined =>
    prompt.surface ?? (prompt.kind === 'editor-preset' || (prompt.kind === 'custom' && !prompt.role)
      ? 'chapter'
      : undefined)
  return [
    { id: 'chapter', label: 'Chapter Presets', items: prompts.filter((p) => surfaceOf(p) === 'chapter') },
    { id: 'synopsis', label: 'Synopsis Presets', items: prompts.filter((p) => surfaceOf(p) === 'synopsis') },
    { id: 'roles', label: 'Role Prompts', items: prompts.filter((p) => !surfaceOf(p)) },
  ]
}

function tagLabel(p: Prompt, bindings: { system: string; plan: string; sideChat: string }): string | null {
  if (p.role === 'system' || bindings.system === p.id) return '跟随系统'
  if (p.role === 'plan' || bindings.plan === p.id) return 'PLAN'
  if (p.role === 'sideChat' || bindings.sideChat === p.id) return 'SIDE CHAT'
  return null
}

export function SettingsPromptsPage({ initialSelectedId }: SettingsPromptsPageProps = {}) {
  const ctx = usePrompts()
  const [search, setSearch] = useState('')
  const [activeId, setActiveId] = useState<string | null>(initialSelectedId ?? null)
  const [editMode, setEditMode] = useState(true)
  const [draftBody, setDraftBody] = useState('')
  const [draftLabel, setDraftLabel] = useState('')
  const [draftDesc, setDraftDesc] = useState('')
  const [draftGroup, setDraftGroup] = useState('')
  const [draftSurface, setDraftSurface] = useState<'chapter' | 'synopsis'>('chapter')
  const [draftDispatch, setDraftDispatch] = useState<'rewrite' | 'compose'>('rewrite')
  const [draftApplyMode, setDraftApplyMode] = useState<'replace-selection' | 'insert-after-selection'>('replace-selection')
  const [openGroups, setOpenGroups] = useState<Record<GroupId, boolean>>({ roles: true, chapter: true, synopsis: true })
  const [addOpen, setAddOpen] = useState(false)

  const groups = useMemo(() => classifyGroups(ctx.prompts), [ctx.prompts])

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return groups
    return groups.map((g) => ({ ...g, items: g.items.filter((p) => p.label.toLowerCase().includes(q)) }))
  }, [groups, search])

  // pick default selection if none
  useEffect(() => {
    if (activeId !== null) return
    const first = ctx.prompts.find((p) => p.id === ctx.roleBindings.system) ?? ctx.prompts[0]
    if (first) setActiveId(first.id)
  }, [activeId, ctx.prompts, ctx.roleBindings.system])

  const active = useMemo(() => ctx.prompts.find((p) => p.id === activeId) ?? null, [ctx.prompts, activeId])

  // reset draft when activeId changes
  useEffect(() => {
    if (!active) return
    setDraftBody(active.body)
    setDraftLabel(active.label)
    setDraftDesc(active.desc ?? '')
    setDraftGroup(active.group ?? '')
    setDraftSurface(active.surface ?? 'chapter')
    setDraftDispatch(active.dispatch ?? 'rewrite')
    setDraftApplyMode(active.applyMode ?? 'replace-selection')
    setEditMode(true)
  }, [activeId])  // intentionally only on activeId

  const handleSave = async () => {
    if (!active) return
    const metaPatch: {
      label?: string; desc?: string; group?: string
      surface?: 'chapter' | 'synopsis'; dispatch?: 'rewrite' | 'compose'
      applyMode?: 'replace-selection' | 'insert-after-selection'
    } = {}
    if (active.kind === 'editor-preset') {
      metaPatch.label = draftLabel
      metaPatch.desc = draftDesc
      metaPatch.group = draftGroup
    } else if (active.kind === 'custom') {
      metaPatch.label = draftLabel
      if (active.surface) {
        metaPatch.surface = draftSurface
        metaPatch.dispatch = draftDispatch
        metaPatch.applyMode = draftApplyMode
      }
    }
    await ctx.update(active.id, draftBody, metaPatch)
  }

  const handleReset = async () => {
    if (!active) return
    await ctx.reset(active.id)
  }

  const handleDelete = async () => {
    if (!active || active.kind !== 'custom') return
    await ctx.deleteCustom(active.id)
    setActiveId(null)
  }

  return (
    <div className="prom-page">
      <aside className="prom-list">
        <div className="settings-list-head">
          <div className="settings-search">
            <IconSearch size={11} />
            <input
              placeholder="搜索 prompts"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button
            className="settings-action-btn"
            title="新建 prompt"
            aria-label="新建 prompt"
            onClick={() => setAddOpen(true)}
          >
            <IconPlus size={11} />
          </button>
        </div>
        <div className="prom-list-body">
          {filteredGroups.map((g) => (
            <div key={g.id} className="prom-list-group">
              <button
                className="prom-group-head"
                onClick={() => setOpenGroups((s) => ({ ...s, [g.id]: !s[g.id] }))}
              >
                <span className="prom-group-chev">
                  {openGroups[g.id] ? <IconChevronDown size={10} /> : <IconChevronRight size={10} />}
                </span>
                <IconFolder size={12} />
                <span className="prom-group-label">{g.label}</span>
                <span className="prom-group-count">{g.items.length}</span>
              </button>
              {openGroups[g.id] && (
                <div className="prom-group-body">
                  {g.items.length === 0 ? (
                    <div className="prom-group-empty">
                      （空）
                    </div>
                  ) : g.items.map((p) => {
                    const tag = tagLabel(p, ctx.roleBindings)
                    return (
                      <button
                        key={p.id}
                        className={`prom-item${activeId === p.id ? ' is-active' : ''}`}
                        onClick={() => setActiveId(p.id)}
                      >
                        <IconFileText size={11} />
                        <span className="prom-item-label">{p.label}</span>
                        {tag && <span className={`prom-tag prom-tag-${tag.replace(/\s/g, '-')}`}>{tag}</span>}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      </aside>

      <div className="prom-detail">
        <div className="prom-roles">
          {(['system', 'plan', 'sideChat'] as const).map((role) => {
            const labels: Record<typeof role, { name: string; hint: string }> = {
              system: { name: '跟随系统', hint: 'Every turn' },
              plan: { name: 'Plan', hint: 'Plan only' },
              sideChat: { name: 'Side chat', hint: 'Side chat only' },
            }
            return (
              <div key={role} className="prom-role">
                <div className="prom-role-label">
                  <span className="prom-role-name">{labels[role].name}</span>
                  <span className="prom-role-hint">{labels[role].hint}</span>
                </div>
                <div className="prom-role-select">
                  <select
                    value={ctx.roleBindings[role]}
                    onChange={(e) => void ctx.setRoleBinding(role, e.target.value)}
                  >
                    {ctx.prompts
                      .filter((p) => p.kind === 'bundled' || Boolean(p.role))
                      .map((p) => (
                        <option key={p.id} value={p.id}>{p.label}</option>
                      ))}
                  </select>
                </div>
              </div>
            )
          })}
        </div>

        {active && (
          <div className="prom-edit">
            <header className="prom-edit-head">
              <div className="prom-edit-headline">
                <h3 className="prom-edit-name">{active.label}</h3>
                <div className="prom-edit-tags">
                  {active.kind === 'bundled' && <span className="prom-tag prom-tag-bundled">BUNDLED</span>}
                  {active.kind === 'editor-preset' && <span className="prom-tag prom-tag-editor">EDITOR</span>}
                  {active.kind === 'custom' && <span className="prom-tag prom-tag-custom">CUSTOM</span>}
                  {(() => { const t = tagLabel(active, ctx.roleBindings); return t ? <span className="prom-tag prom-tag-role">{t}</span> : null })()}
                </div>
              </div>
              <div className="prom-edit-actions">
                <div className="settings-segment">
                  <button className={`settings-segment-btn${editMode ? ' is-active' : ''}`} onClick={() => setEditMode(true)}>Edit</button>
                  <button className={`settings-segment-btn${!editMode ? ' is-active' : ''}`} onClick={() => setEditMode(false)}>预览</button>
                </div>
                <button className="settings-btn-ghost" onClick={handleReset} disabled={active.kind === 'custom'}>重置</button>
                <button className="settings-btn-primary" onClick={handleSave}>保存</button>
                {active.kind === 'custom' && (
                  <button className="settings-btn-ghost prov-btn-delete" onClick={handleDelete}>删除</button>
                )}
              </div>
            </header>

            {active.kind === 'editor-preset' && (
              <div className="prom-edit-meta">
                <label>
                  <span>Label</span>
                  <input value={draftLabel} onChange={(e) => setDraftLabel(e.target.value)} />
                </label>
                <label>
                  <span>Group</span>
                  <input value={draftGroup} onChange={(e) => setDraftGroup(e.target.value)} />
                </label>
                <label className="prom-edit-meta-full">
                  <span>Description</span>
                  <input value={draftDesc} onChange={(e) => setDraftDesc(e.target.value)} />
                </label>
              </div>
            )}

            {active.kind === 'custom' && (
              <div className="prom-edit-meta">
                <label className="prom-edit-meta-full">
                  <span>Label</span>
                  <input value={draftLabel} onChange={(e) => setDraftLabel(e.target.value)} />
                </label>
                {active.surface && (
                  <>
                    <label><span>Surface</span><select value={draftSurface} onChange={(e) => setDraftSurface(e.target.value as 'chapter' | 'synopsis')}><option value="chapter">Chapter</option><option value="synopsis">Synopsis</option></select></label>
                    <label><span>Dispatch</span><select value={draftDispatch} onChange={(e) => setDraftDispatch(e.target.value as 'rewrite' | 'compose')}><option value="rewrite">Rewrite</option><option value="compose">Composer</option></select></label>
                    <label><span>Apply mode</span><select value={draftApplyMode} onChange={(e) => setDraftApplyMode(e.target.value as 'replace-selection' | 'insert-after-selection')}><option value="replace-selection">Replace selection</option><option value="insert-after-selection">Insert after selection</option></select></label>
                  </>
                )}
              </div>
            )}

            {editMode ? (
              <textarea
                className="prom-edit-body"
                value={draftBody}
                onChange={(e) => setDraftBody(e.target.value)}
                rows={16}
              />
            ) : (
              <pre className="prom-edit-preview">{draftBody}</pre>
            )}

            <footer className="prom-edit-path">
              <code>~/.parnassus/prompts/{active.filePath}</code>
              <button
                className="prom-reveal-btn"
                onClick={() => void ctx.revealInFolder(active.id)}
                title="在文件管理器打开"
                aria-label="reveal"
              >
                <IconFolder size={11} />
              </button>
            </footer>
          </div>
        )}

        {!active && (
          <div className="prom-edit-empty">选一个 prompt 开始编辑</div>
        )}
      </div>

      <AddPromptModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onCreated={(id) => setActiveId(id)}
      />
    </div>
  )
}
