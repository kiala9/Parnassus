import { IconActivity, IconFolder, IconSideChat, IconSparkle, IconWand } from '../icons'
import {
  SLASH_CATEGORIES,
  type SlashCategory,
} from '../../mock-data'
import type { ReactNode } from 'react'

interface SlashCommand {
  cat: string
  cmd: string
  desc: string
}

export interface SlashMenuProps {
  matched: SlashCommand[]
  totalMatched: number
  activeCat: string
  onPickCat: (id: string) => void
  selectedIdx: number
  onSelect: (cmd: SlashCommand) => void
}

function catIcon(key: SlashCategory['iconKey']): ReactNode {
  switch (key) {
    case 'wand':
      return <IconWand size={12} />
    case 'activity':
      return <IconActivity size={12} />
    case 'sidechat':
      return <IconSideChat size={12} />
    case 'folder':
      return <IconFolder size={12} />
  }
}

export function SlashMenu({
  matched,
  totalMatched,
  activeCat,
  onPickCat,
  selectedIdx,
  onSelect,
}: SlashMenuProps) {
  const visibleItems =
    activeCat === 'all' ? matched : matched.filter((c) => c.cat === activeCat)

  const counts: Record<string, number> = {}
  for (const c of SLASH_CATEGORIES) {
    counts[c.id] = matched.filter((it) => it.cat === c.id).length
  }

  const cats: { id: string; label: string; count: number; icon: ReactNode }[] = [
    { id: 'all', label: 'All', count: totalMatched, icon: <IconSparkle size={12} /> },
    ...SLASH_CATEGORIES.map((c) => ({
      id: c.id,
      label: c.label,
      count: counts[c.id] ?? 0,
      icon: catIcon(c.iconKey),
    })),
  ]

  const grouped = SLASH_CATEGORIES.map((c) => ({
    cat: c,
    items: visibleItems.filter((it) => it.cat === c.id),
  })).filter((g) => g.items.length > 0)

  let idx = -1

  return (
    <div className="slash-menu slash-menu-2pane">
      <div className="slash-menu-hint">
        <span className="slash-kbd">/</span> 触发&ensp;
        <span className="slash-kbd">↑↓</span> 导航&ensp;
        <span className="slash-kbd">↵</span> 选择&ensp;
        <span className="slash-kbd">Tab</span> 补全&ensp;
        <span className="slash-kbd">Esc</span> 关闭
      </div>
      <div className="slash-panes">
        <div className="slash-cats">
          {cats.map((c) => (
            <button
              key={c.id}
              className={`slash-cat-btn${c.id === activeCat ? ' is-active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPickCat(c.id)}
              disabled={c.count === 0 && c.id !== 'all'}
            >
              <span className="cat-icon">{c.icon}</span>
              <span className="cat-label">{c.label}</span>
              <span className="cat-count">({c.count})</span>
            </button>
          ))}
        </div>
        <div className="slash-items">
          {activeCat === 'all'
            ? grouped.map((g, gi) => (
                <div key={gi} className="slash-section">
                  <div className="slash-section-title">{g.cat.label}</div>
                  {g.items.map((c) => {
                    idx++
                    const my = idx
                    return (
                      <button
                        key={c.cmd}
                        className={`slash-item${my === selectedIdx ? ' slash-item-active' : ''}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onSelect(c)}
                      >
                        <span className="slash-cmd">/{c.cmd}</span>
                        <span className="slash-desc">{c.desc}</span>
                      </button>
                    )
                  })}
                </div>
              ))
            : visibleItems.map((c) => {
                idx++
                const my = idx
                return (
                  <button
                    key={c.cmd}
                    className={`slash-item${my === selectedIdx ? ' slash-item-active' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onSelect(c)}
                  >
                    <span className="slash-cmd">/{c.cmd}</span>
                    <span className="slash-desc">{c.desc}</span>
                  </button>
                )
              })}
          {visibleItems.length === 0 && <div className="slash-empty">无匹配命令</div>}
        </div>
      </div>
    </div>
  )
}
