import { useMemo, useState } from 'react'
import type { SkillListItem } from '../../../../shared/ipc-contract'
import { IconChevronDown, IconChevronRight, IconFolder, IconPlus, IconSearch } from '../icons'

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
    <aside className="skill-list">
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
      <div className="skill-list-body">
        {sections.map((section) => (
          <div key={section.id} className="skill-list-section">
            <button
              className="skill-list-section-head"
              onClick={() => setOpen((o) => ({ ...o, [section.id]: !o[section.id] }))}
            >
              {open[section.id] ? <IconChevronDown size={11} /> : <IconChevronRight size={11} />}
              <IconFolder size={12} />
              <span>{section.label}</span>
              <span className="skill-list-section-count">{section.items.length}</span>
            </button>
            {open[section.id] && (
              section.items.length === 0 ? (
                <div className="skill-list-empty">
                  {section.id === 'custom' ? '暂无自定义 skill — 点 + 新建' : '（空）'}
                </div>
              ) : (
                <ul className="skill-list-items">
                  {section.items.map((s) => (
                    <li key={s.name}>
                      <button
                        className={`skill-row${activeName === s.name ? ' skill-row-active' : ''}`}
                        onClick={() => onSelect(s.name)}
                      >
                        {s.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )
            )}
          </div>
        ))}
      </div>
    </aside>
  )
}
