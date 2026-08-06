import { useEffect, useMemo, useState } from 'react'
import { useTemplateManager } from '../../hooks/use-template-manager'
import type { PromptTemplate } from '../../../../shared/ipc-contract'
import { IconChevronDown, IconChevronRight, IconEdit, IconFileText, IconHistory, IconLibrary, IconSearch } from '../icons'
import { RevisionHistoryTab } from './RevisionHistoryTab'
import { VariablesEditorTab } from './VariablesEditorTab'
import { BookBindingTab } from './BookBindingTab'
import './template-manager.css'

type GroupId = 'roles' | 'chapter' | 'synopsis'
type TabId = 'revisions' | 'variables' | 'binding'

interface DisplayGroup {
  id: GroupId
  label: string
  items: PromptTemplate[]
}

function classifyGroups(templates: PromptTemplate[]): DisplayGroup[] {
  const surfaceOf = (template: PromptTemplate): 'chapter' | 'synopsis' | undefined =>
    template.surface ?? (template.kind === 'editor-preset' || (template.kind === 'custom' && !template.role)
      ? 'chapter'
      : undefined)
  return [
    { id: 'chapter', label: 'Chapter Presets', items: templates.filter((t) => surfaceOf(t) === 'chapter') },
    { id: 'synopsis', label: 'Synopsis Presets', items: templates.filter((t) => surfaceOf(t) === 'synopsis') },
    { id: 'roles', label: 'Role Prompts', items: templates.filter((t) => !surfaceOf(t)) },
  ]
}

const GROUP_LABELS: Record<GroupId, string> = { roles: 'Role Prompts', chapter: 'Chapter Presets', synopsis: 'Synopsis Presets' }

export function SettingsTemplateManagerPage() {
  const ctx = useTemplateManager()
  const [search, setSearch] = useState('')
  const [activeId, setActiveId] = useState<string | null>(null)
  const [openGroups, setOpenGroups] = useState<Record<GroupId, boolean>>({ roles: true, chapter: true, synopsis: true })
  const [activeTab, setActiveTab] = useState<TabId>('revisions')

  const groups = useMemo(() => classifyGroups(ctx.templates), [ctx.templates])

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return groups
    return groups.map((g) => ({ ...g, items: g.items.filter((t) => t.label.toLowerCase().includes(q)) }))
  }, [groups, search])

  // bela finding 3: default selection — roleBindings.system match or first template.
  // Also re-selects when the active template disappears after a refresh (activeId
  // not in the new templates list → treat like null so the effect re-fires).
  useEffect(() => {
    const activeStillExists = activeId !== null && ctx.templates.some((t) => t.id === activeId)
    if (activeId !== null && activeStillExists) return
    const sys = ctx.templates.find((t) => t.id === ctx.roleBindings.system)
    const first = sys ?? ctx.templates[0]
    if (first) setActiveId(first.id)
  }, [activeId, ctx.templates, ctx.roleBindings.system])

  const active = useMemo(() => ctx.templates.find((t) => t.id === activeId) ?? null, [ctx.templates, activeId])

  const toggleGroup = (id: GroupId) => {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  if (ctx.loading) {
    return <div className="tm-page tm-loading" data-testid="tm-page">加载中…</div>
  }
  if (ctx.error) {
    return <div className="tm-page tm-error" data-testid="tm-page">{ctx.error}</div>
  }

  return (
    <div className="tm-page" data-testid="tm-page">
      <aside className="tm-list">
        <div className="tm-search-wrap">
          <IconSearch size={13} className="tm-search-icon" aria-hidden="true" />
          <input
            className="tm-search"
            type="search"
            placeholder="搜索模板…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="搜索模板"
          />
        </div>
        <div className="tm-list-body">
          {filteredGroups.map((g) => (
            <div key={g.id} className="tm-list-group">
              <button
                className="tm-group-h"
                onClick={() => toggleGroup(g.id)}
                aria-expanded={openGroups[g.id]}
              >
                {openGroups[g.id] ? <IconChevronDown size={10} /> : <IconChevronRight size={10} />}
                <span>{GROUP_LABELS[g.id]}</span>
                <span className="tm-group-n">{g.items.length}</span>
              </button>
              {openGroups[g.id] && (
                <ul className="tm-items">
                  {g.items.map((t) => (
                    <li key={t.id}>
                      <button
                        className={`tm-item${activeId === t.id ? ' is-active' : ''}`}
                        onClick={() => setActiveId(t.id)}
                      >
                        <IconFileText size={12} className="tm-item-icon" />
                        <span className="tm-item-label">{t.label}</span>
                        <span className="tm-rev-badge">v{t.revision}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      </aside>

      <div className="tm-detail">
        {active ? (
          <>
            <div className="tm-detail-h">
              <span className="tm-detail-title">{active.label}</span>
              <span className="tm-detail-kind">{active.kind}</span>
              <span className="tm-detail-rev">v{active.revision} · {active.updatedAt}</span>
            </div>

            <div className="tm-tab-bar" role="tablist">
              <button
                className={`tm-tab-btn${activeTab === 'revisions' ? ' is-active' : ''}`}
                onClick={() => setActiveTab('revisions')}
                role="tab"
                aria-selected={activeTab === 'revisions'}
              >
                <IconHistory size={12} /> 版本历史
              </button>
              <button
                className={`tm-tab-btn${activeTab === 'variables' ? ' is-active' : ''}`}
                onClick={() => setActiveTab('variables')}
                role="tab"
                aria-selected={activeTab === 'variables'}
              >
                <IconEdit size={12} /> 变量
              </button>
              <button
                className={`tm-tab-btn${activeTab === 'binding' ? ' is-active' : ''}`}
                onClick={() => setActiveTab('binding')}
                role="tab"
                aria-selected={activeTab === 'binding'}
              >
                <IconLibrary size={12} /> 书绑定
              </button>
            </div>

            <div className="tm-tab-body">
              {activeTab === 'revisions' && (
                <RevisionHistoryTab
                  promptId={active.id}
                  onReadRevisions={ctx.readRevisions}
                  onRestore={ctx.restoreRevision}
                />
              )}
              {activeTab === 'variables' && (
                <VariablesEditorTab
                  promptId={active.id}
                  variables={active.variables}
                  onSave={ctx.updateVariables}
                />
              )}
              {activeTab === 'binding' && (
                <BookBindingTab
                  promptId={active.id}
                  books={ctx.books}
                  bindings={ctx.bindings}
                  onSetBinding={ctx.setBinding}
                />
              )}
            </div>
          </>
        ) : (
          <div className="tm-detail-empty">请选择一个模板</div>
        )}
      </div>
    </div>
  )
}
