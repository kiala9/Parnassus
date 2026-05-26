import { useMemo, useState } from 'react'
import type { SkillListItem } from '../../../../shared/ipc-contract'
import { IconChevronDown, IconChevronRight, IconFileText, IconFolder, IconPlus, IconSearch } from '../icons'

export interface SkillListProps {
  items: SkillListItem[]
  activeName: string | null
  onSelect: (name: string) => void
  onAdd?: () => void
}

interface Section {
  id: 'custom' | 'builtin'
  label: string
  items: SkillListItem[]
}

function classify(items: SkillListItem[]): Section[] {
  const personal = items.filter((s) => !s.builtin)
  const builtin = items.filter((s) => s.builtin)
  return [
    { id: 'custom', label: 'Personal skills', items: personal },
    { id: 'builtin', label: 'Built-in skills', items: builtin },
  ]
}

// polish-2 BC3: Skills list shell mirrors SettingsPromptsPage list 1:1
// (.prom-list / .prom-list-body / .prom-list-group / .prom-group-* /
// .prom-item) — all skill-list-* class names retired; existing prom-* CSS
// is the single source of truth for both lists.
export function SkillList({ items, activeName, onSelect, onAdd }: SkillListProps) {
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<Record<Section['id'], boolean>>({ custom: true, builtin: true })

  const sections = useMemo(() => {
    const all = classify(items)
    const q = search.trim().toLowerCase()
    if (!q) return all
    return all.map((s) => ({ ...s, items: s.items.filter((it) => it.name.toLowerCase().includes(q)) }))
  }, [items, search])

  return (
    <aside className="prom-list">
      <div className="settings-list-head">
        <div className="settings-search">
          <IconSearch size={11} />
          <input
            type="text"
            placeholder="搜索 Skill"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <button
          className="settings-action-btn"
          title="新建 skill"
          aria-label="新建 skill"
          onClick={onAdd}
        >
          <IconPlus size={11} />
        </button>
      </div>
      <div className="prom-list-body">
        {sections.map((section) => (
          <div key={section.id} className="prom-list-group">
            <button
              className="prom-group-head"
              onClick={() => setOpen((o) => ({ ...o, [section.id]: !o[section.id] }))}
            >
              <span className="prom-group-chev">
                {open[section.id] ? <IconChevronDown size={10} /> : <IconChevronRight size={10} />}
              </span>
              <IconFolder size={12} />
              <span className="prom-group-label">{section.label}</span>
              <span className="prom-group-count">{section.items.length}</span>
            </button>
            {open[section.id] && (
              <div className="prom-group-body">
                {section.items.length === 0 ? (
                  <div className="prom-group-empty">
                    {section.id === 'custom' ? '暂无自定义 skill — 点 + 新建' : '（空）'}
                  </div>
                ) : section.items.map((s) => (
                  <button
                    key={s.name}
                    className={`prom-item${activeName === s.name ? ' is-active' : ''}`}
                    onClick={() => onSelect(s.name)}
                  >
                    <IconFileText size={11} />
                    <span className="prom-item-label">{s.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </aside>
  )
}
